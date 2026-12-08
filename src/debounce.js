// Licenciado para: araujoliedson048@gmail.com
const agent = require("./agent");

// Buffer maior: pessoa no WhatsApp costuma mandar a ideia em 2-3 mensagens picadas ("oi" /
// "queria saber do curso" / "quanto custa?"). Com 2.5s o bot respondia a primeira e já atropelava
// as seguintes. 8s dá mais margem — 6s ainda deixava passar gente que digita mais devagar
// (ex.: "sim" seguido de "quero começar do zero" 14s depois, cada um virando turno separado
// e o bot repetindo a pergunta que tinha acabado de fazer).
const DEBOUNCE_MS = 8000;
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
