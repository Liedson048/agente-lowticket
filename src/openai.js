// Licenciado para: araujoliedson048@gmail.com
// Camada de IA adaptada para Groq (compatível com SDK OpenAI).
// Permite salvar/trocar a chave pelo painel sem reiniciar o servidor.
const fs = require("fs");
const os = require("os");
const path = require("path");
const axios = require("axios");
const OpenAI = require("openai");
const pdfParse = require("pdf-parse");
const config = require("./config");

const COST_LOG = path.join(__dirname, "..", "data", "chat-costs.log");

// Cache do cliente por chave+baseUrl para evitar recriar a cada chamada e ainda
// refletir alterações feitas pelo painel imediatamente.
let cachedClient = null;
let cachedKey = "";

function getClient() {
  const { apiKey, baseUrl } = config.ia;
  if (!apiKey) {
    throw new Error("Chave da Groq (GROQ_API_KEY) não configurada.");
  }
  const cacheSig = `${baseUrl}|${apiKey}`;
  if (!cachedClient || cachedKey !== cacheSig) {
    cachedClient = new OpenAI({ apiKey, baseURL: baseUrl });
    cachedKey = cacheSig;
  }
  return cachedClient;
}

// No plano gratuito da Groq o custo efetivo é US$ 0.00.
// Mantemos o registro de tokens e chamadas em chat-costs.log para o painel de Consumo.
const PRECOS = {
  "llama-3.3-70b-versatile": { in: 0, out: 0 },
  "meta-llama/llama-4-scout-17b-16e-instruct": { in: 0, out: 0 },
  "gpt-4o": { in: 2.5, out: 10 },
  "gpt-4o-mini": { in: 0.15, out: 0.6 },
};

function logCost(model, usage) {
  if (!usage) return;
  const p = PRECOS[model] || { in: 0, out: 0 };
  const usd = (usage.prompt_tokens / 1e6) * p.in + (usage.completion_tokens / 1e6) * p.out;
  const line = `${new Date().toISOString()} | model=${model} | in=${usage.prompt_tokens} | out=${usage.completion_tokens} | usd=${usd.toFixed(5)}\n`;
  fs.appendFile(COST_LOG, line, () => {});
}

const LAST_ERROR_FILE = path.join(__dirname, "..", "data", "last-error.json");

function saveLastError(model, err) {
  try {
    fs.mkdirSync(path.dirname(LAST_ERROR_FILE), { recursive: true });
    fs.writeFileSync(
      LAST_ERROR_FILE,
      JSON.stringify(
        {
          at: new Date().toISOString(),
          model,
          status: err?.status || null,
          code: err?.code || err?.error?.code || null,
          message: err?.message || String(err),
        },
        null,
        2
      ),
      "utf8"
    );
  } catch {}
}

async function chatCompletion(messages, tools, opts = {}) {
  const client = getClient();
  const model = opts.model || config.ia.chatModel;
  const payload = {
    model,
    messages,
    temperature: opts.temperature ?? 0.5,
  };
  if (tools && tools.length) {
    payload.tools = tools;
    payload.tool_choice = "auto";
  }

  try {
    const response = await client.chat.completions.create(payload);
    logCost(model, response.usage);
    return response.choices[0].message;
  } catch (err) {
    const msg = String(err?.message || "");
    const code = err?.error?.code || err?.code || "";
    // Groq ocasionalmente retorna 400 tool_use_failed em modelos Llama/OSS:
    // faz fallback automático sem tools, instruindo a responder em texto puro de WhatsApp.
    if (payload.tools && (code === "tool_use_failed" || msg.includes("tool_use_failed") || err?.status === 400)) {
      console.warn(`[groq] tool_use_failed/400 com tools (${msg.slice(0, 140)}), tentando novamente sem tools...`);
      try {
        const avisoSemTools = {
          role: "system",
          content:
            "IMPORTANTE: responda SOMENTE em texto normal de WhatsApp em português. " +
            "NUNCA escreva JSON, chaves {}, 'role', 'function_call' ou nomes de funções como 'enviar_link_oferta'. " +
            (config.oferta.link ? `Quando for mandar o link de compra, escreva diretamente a URL: ${config.oferta.link}` : ""),
        };
        const retryPayload = {
          model,
          messages: [...messages, avisoSemTools],
          temperature: opts.temperature ?? 0.5,
        };
        const retryResp = await client.chat.completions.create(retryPayload);
        logCost(model, retryResp.usage);
        return retryResp.choices[0].message;
      } catch (retryErr) {
        saveLastError(model, retryErr);
        throw retryErr;
      }
    }
    saveLastError(model, err);
    throw err;
  }
}

