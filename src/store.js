// Licenciado para: araujoliedson048@gmail.com
const fs = require("fs");
const path = require("path");

const DATA_DIR = path.join(__dirname, "..", "data");
const DATA_FILE = path.join(DATA_DIR, "state.json");

// Memória em duas camadas pra não perder contexto de lead que volta depois de dias:
// - history: mensagens recentes, verbatim (contexto imediato)
// - resumo: texto condensado de tudo que saiu do history (memória de longo prazo)
// Antes o history simplesmente descartava o que passava de 20 mensagens — o agente ficava amnésico
// no meio da conversa e repetia perguntas que o lead já tinha respondido.
const MAX_HISTORY = 30; // mantidas verbatim
const SUMMARIZE_CHUNK = 15; // quantas das mais antigas viram resumo quando estoura

let state = { contacts: {} };
let saveTimer = null;

function load() {
  try {
    state = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  } catch {
    state = { contacts: {} };
  }
}

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(DATA_FILE, JSON.stringify(state, null, 2));
  }, 500);
}

function getExistingContact(chatId) {
  return state.contacts[chatId] || null;
}

function ativarContato(chatId, origem = "gatilho") {
  const contact = getContact(chatId);
  if (!contact.ativadoPorGatilho) {
    contact.ativadoPorGatilho = true;
    contact.ativadoOrigem = origem;
    contact.ativadoEm = Date.now();
    scheduleSave();
  }
  return contact;
}

function getContact(chatId) {
  if (!state.contacts[chatId]) {
    state.contacts[chatId] = {
      chatId,
      name: null,
      paused: false,
      paid: false,
      callRequested: false,
      lastUserMessage: null,
      lastUserMessageRepeats: 0,
      history: [],
      // memória de longo prazo
      resumo: null, // condensado do que saiu do history
      perfil: {}, // fatos estruturados do lead (caminho, nicho, etc) — verdade de referência
      lastInboundAt: null, // pra saber quanto tempo passou desde a última mensagem do lead
      // controle do relógio de urgência (follow-up pós link de checkout)
      checkoutSentAt: null,
      followUpStage: 0, // 0 = nada enviado ainda, 1 = follow-up 1 enviado, 2 = follow-up 2 (final) enviado
    };
  }
  // contatos criados antes da memória de longo prazo existir não têm esses campos
  const c = state.contacts[chatId];
  if (c.resumo === undefined) c.resumo = null;
  if (!c.perfil) c.perfil = {};
  if (c.lastInboundAt === undefined) c.lastInboundAt = null;
  if (c.clienteAgencia === undefined) c.clienteAgencia = false;
  if (c.clienteAgenciaObs === undefined) c.clienteAgenciaObs = null;
  return c;
}

// Marca manualmente (o dono da instância marca, não vem de detecção automática) que esse contato já é
// cliente de tráfego pago da agência. Existe separado de "paid" (que é só pra quem comprou o
// curso via Cakto) porque contratação de serviço de agência não passa por checkout automático.
function setClienteAgencia(chatId, ativo, observacao) {
  const contact = getContact(chatId);
  contact.clienteAgencia = ativo;
  contact.clienteAgenciaObs = observacao || null;
  scheduleSave();
}

function appendHistory(chatId, role, content) {
  const contact = getContact(chatId);
  contact.history.push({ role, content, at: Date.now() });
  scheduleSave();
  return contact;
}

// Retorna as mensagens antigas que precisam virar resumo (ou [] se ainda não estourou).
// Quem chama é o agent.js, que faz o resumo via LLM e devolve com setResumo().
function overflowToSummarize(chatId) {
  const contact = getContact(chatId);
  if (contact.history.length <= MAX_HISTORY) return [];
  return contact.history.slice(0, SUMMARIZE_CHUNK);
}

function setResumo(chatId, resumo) {
  const contact = getContact(chatId);
  contact.resumo = resumo;
  // só corta o history DEPOIS que o resumo foi gravado — se a chamada de resumo falhar,
  // preferimos manter o history longo (gasta mais token) do que perder contexto do lead
  contact.history = contact.history.slice(SUMMARIZE_CHUNK);
  scheduleSave();
}

// Fatos estruturados do lead. Vira "verdade de referência" no prompt, o que reduz muito o agente
// inventar/esquecer coisa que o lead já falou (ex: reinterpretar "começando do zero" como troca
// de produto quando o lead já disse que quer contratar serviço).
function setPerfil(chatId, patch) {
  const contact = getContact(chatId);
  for (const [k, v] of Object.entries(patch || {})) {
    if (v !== undefined && v !== null && v !== "") contact.perfil[k] = v;
  }
  scheduleSave();
}

// Marca chegada de mensagem do lead e devolve quanto tempo passou desde a anterior (ms).
function markInbound(chatId) {
  const contact = getContact(chatId);
  const previous = contact.lastInboundAt;
  contact.lastInboundAt = Date.now();
  scheduleSave();
  return previous ? Date.now() - previous : null;
}

function setName(chatId, name) {
  if (!name) return;
  const contact = getContact(chatId);
  contact.name = name;
  scheduleSave();
}

