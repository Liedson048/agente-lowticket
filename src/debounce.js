// Licenciado para: araujoliedson048@gmail.com
const agent = require("./agent");

// Buffer de 4s: agrupa mensagens picadas rápidas ("oi" + "quero saber") sem deixar o lead
// de anúncio X1 esperando tempo demais pra ver o "digitando...".
const DEBOUNCE_MS = 4000;
const chats = new Map();

function getEntry(chatId) {
  if (!chats.has(chatId)) {
    chats.set(chatId, { buffer: [], timer: null, number: null, senderName: null, locked: false, queue: [] });
  }
  return chats.get(chatId);
}

async function runAgent(entry, chatId, text) {
  entry.locked = true;
  try {
    await agent.processMessage(chatId, entry.number, text, { senderName: entry.senderName });
  } catch (err) {
    console.error(`Erro processando mensagem de ${chatId}:`, err);
  } finally {
    entry.locked = false;
    // Tudo que chegou enquanto o agente respondia vira UM único turno novo, não um turno por
    // mensagem — senão o lead que manda 3 mensagens seguidas recebe 3 respostas seguidas.
    if (entry.queue.length) {
      const merged = entry.queue.join("\n");
      entry.queue = [];
      runAgent(entry, chatId, merged);
    }
  }
}

function dispatch(entry, chatId, text) {
  if (!text) return;
  if (entry.locked) {
    entry.queue.push(text);
  } else {
    runAgent(entry, chatId, text);
  }
}

// mensagens de texto: aguarda DEBOUNCE_MS de silêncio antes de processar,
// juntando múltiplas mensagens consecutivas do contato em um único turno.
function pushText(chatId, number, text, senderName) {
  const entry = getEntry(chatId);
  entry.number = number;
  if (senderName) entry.senderName = senderName;
  entry.buffer.push(text);
  if (entry.timer) clearTimeout(entry.timer);
  entry.timer = setTimeout(() => {
    entry.timer = null;
    const merged = entry.buffer.join("\n");
    entry.buffer = [];
    dispatch(entry, chatId, merged);
  }, DEBOUNCE_MS);
}

// mídia (áudio/imagem/etc.): processa como turno próprio, sem esperar debounce,
// mas garante que texto pendente seja processado antes (mantém ordem da conversa).
function pushImmediate(chatId, number, text, senderName) {
  const entry = getEntry(chatId);
  entry.number = number;
  if (senderName) entry.senderName = senderName;
  if (entry.timer) {
    clearTimeout(entry.timer);
    entry.timer = null;
  }
  if (entry.buffer.length) {
    const merged = entry.buffer.join("\n");
    entry.buffer = [];
    dispatch(entry, chatId, merged);
  }
  dispatch(entry, chatId, text);
}

module.exports = { pushText, pushImmediate };
