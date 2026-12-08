// Licenciado para: araujoliedson048@gmail.com
// Configuração editável pela tela, não por arquivo .env.
//
// O dono do agente nunca abre terminal: ele entra no painel e preenche os campos. Por isso
// tudo que o agente precisa (WhatsApp, IA, agenda, marca) vive aqui e é gravado em disco.
//
// Precedência: o que foi salvo pela tela vence o que veio de variável de ambiente. Assim a
// mesma imagem sobe para qualquer cliente e cada um se configura sozinho.
//
// A gravação é isolada nesta camada de propósito: trocar este arquivo por uma tabela do
// Supabase depois não exige mexer em nenhuma tela nem no motor do agente.
const fs = require("fs");
const path = require("path");

const ARQUIVO = process.env.CONFIG_PATH || path.join(__dirname, "..", "..", "data", "configuracao.json");

// Campos que a tela conhece. `segredo: true` nunca é devolvido em texto para o navegador —
// a tela mostra "configurado" e permite substituir, nunca ler de volta.
const CAMPOS = [
  { chave: "marcaNome", grupo: "marca", rotulo: "Nome que aparece no painel", exemplo: "Sua Agência" },
  { chave: "marcaProduto", grupo: "marca", rotulo: "Como você chama o produto", exemplo: "Agente" },
  { chave: "marcaSigla", grupo: "marca", rotulo: "Sigla do ícone (2 a 3 letras)", exemplo: "SUA" },
  { chave: "marcaAcento", grupo: "marca", rotulo: "Cor de destaque", tipo: "cor", exemplo: "#FFB347" },

  { chave: "negocioNome", grupo: "negocio", rotulo: "Nome do seu negócio", exemplo: "Clínica Bem Estar" },
  { chave: "operadorNome", grupo: "negocio", rotulo: "Quem assina as mensagens", exemplo: "Marina" },
  { chave: "ofertaNome", grupo: "negocio", rotulo: "O que você vende", exemplo: "Plano anual" },
  { chave: "ofertaPreco", grupo: "negocio", rotulo: "Preço", exemplo: "R$ 497" },
  { chave: "ofertaLink", grupo: "negocio", rotulo: "Link de compra", exemplo: "https://..." },
  { chave: "adminNumero", grupo: "negocio", rotulo: "Seu WhatsApp para avisos", exemplo: "5511999998888" },

  { chave: "evolutionUrl", grupo: "whatsapp", rotulo: "URL da Evolution API v2", exemplo: "https://evo.seudominio.com" },
  { chave: "evolutionApiKey", grupo: "whatsapp", rotulo: "API Key da Evolution", segredo: true },
  { chave: "evolutionInstance", grupo: "whatsapp", rotulo: "Nome da instância", exemplo: "atendimento" },
  {
    chave: "palavrasGatilho",
    grupo: "whatsapp",
    rotulo: "Palavras-chave para ativar a IA (separadas por vírgula)",
    exemplo: "ibge, simulado, recenseador, material do ibge, cesgranrio, reta final",
  },

  { chave: "groqKey", grupo: "ia", rotulo: "Chave da Groq (gratuita)", segredo: true },
  { chave: "groqModelo", grupo: "ia", rotulo: "Modelo de chat", exemplo: "llama-3.3-70b-versatile" },
  { chave: "groqVisionModelo", grupo: "ia", rotulo: "Modelo de imagem (Vision)", exemplo: "meta-llama/llama-4-scout-17b-16e-instruct" },

  { chave: "calendarId", grupo: "agenda", rotulo: "E-mail da agenda", exemplo: "voce@gmail.com" },
  { chave: "googleClientId", grupo: "agenda", rotulo: "ID do cliente Google", segredo: true },
  { chave: "googleClientSecret", grupo: "agenda", rotulo: "Chave secreta Google", segredo: true },
  { chave: "googleRefreshToken", grupo: "agenda", rotulo: "Token de acesso", segredo: true },
  { chave: "fusoHorario", grupo: "agenda", rotulo: "Fuso horário", exemplo: "America/Sao_Paulo" },

  { chave: "painelSenha", grupo: "acesso", rotulo: "Senha para entrar no painel", segredo: true },
];

const GRUPOS = {
  marca: { titulo: "Sua marca", texto: "Como o painel se apresenta. Seu cliente nunca vê o nosso nome." },
  negocio: { titulo: "Seu negócio", texto: "O que o agente diz quando fala de você." },
  whatsapp: { titulo: "WhatsApp (Evolution API v2)", texto: "Por onde as mensagens entram e saem. Sem isso o agente não atende." },
  ia: { titulo: "Inteligência (Groq)", texto: "Chave gratuita em console.groq.com. Dá cérebro, leitura de imagem e transcrição de áudio ao agente." },
  agenda: { titulo: "Agenda do Google", texto: "Opcional. Preencha se quiser que ele marque reunião sozinho." },
  acesso: { titulo: "Acesso ao painel", texto: "Obrigatória. Sem senha o agente não sobe." },
};

let cache = null;

function ler() {
  if (cache) return cache;
  try {
    cache = JSON.parse(fs.readFileSync(ARQUIVO, "utf8"));
  } catch {
    cache = {};
  }
  return cache;
}

function salvar(novos) {
  const atual = ler();
  const mesclado = { ...atual };
  for (const campo of CAMPOS) {
    const v = novos[campo.chave];
    if (v === undefined) continue;
    // campo de segredo em branco significa "não mexer", não "apagar" — senão o dono
    // limparia a chave da OpenAI sem querer toda vez que salvasse outra aba
    if (campo.segredo && String(v).trim() === "") continue;
    mesclado[campo.chave] = String(v).trim();
  }
  fs.mkdirSync(path.dirname(ARQUIVO), { recursive: true });
  fs.writeFileSync(ARQUIVO, JSON.stringify(mesclado, null, 2), "utf8");
  fs.chmodSync(ARQUIVO, 0o600); // contém chave de API: não fica legível para outros usuários
  cache = mesclado;
  return mesclado;
}

/** Valor final de uma configuração: o que foi salvo na tela, senão a variável de ambiente. */
function valor(chave, envFallback) {
  const salvo = ler()[chave];
  if (salvo !== undefined && salvo !== "") return salvo;
  return envFallback ?? "";
}

/** O que a tela pode exibir: segredo vira apenas "configurado" ou vazio. */
function paraTela() {
  const dados = ler();
  const saida = {};
  for (const campo of CAMPOS) {
    saida[campo.chave] = campo.segredo
      ? { configurado: !!dados[campo.chave], valor: "" }
      : { configurado: !!dados[campo.chave], valor: dados[campo.chave] || "" };
  }
  return saida;
}

/** O que ainda falta para o agente conseguir atender. */
function pendencias() {
  const checagens = [
    { chave: "evolutionUrl", env: "EVOLUTION_BASE_URL", rotulo: "URL da Evolution API" },
    { chave: "evolutionApiKey", env: "EVOLUTION_API_KEY", rotulo: "API Key da Evolution" },
    { chave: "evolutionInstance", env: "EVOLUTION_INSTANCE", rotulo: "nome da instância Evolution" },
    { chave: "groqKey", env: "GROQ_API_KEY", rotulo: "chave da Groq" },
    { chave: "negocioNome", env: "NEGOCIO_NOME", rotulo: "nome do seu negócio" },
  ];
  return checagens.filter((c) => !valor(c.chave, process.env[c.env])).map((c) => c.rotulo);
}

module.exports = { CAMPOS, GRUPOS, ler, salvar, valor, paraTela, pendencias, ARQUIVO };
