// Licenciado para: araujoliedson048@gmail.com
// Envio de mensagem pelo painel.
//
// Regra que atravessa tudo aqui: mandar mensagem pelo painel é assumir a conversa, igual a
// responder pelo celular. Então o agente sai de cena na hora — nada pior que o dono escrever
// e o robô responder por cima dele meio segundo depois.
const uazapi = require("../evolution");
const store = require("../store");
const handoff = require("../handoff");

const numeroDe = (chatId) => (chatId || "").split("@")[0];

// Limites: o WhatsApp rejeita mídia grande e a uazapi transporta em base64, o que incha
// a requisição. Recusar cedo, com mensagem clara, é melhor que erro genérico depois.
const LIMITE_BYTES = 16 * 1024 * 1024;

const TIPO_POR_MIME = (mime = "") => {
  const m = mime.toLowerCase();
  if (m.startsWith("audio/")) return "audio";
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("video/")) return "video";
  return "document";
};

async function enviarTexto(chatId, texto) {
  const limpo = String(texto || "").trim();
  if (!limpo) throw new Error("Escreva alguma coisa antes de enviar.");

  await uazapi.sendText(numeroDe(chatId), limpo, { delay: 0 });
  // registra como fala nossa e pausa o agente pela janela de handoff
  handoff.registrarRespostaHumana(chatId, limpo);
  return { ok: true };
}

async function enviarMidia(chatId, { buffer, mimetype, nomeArquivo, legenda }) {
  if (!buffer?.length) throw new Error("Arquivo vazio.");
  if (buffer.length > LIMITE_BYTES) {
    throw new Error(`Arquivo de ${(buffer.length / 1048576).toFixed(1)} MB — o limite é 16 MB.`);
  }

  const tipo = TIPO_POR_MIME(mimetype);
  await uazapi.sendMedia(numeroDe(chatId), {
    type: tipo,
    file: `data:${mimetype};base64,${buffer.toString("base64")}`,
    mimetype,
    fileName: nomeArquivo || `arquivo.${(mimetype.split("/")[1] || "bin").split(";")[0]}`,
    text: legenda || "",
  });

  // gênero certo por tipo: "[Imagem enviado]" fica torto no histórico que o modelo lê
  const ROTULO = { audio: "Áudio enviado", image: "Imagem enviada", video: "Vídeo enviado", document: "Documento enviado" };
  const rotulo = ROTULO[tipo] || "Arquivo enviado";
  handoff.registrarRespostaHumana(chatId, legenda ? `[${rotulo}] ${legenda}` : `[${rotulo}]`);
  return { ok: true, tipo };
}

/** Mensagens novas desde um instante — usado pelo inbox pra atualizar sem recarregar a página. */
function novidades(chatId, desde) {
  const c = store.getContact(chatId);
  const hist = c?.history || [];
  const corte = Number(desde) || 0;
  return hist
    .filter((m) => Number(m.at || m.ts || 0) > corte)
    .map((m) => ({ autor: m.role, texto: m.content, quando: m.at || m.ts || null }));
}

module.exports = { enviarTexto, enviarMidia, novidades, LIMITE_BYTES };