async function toBuffer(fonte) {
  if (Buffer.isBuffer(fonte)) return fonte;
  const { data } = await axios.get(fonte, { responseType: "arraybuffer" });
  return Buffer.from(data);
}

const EXT_POR_MIME = {
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/ogg": "ogg",
  "audio/ogg; codecs=opus": "ogg",
  "audio/oga": "oga",
  "audio/wav": "wav",
  "audio/webm": "webm",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
};

async function transcribeAudio(fonte, mimetype = "audio/ogg") {
  const client = getClient();
  const data = await toBuffer(fonte);
  const mimeClean = (mimetype || "").toLowerCase().split(";")[0].trim();
  const ext = EXT_POR_MIME[(mimetype || "").toLowerCase()] || EXT_POR_MIME[mimeClean] || "ogg";
  const tmpPath = path.join(os.tmpdir(), `audio-${Date.now()}.${ext}`);
  fs.writeFileSync(tmpPath, data);
  try {
    const result = await client.audio.transcriptions.create({
      file: fs.createReadStream(tmpPath),
      model: config.ia.transcribeModel,
      language: "pt",
    });
    return result.text;
  } finally {
    fs.unlink(tmpPath, () => {});
  }
}

async function describeImage(fonte, caption, mimetype = "image/jpeg") {
  const buf = await toBuffer(fonte);
  const mimeClean = (mimetype || "image/jpeg").split(";")[0].trim();
  const mediaUrl = `data:${mimeClean};base64,${buf.toString("base64")}`;
  const message = await chatCompletion(
    [
      {
        role: "user",
        content: [
          {
            type: "text",
            text: caption
              ? `O contato enviou uma imagem com a legenda: "${caption}". Descreva brevemente em português o que aparece na imagem, focando em qualquer informação relevante para atendimento (ex.: print de dúvida de acesso, foto do negócio/produto do lead).`
              : "O contato enviou uma imagem. Descreva brevemente em português o que aparece, focando em qualquer informação relevante para atendimento.",
          },
          { type: "image_url", image_url: { url: mediaUrl } },
        ],
      },
    ],
    undefined,
    { model: config.ia.visionModel }
  );
  return message.content;
}

const MAX_DOC_CHARS = 6000;

async function describeDocument(fonte, fileName) {
  const data = await toBuffer(fonte);
  const isPdf = (fileName || "").toLowerCase().endsWith(".pdf");

  if (!isPdf) {
    return `Documento recebido (${fileName || "arquivo sem nome"}). Não consigo ler o conteúdo desse tipo de arquivo automaticamente.`;
  }

  try {
    const parsed = await pdfParse(Buffer.from(data));
    const text = (parsed.text || "").trim();
    if (!text) {
      return `PDF recebido (${fileName || "sem nome"}), mas parece ser um documento escaneado/sem texto selecionável — não consigo ler o conteúdo automaticamente.`;
    }
    const truncated = text.length > MAX_DOC_CHARS ? text.slice(0, MAX_DOC_CHARS) + "\n[...documento truncado...]" : text;
    return `Conteúdo do PDF recebido (${fileName || "sem nome"}):\n${truncated}`;
  } catch (err) {
    console.error("Falha ao extrair texto do PDF:", err.message);
    return `PDF recebido (${fileName || "sem nome"}), mas não consegui abrir o arquivo pra ler o conteúdo.`;
  }
}

module.exports = { chatCompletion, transcribeAudio, describeImage, describeDocument };
