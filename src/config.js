// Licenciado para: araujoliedson048@gmail.com
require("dotenv").config();

// A configuração vem da TELA (data/configuracao.json), não do .env.
// O .env continua funcionando como valor inicial, mas o que foi salvo na tela sempre vence.
const cfg = require("./painel/configuracao");

const v = (chave, env, padrao = "") => cfg.valor(chave, process.env[env]) || padrao;

module.exports = {
  get evolution() {
    return {
      baseUrl: v("evolutionUrl", "EVOLUTION_BASE_URL").replace(/\/+$/, ""),
      apiKey: v("evolutionApiKey", "EVOLUTION_API_KEY"),
      instance: v("evolutionInstance", "EVOLUTION_INSTANCE"),
    };
  },
  get ia() {
    return {
      apiKey: v("groqKey", "GROQ_API_KEY") || v("openaiKey", "OPENAI_API_KEY"),
      baseUrl: v("groqBaseUrl", "GROQ_BASE_URL", "https://api.groq.com/openai/v1").replace(/\/+$/, ""),
      chatModel: v("groqModelo", "GROQ_CHAT_MODEL", "llama-3.3-70b-versatile"),
      visionModel: v("groqVisionModelo", "GROQ_VISION_MODEL", "meta-llama/llama-4-scout-17b-16e-instruct"),
      transcribeModel: process.env.GROQ_TRANSCRIBE_MODEL || "whisper-large-v3-turbo",
    };
  },
  // alias para compatibilidade
  get openai() {
    return this.ia;
  },
  server: {
    port: Number(process.env.PORT) || 3333,
    webhookSecret: process.env.WEBHOOK_SECRET || "webhook",
  },

  get negocio() {
    return {
      nome: v("negocioNome", "NEGOCIO_NOME", "Meu Negócio"),
      operador: v("operadorNome", "OPERADOR_NOME", "nosso especialista"),
    };
  },

  get oferta() {
    return {
      nome: v("ofertaNome", "OFERTA_NOME"),
      price: v("ofertaPreco", "OFERTA_PRECO"),
      link: v("ofertaLink", "OFERTA_LINK"),
    };
  },

  get adminNumber() {
    return v("adminNumero", "ADMIN_NUMBER") || null;
  },
  get callAdminNumber() {
    return v("adminNumero", "CALL_ADMIN_NUMBER") || v("adminNumero", "ADMIN_NUMBER") || null;
  },
  get ignoreNumbers() {
    return (v("ignorarNumeros", "IGNORE_NUMBERS") || "")
      .split(",")
      .map((n) => n.replace(/\D/g, ""))
      .filter(Boolean);
  },
  get gatilho() {
    const padrao = [
      "gostaria de saber mais sobre o material do ibge",
      "material do ibge",
      "material ibge",
      "ibge",
      "recenseador",
      "recenseadora",
      "censo",
      "agropecuario",
      "censo agro",
      "cesgranrio",
      "simulado",
      "simulados",
      "reta final",
      "300 questoes",
      "questoes comentadas",
      "questoes ibge",
      "edital 03/2026",
      "edital ibge",
      "edital",
      "gabarito comentado",
      "guia visual",
      "amostra gratis",
      "amostra ibge",
      "apostila ibge",
      "apostila",
      "concurso ibge",
      "prova do ibge",
      "prova ibge",
      "processo seletivo ibge",
      "19,90",
      "eduzz",
      "conhecimentos tecnicos",
    ].join(", ");
    const bruto = v("palavrasGatilho", "GATILHO_PALAVRAS", padrao);
    const palavras = bruto
      .split(/[\n,;]+/)
      .map((s) =>
        s
          .trim()
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
      )
      .filter(Boolean);
    return {
      ativo: process.env.GATILHO_ATIVO !== "false",
      palavras,
    };
  },
  get callLink() {
    return v("callLink", "CALL_LINK") || null;
  },

  get googleCalendar() {
    return {
      calendarId: v("calendarId", "GOOGLE_CALENDAR_ID", "primary"),
      oauthClientId: v("googleClientId", "GOOGLE_CALENDAR_OAUTH_CLIENT_ID") || null,
      oauthClientSecret: v("googleClientSecret", "GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET") || null,
      oauthRefreshToken: v("googleRefreshToken", "GOOGLE_CALENDAR_OAUTH_REFRESH_TOKEN") || null,
      timezone: v("fusoHorario", "CALENDAR_TIMEZONE", "America/Sao_Paulo"),
    };
  },

  get cakto() {
    return { webhookSecret: process.env.CAKTO_WEBHOOK_SECRET || null };
  },

  /** Senha do painel — também editável pela tela. */
  get painelSenha() {
    return v("painelSenha", "PAINEL_SENHA");
  },
};
