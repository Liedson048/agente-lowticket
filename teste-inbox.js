// Licenciado para: araujoliedson048@gmail.com
// Testa o envio pelo inbox sem tocar na uazapi de verdade: troca sendText/sendMedia por
// espiões. O que precisa ficar provado é o comportamento do painel — a mensagem sai com o
// número certo, entra no histórico, e o agente PAUSA (senão ele responde por cima do dono).
process.env.UAZAPI_BASE_URL ||= "http://teste.local";
process.env.UAZAPI_INSTANCE_TOKEN ||= "teste";
process.env.WEBHOOK_SECRET ||= "teste";

const uazapi = require("./src/uazapi");
const enviados = [];
uazapi.sendText = async (numero, texto) => { enviados.push({ tipo: "texto", numero, texto }); return { ok: true }; };
uazapi.sendMedia = async (numero, m) => { enviados.push({ tipo: m.type, numero, bytes: (m.file || "").length }); return { ok: true }; };

const store = require("./src/store");
const handoff = require("./src/handoff");
const envio = require("./src/painel/envio");

const CHAT = "5511912345678@s.whatsapp.net";
const ok = (b) => (b ? "OK    " : "FALHOU");

(async () => {
  store.load();
  store.getContact(CHAT).humanTakeoverAt = null;
  let falhas = 0;
  const conferir = (rotulo, condicao, detalhe) => {
    if (!condicao) falhas++;
    console.log(`${ok(condicao)} ${rotulo}${detalhe ? " — " + detalhe : ""}`);
  };

  // ---- texto ----
  await envio.enviarTexto(CHAT, "Oi, sou eu respondendo pelo painel");
  const t = enviados.find((e) => e.tipo === "texto");
  conferir("texto sai para o número certo", t && t.numero === "5511912345678", t && t.numero);
  conferir("texto entra no histórico", (store.getContact(CHAT).history || []).some((m) => /pelo painel/.test(m.content)));
  conferir("agente PAUSA depois do envio", handoff.botDeveFicarQuieto(CHAT));

  // ---- texto vazio é recusado ----
  let recusou = false;
  try { await envio.enviarTexto(CHAT, "   "); } catch { recusou = true; }
  conferir("texto vazio é recusado", recusou);

  // ---- imagem ----
  store.getContact(CHAT).humanTakeoverAt = null;
  await envio.enviarMidia(CHAT, { buffer: Buffer.alloc(2048, 1), mimetype: "image/png", nomeArquivo: "print.png", legenda: "olha aqui" });
  const img = enviados.find((e) => e.tipo === "image");
  conferir("imagem sai como image", !!img);
  conferir("legenda da imagem entra no histórico", (store.getContact(CHAT).history || []).some((m) => /\[Imagem enviada\] olha aqui/.test(m.content)));
  conferir("agente PAUSA depois da imagem", handoff.botDeveFicarQuieto(CHAT));

  // ---- áudio ----
  await envio.enviarMidia(CHAT, { buffer: Buffer.alloc(4096, 2), mimetype: "audio/webm", nomeArquivo: "audio.webm" });
  conferir("áudio sai como audio", enviados.some((e) => e.tipo === "audio"));

  // ---- documento ----
  await envio.enviarMidia(CHAT, { buffer: Buffer.alloc(1024, 3), mimetype: "application/pdf", nomeArquivo: "proposta.pdf" });
  conferir("pdf sai como document", enviados.some((e) => e.tipo === "document"));

  // ---- arquivo grande é recusado antes de subir ----
  let recusouGrande = false;
  try {
    await envio.enviarMidia(CHAT, { buffer: Buffer.alloc(17 * 1024 * 1024), mimetype: "image/png", nomeArquivo: "gigante.png" });
  } catch (e) {
    recusouGrande = /limite é 16 MB/.test(e.message);
  }
  conferir("arquivo acima de 16 MB é recusado", recusouGrande);

  // ---- novidades só devolve o que é novo ----
  const agora = Date.now();
  const novas = envio.novidades(CHAT, agora - 60000);
  const antigas = envio.novidades(CHAT, agora + 60000);
  conferir("novidades traz mensagens recentes", novas.length > 0, `${novas.length} mensagem(ns)`);
  conferir("novidades não repete o que já foi lido", antigas.length === 0);

  console.log(falhas ? `\nFALHOU em ${falhas} verificação(ões)` : "\nTodas as verificações passaram.");
  process.exit(falhas ? 1 : 0);
})();
