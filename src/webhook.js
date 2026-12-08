// Licenciado para: araujoliedson048@gmail.com
// Webhook adaptado para Evolution API v2 (evento messages.upsert).
const express = require("express");
const config = require("./config");
const debounce = require("./debounce");
const evolution = require("./evolution");
const handoff = require("./handoff");
const store = require("./store");
const { transcribeAudio, describeImage, describeDocument } = require("./openai");

function normalizeText(str) {
  return String(str || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

// Detecta se a mensagem veio de anúncio Click-to-WhatsApp (Meta/Facebook/Instagram Ads)
function isFromAd(data) {
  const msg = data?.message || {};
  const ctx =
    msg.extendedTextMessage?.contextInfo ||
    msg.imageMessage?.contextInfo ||
    msg.videoMessage?.contextInfo ||
    msg.documentMessage?.contextInfo ||
    data?.contextInfo ||
    null;
  if (!ctx) return false;
  if (ctx.externalAdReply) return true;
  if (ctx.entryPointConversionSource && /ad|ctwa|fb|instagram/i.test(ctx.entryPointConversionSource)) return true;
  if (ctx.conversionSource && /ad|fb|instagram/i.test(ctx.conversionSource)) return true;
  return false;
}

function matchesTriggerKeyword(text) {
  const norm = normalizeText(text);
  if (!norm) return false;
  const palavras = config.gatilho.palavras || [];
  return palavras.some((p) => p && norm.includes(p));
}

const router = express.Router();

function isIgnoredNumber(chatIdOrNumber) {
  const digits = (chatIdOrNumber || "").replace(/\D/g, "");
  if (!digits) return false;
  const suffix = digits.slice(-8);
  return config.ignoreNumbers.some((n) => n.slice(-8) === suffix);
}

function numberFromChatId(chatId) {
  return (chatId || "").split("@")[0].replace(/\D/g, "");
}

// Proteção contra duplicata (reentregas de webhook)
const seenMessageIds = new Map();
const DEDUP_WINDOW_MS = 10 * 60 * 1000;

function isDuplicate(messageId) {
  if (!messageId) return false;
  const now = Date.now();
  for (const [id, ts] of seenMessageIds) {
    if (now - ts > DEDUP_WINDOW_MS) seenMessageIds.delete(id);
  }
  if (seenMessageIds.has(messageId)) return true;
  seenMessageIds.set(messageId, now);
  return false;
}

function extractText(msgObj) {
  if (!msgObj) return null;
  if (typeof msgObj.conversation === "string" && msgObj.conversation.trim()) {
    return msgObj.conversation;
  }
  if (typeof msgObj.extendedTextMessage?.text === "string" && msgObj.extendedTextMessage.text.trim()) {
    return msgObj.extendedTextMessage.text;
  }
  if (typeof msgObj.buttonsResponseMessage?.selectedDisplayText === "string") {
    return msgObj.buttonsResponseMessage.selectedDisplayText;
  }
  if (typeof msgObj.listResponseMessage?.title === "string") {
    return msgObj.listResponseMessage.title;
  }
  return null;
}

function extractMedia(data) {
  const msgObj = data?.message || {};
  const msgType = (data?.messageType || "").toLowerCase();

  if (msgObj.stickerMessage || msgType.includes("sticker")) {
    return { category: "sticker", mimetype: "image/webp", caption: "", filename: "" };
  }
  if (msgObj.audioMessage || msgType.includes("audio")) {
    const a = msgObj.audioMessage || {};
    return {
      category: "audio",
      mimetype: (a.mimetype || "audio/ogg").toLowerCase(),
      caption: "",
      filename: "",
      inlineBase64: msgObj.base64 || null,
    };
  }
  if (msgObj.imageMessage || msgType.includes("image")) {
    const img = msgObj.imageMessage || {};
    return {
      category: "image",
      mimetype: (img.mimetype || "image/jpeg").toLowerCase(),
      caption: img.caption || "",
      filename: "",
      inlineBase64: msgObj.base64 || null,
    };
  }
  const doc =
    msgObj.documentMessage ||
    msgObj.documentWithCaptionMessage?.message?.documentMessage ||
    null;
  if (doc || msgType.includes("document")) {
    const d = doc || {};
    return {
      category: "document",
      mimetype: (d.mimetype || "application/pdf").toLowerCase(),
      caption: d.caption || "",
      filename: d.fileName || d.title || "documento",
      inlineBase64: msgObj.base64 || null,
    };
  }
  if (msgObj.videoMessage || msgType.includes("video")) {
    const v = msgObj.videoMessage || {};
    return {
      category: "video",
      mimetype: (v.mimetype || "video/mp4").toLowerCase(),
      caption: v.caption || "",
      filename: "",
    };
  }
  return null;
}

router.post("/", async (req, res) => {
  res.sendStatus(200);

  try {
    const body = req.body || {};

    // Nota: na Evolution API v2.3+, body.apikey vem como o hash da instância (diferente da
    // API Key global usada nas chamadas REST). A autenticação do endpoint é garantida pelo
    // segredo na URL (/webhook/<WEBHOOK_SECRET>) e pelo nome da instância.

    // Só processa eventos de nova mensagem (messages.upsert / MESSAGES_UPSERT)
    const event = String(body.event || "").toLowerCase().replace("_", ".");
    if (event && event !== "messages.upsert") return;

    // Se a instância configurada não bater, ignora
    if (body.instance && config.evolution.instance && body.instance !== config.evolution.instance) {
      console.log(`[webhook] instância ignorada: ${body.instance} (esperada: ${config.evolution.instance})`);
      return;
    }

    const data = body.data;
    if (!data || !data.key) return;

    const key = data.key;
    const messageId = key.id;
    if (isDuplicate(messageId)) {
      console.log("[webhook] evento duplicado ignorado:", messageId);
      return;
    }

    // Evolution 2.3/2.4: se vier @lid no remoteJid, usa remoteJidAlt quando disponível
    let rawJid = key.remoteJid || "";
    if (rawJid.endsWith("@lid") && key.remoteJidAlt) {
      rawJid = key.remoteJidAlt;
    }

    // Ignora grupos, transmissões e status
    if (!rawJid || rawJid.includes("@g.us") || rawJid === "status@broadcast" || rawJid.includes("@broadcast")) {
      return;
    }

    const number = numberFromChatId(rawJid);
    if (!number) return;
    const chatId = `${number}@s.whatsapp.net`;

    // Mensagem enviada pela nossa própria conta
    if (key.fromMe) {
      // Se foi enviada pelo próprio bot via API, ignora para evitar loop
      if (evolution.wasSentByBot(messageId)) return;
      // Só registra handoff para conversas que o agente já estava atendendo,
      // evitando poluir o painel com conversas pessoais/de trabalho.
      if (!store.getExistingContact(chatId)) return;
      const texto = extractText(data.message);
      if (texto) handoff.registrarRespostaHumana(chatId, texto);
      return;
    }

    // Números ignorados (equipe)
    if (isIgnoredNumber(chatId) || isIgnoredNumber(number)) {
      console.log("[webhook] conversa desativada, ignorando:", chatId);
      return;
    }

    const senderName = data.pushName || null;
    const textPreview = extractText(data.message);
    const media = extractMedia(data);
    const textoParaGatilho = textPreview || media?.caption || "";

    // FILTRO DE ATIVAÇÃO (protege número pessoal/trabalho):
    // Só responde conversas já ativadas OU conversas novas que venham de anúncio (CTWA)
    // ou contenham uma das palavras-chave do produto. Contatos comuns ficam 100% ignorados
    // em silêncio (sem visto azul, sem digitando e sem poluir o painel).
    const existing = store.getExistingContact(chatId);
    if (existing?.atendimentoManual) {
      // Humano já assumiu essa conversa antes — apenas registra se já existia, sem reativar
      if (textPreview) store.appendHistory(chatId, "user", textPreview);
      return;
    }

    if (config.gatilho.ativo && !existing?.ativadoPorGatilho) {
      const veioDeAnuncio = isFromAd(data);
      const bateuPalavra = matchesTriggerKeyword(textoParaGatilho);
      if (!veioDeAnuncio && !bateuPalavra) {
        console.log(`[gatilho] ignorado (contato comum fora do gatilho): ${chatId}`);
        return;
      }
      store.ativarContato(chatId, veioDeAnuncio ? "anuncio" : "palavra-chave");
      console.log(`[gatilho] contato ATIVADO (${veioDeAnuncio ? "anúncio" : "palavra-chave"}): ${chatId}`);
    }

    // Confirmação de leitura ("visto" azul) — só depois de passar pelo filtro!
    if (messageId) evolution.markRead(key).catch(() => {});

    // Mídia (áudio, imagem, documento, figurinha, vídeo)
    if (media) {
      if (media.category === "sticker") {
        debounce.pushText(chatId, number, "[a pessoa enviou uma figurinha]", senderName);
        return;
      }

      if (media.category === "video") {
        debounce.pushImmediate(
          chatId,
          number,
          `[a pessoa enviou um vídeo${media.caption ? ` com a legenda: "${media.caption}"` : ""} — você não consegue abrir esse tipo de arquivo]`,
          senderName
        );
        return;
      }

      console.log(`[webhook] mídia recebida: ${media.category} | mime=${media.mimetype}`);
      try {
        let base64 = media.inlineBase64;
        let mimetypeReal = media.mimetype;

        if (!base64) {
          const baixado = await evolution.downloadMessageMedia(key);
          base64 = baixado.base64;
          if (baixado.mimetype) mimetypeReal = baixado.mimetype;
        }

        const conteudo = Buffer.from(String(base64).replace(/^data:[^;]+;base64,/, ""), "base64");

        if (media.category === "audio") {
          const texto = await transcribeAudio(conteudo, mimetypeReal);
          debounce.pushImmediate(chatId, number, `[áudio transcrito]: ${texto}`, senderName);
          return;
        }
        if (media.category === "image") {
          const desc = await describeImage(conteudo, media.caption, mimetypeReal || "image/jpeg");
          debounce.pushImmediate(chatId, number, `[imagem recebida]: ${desc}`, senderName);
          return;
        }
        if (media.category === "document") {
          const desc = await describeDocument(conteudo, media.filename);
          debounce.pushImmediate(chatId, number, `[documento recebido]: ${desc}`, senderName);
          return;
        }
      } catch (err) {
        console.error(`Falha ao processar mídia (${media.category}):`, err.message);
        debounce.pushImmediate(
          chatId,
          number,
          `[a pessoa enviou um ${media.category} mas não foi possível abrir o arquivo — peça pra ela descrever em texto]`,
          senderName
        );
        return;
      }
    }

    const text = extractText(data.message);
    if (!text) return;

    debounce.pushText(chatId, number, text, senderName);
  } catch (err) {
    console.error("Erro processando webhook:", err);
  }
});

module.exports = router;