function registerUserMessage(chatId, text) {
  const contact = getContact(chatId);
  const normalized = (text || "").trim().toLowerCase();
  if (normalized && normalized === contact.lastUserMessage) {
    contact.lastUserMessageRepeats += 1;
  } else {
    contact.lastUserMessageRepeats = 0;
  }
  contact.lastUserMessage = normalized;
  scheduleSave();
  return contact.lastUserMessageRepeats;
}

function setPaused(chatId, paused) {
  const contact = getContact(chatId);
  contact.paused = paused;
  contact.pausedAt = paused ? Date.now() : null;
  scheduleSave();
}

// contact.paused (ativado por transfer_human) NUNCA expirava sozinho — se o humano pedisse
// pra ele lembrar depois e esquecesse, o lead ficava em silêncio total, pra sempre, sem log
// nenhum (era o primeiro `if` do processMessage, retornava antes de registrar qualquer coisa).
// Isso passa a ter prazo: depois da janela, o bot retoma sozinho e avisa o gestor que ninguém
// seguiu com esse lead.
function pausaAbandonada(chatId, janelaMs) {
  const contact = getContact(chatId);
  if (!contact.paused || !contact.pausedAt) return false;
  return Date.now() - contact.pausedAt > janelaMs;
}

// Alguém da equipe respondeu esse contato na mão (pelo celular/WhatsApp Web). O bot sai de cena por um
// tempo pra não atropelar a conversa humana, mas continua ouvindo e guardando contexto.
function setHumanTakeover(chatId) {
  const contact = getContact(chatId);
  contact.humanTakeoverAt = Date.now();
  scheduleSave();
}

// Religa o agente numa conversa que teve atendimento manual. É o ÚNICO caminho de volta:
// nada reativa sozinho, nem tempo nem mensagem nova — atendimento manual desliga o agente
// em definitivo naquela conversa.
function reativarAgente(chatId) {
  const contact = getContact(chatId);
  contact.atendimentoManual = false;
  contact.humanTakeoverAt = null;
  contact.paused = false;
  scheduleSave();
  return contact;
}

function humanTakeoverAtivo(chatId, janelaMs) {
  const contact = getContact(chatId);
  if (!contact.humanTakeoverAt) return false;
  return Date.now() - contact.humanTakeoverAt < janelaMs;
}

function setCallRequested(chatId) {
  const contact = getContact(chatId);
  contact.callRequested = true;
  scheduleSave();
}

function setPaid(chatId, paid) {
  const contact = getContact(chatId);
  contact.paid = paid;
  if (paid) {
    // pagamento confirmado: encerra o relógio de urgência, não faz mais sentido cobrar
    contact.checkoutSentAt = null;
    contact.followUpStage = 2;
  }
  scheduleSave();
}

// chamado quando o bot manda o link de checkout — arma o relógio de follow-up
function markCheckoutSent(chatId) {
  const contact = getContact(chatId);
  contact.checkoutSentAt = Date.now();
  contact.followUpStage = 0;
  scheduleSave();
}

// chamado sempre que o contato manda qualquer mensagem nova — cancela follow-up pendente,
// já que ele voltou a interagir por conta própria
function clearFollowUp(chatId) {
  const contact = getContact(chatId);
  if (contact.checkoutSentAt) {
    contact.checkoutSentAt = null;
    contact.followUpStage = 0;
  }
  scheduleSave();
}

// varre todos os contatos e retorna quem precisa de follow-up agora
// (não pago, não pausado, link de checkout mandado há mais de `stage1Ms`/`stage2Ms`)
function listPendingFollowUps({ stage1Ms, stage2Ms }) {
  const now = Date.now();
  return Object.values(state.contacts).filter((c) => {
    if (c.paid || c.paused || !c.checkoutSentAt) return false;
    const elapsed = now - c.checkoutSentAt;
    if (c.followUpStage === 0 && elapsed >= stage1Ms) return true;
    if (c.followUpStage === 1 && elapsed >= stage2Ms) return true;
    return false;
  });
}

function setFollowUpStage(chatId, stage) {
  const contact = getContact(chatId);
  contact.followUpStage = stage;
  scheduleSave();
}

// Encontra um contato pelo número de telefone (usado pelo webhook de pagamento
// da Cakto, que só nos dá o telefone do comprador, não o chatId do WhatsApp).
// Compara os últimos 8 dígitos pra tolerar diferenças de DDI/formatação entre
// o número salvo pela Cakto e o chatId que a uazapi usa (ex: com/sem "55", com/sem "9").
function findByPhone(phone) {
  const digits = (phone || "").replace(/\D/g, "");
  if (!digits) return null;
  const suffix = digits.slice(-8);
  return Object.values(state.contacts).find((c) => {
    const chatDigits = (c.chatId || "").replace(/\D/g, "");
    return chatDigits.slice(-8) === suffix;
  });
}

module.exports = {
  load,
  getContact,
  getExistingContact,
  ativarContato,
  appendHistory,
  setName,
  registerUserMessage,
  setPaused,
  pausaAbandonada,
  setClienteAgencia,
  setPaid,
  setCallRequested,
  setHumanTakeover,
  humanTakeoverAtivo,
  reativarAgente,
  overflowToSummarize,
  setResumo,
  setPerfil,
  markInbound,
  findByPhone,
  markCheckoutSent,
  clearFollowUp,
  listPendingFollowUps,
  setFollowUpStage,
};
