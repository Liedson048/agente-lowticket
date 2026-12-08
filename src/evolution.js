// Licenciado para: araujoliedson048@gmail.com
// Integração com Evolution API v2 (2.2 / 2.3 / 2.4).
// Lê URL, API Key e nome da instância dinamicamente do config.js para que
// alterações feitas no painel tenham efeito imediato sem reiniciar o servidor.
const axios = require("axios");
const config = require("./config");

// Guarda IDs das mensagens enviadas pelo próprio bot nos últimos 10 min.
// Na Evolution API v2, mensagens enviadas via API também chegam no webhook
// com fromMe=true; esse registro evita confundir fala do bot com atendimento humano.
const sentByBotIds = new Map();
const BOT_ID_TTL_MS = 10 * 60 * 1000;

function markSentByBot(messageId) {
  if (!messageId) return;
  const now = Date.now();
  for (const [id, ts] of sentByBotIds) {
    if (now - ts > BOT_ID_TTL_MS) sentByBotIds.delete(id);
  }
  sentByBotIds.set(messageId, now);
}

function wasSentByBot(messageId) {
  if (!messageId) return false;
  return sentByBotIds.has(messageId);
}

function getClient() {
  const { baseUrl, apiKey, instance } = config.evolution;
  if (!baseUrl || !apiKey || !instance) {
    throw new Error("Evolution API não configurada (URL, API Key e Instância são obrigatórios).");
  }
  return {
    instance: encodeURIComponent(instance),
    http: axios.create({
      baseURL: baseUrl,
      headers: {
        "Content-Type": "application/json",
        apikey: apiKey,
      },
      timeout: 25000,
    }),
  };
}

function randomDelay(min = 800, max = 2500) {
  return Math.floor(Math.random() * (max - min)) + min;
}

function typingDelay(text) {
  const base = 1200;
  const perChar = 55;
  const jitter = Math.floor(Math.random() * 500);
  const raw = base + (text || "").length * perChar + jitter;
  return Math.min(Math.max(raw, 1800), 8000);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function cleanNumber(number) {
  return String(number || "").split("@")[0].replace(/\D/g, "");
}

async function sendPresence(number, presence = "composing", delay = 1500) {
  try {
    const { http, instance } = getClient();
    await http.post(`/chat/sendPresence/${instance}`, {
      number: cleanNumber(number),
      delay,
      presence,
    });
  } catch (err) {
    console.error("[evolution] sendPresence falhou:", err.response?.data || err.message);
  }
}

async function sendText(number, text, opts = {}) {
  const { http, instance } = getClient();
  const destino = cleanNumber(number);
  const delay = opts.delay ?? typingDelay(text);

  if (delay > 0) {
    await sendPresence(destino, "composing", delay);
    await sleep(delay);
  }

  const res = await http.post(`/message/sendText/${instance}`, {
    number: destino,
    text,
    linkPreview: opts.linkPreview ?? false,
  });

  const sentId = res.data?.key?.id;
  if (sentId) markSentByBot(sentId);

  if (delay > 0) {
    await sendPresence(destino, "paused", 0);
  }
  return res;
}

async function sendMedia(number, { type, file, mimetype, fileName, text }) {
  const { http, instance } = getClient();
  const destino = cleanNumber(number);
  // Evolution API v2 espera base64 puro (sem prefixo data:...;base64,) ou URL http(s)
  const mediaPayload = String(file || "").replace(/^data:[^;]+;base64,/, "");

  let res;
  if (type === "audio") {
    res = await http.post(`/message/sendWhatsAppAudio/${instance}`, {
      number: destino,
      audio: mediaPayload,
      delay: randomDelay(),
    });
  } else {
    res = await http.post(`/message/sendMedia/${instance}`, {
      number: destino,
      mediatype: type || "document",
      mimetype: mimetype || "application/octet-stream",
      caption: text || "",
      media: mediaPayload,
      fileName: fileName || "arquivo",
      delay: randomDelay(),
    });
  }

  const sentId = res.data?.key?.id;
  if (sentId) markSentByBot(sentId);
  return res;
}

async function downloadMessageMedia(messageKeyOrId) {
  const { http, instance } = getClient();
  const key =
    typeof messageKeyOrId === "string"
      ? { id: messageKeyOrId }
      : messageKeyOrId;

  const { data } = await http.post(`/chat/getBase64FromMediaMessage/${instance}`, {
    message: { key },
    convertToMp4: false,
  });

  const b64 = data?.base64 || "";
  if (!b64) throw new Error("Evolution retornou base64 vazio");

  const inicio = Buffer.from(b64.slice(0, 200), "base64").toString("utf8", 0, 100);
  if (inicio.includes("<html") || inicio.includes("<!DOCTYPE")) {
    throw new Error("Conteúdo baixado é HTML, não mídia real");
  }

  return {
    base64: b64,
    mimetype: data?.mimetype || "",
  };
}

async function markRead(messageKey) {
  try {
    if (!messageKey?.id || !messageKey?.remoteJid) return;
    const { http, instance } = getClient();
    await http.post(`/chat/markMessageAsRead/${instance}`, {
      readMessages: [
        {
          remoteJid: messageKey.remoteJid,
          fromMe: false,
          id: messageKey.id,
        },
      ],
    });
  } catch (err) {
    console.error("[evolution] markRead falhou:", err.response?.data || err.message);
  }
}

async function getInstanceStatus() {
  const { http, instance } = getClient();
  const { data } = await http.get(`/instance/connectionState/${instance}`);
  return data;
}

module.exports = {
  sendText,
  sendMedia,
  sendPresence,
  downloadMessageMedia,
  markRead,
  getInstanceStatus,
  randomDelay,
  markSentByBot,
  wasSentByBot,
};
