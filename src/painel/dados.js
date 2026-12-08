// Licenciado para: araujoliedson048@gmail.com
// Leitura dos dados que o painel exibe.
//
// O agente já guarda tudo em store.js — este arquivo só interpreta esse estado e devolve
// números prontos pra tela. Nada aqui inventa dado: quando não houver informação, devolve
// zero ou lista vazia, e a tela diz que está vazio.
const fs = require("fs");
const path = require("path");
const store = require("../store");
const config = require("../config");

const DIA_MS = 24 * 60 * 60 * 1000;

function contatos() {
  const estado = store.getEstado ? store.getEstado() : null;
  if (estado?.contacts) return Object.values(estado.contacts);
  // store.js não expõe o estado inteiro; lê o mesmo arquivo que ele persiste (data/state.json)
  const arquivo = process.env.STORE_PATH || path.join(__dirname, "..", "..", "data", "state.json");
  if (!fs.existsSync(arquivo)) return [];
  try {
    const bruto = JSON.parse(fs.readFileSync(arquivo, "utf8"));
    return Object.values(bruto.contacts || {});
  } catch {
    return [];
  }
}

const ultimaAtividade = (c) => {
  const h = c.history || [];
  const ts = [c.lastInboundAt, c.humanTakeoverAt, c.checkoutSentAt, c.pausedAt].filter(Boolean);
  if (h.length) ts.push(h[h.length - 1].at || h[h.length - 1].ts);
  return ts.length ? Math.max(...ts.map(Number)) : null;
};

const dentroDe = (ts, ms) => ts && Date.now() - Number(ts) < ms;

/** Números do topo do painel. Todos derivados do estado real, nenhum estimado. */
function resumo() {
  const todos = contatos();
  const hoje = todos.filter((c) => dentroDe(ultimaAtividade(c), DIA_MS));
  const semana = todos.filter((c) => dentroDe(ultimaAtividade(c), 7 * DIA_MS));

  const mensagensHoje = hoje.reduce(
    (t, c) => t + (c.history || []).filter((m) => dentroDe(m.at || m.ts, DIA_MS)).length,
    0
  );

  return {
    conversasHoje: hoje.length,
    conversasSemana: semana.length,
    mensagensHoje,
    totalContatos: todos.length,
    aguardandoHumano: todos.filter((c) => c.paused).length,
    assumidasPorHumano: todos.filter((c) => c.atendimentoManual).length,
    reunioes: todos.filter((c) => c.callRequested).length,
    pagos: todos.filter((c) => c.paid).length,
  };
}

/** Lista para a tela de conversas, já ordenada pela atividade mais recente. */
function listaConversas({ busca = "", filtro = "todas" } = {}) {
  let lista = contatos().map((c) => {
    const h = c.history || [];
    const ultima = h.length ? h[h.length - 1] : null;
    return {
      chatId: c.chatId,
      telefone: (c.chatId || "").split("@")[0],
      nome: c.name || null,
      mensagens: h.length,
      ultimaFala: ultima ? String(ultima.content || "").slice(0, 120) : null,
      ultimoAutor: ultima ? ultima.role : null,
      atividade: ultimaAtividade(c),
      pausado: !!c.paused || !!c.atendimentoManual,
    atendidoNaMao: !!c.atendimentoManual,
      humanoAssumiu: !!c.atendimentoManual,
      pagou: !!c.paid,
      reuniao: !!c.callRequested,
      clienteAtivo: !!c.clienteAgencia,
    };
  });

  if (busca) {
    const q = busca.toLowerCase();
    lista = lista.filter(
      (c) => (c.nome || "").toLowerCase().includes(q) || c.telefone.includes(q.replace(/\D/g, ""))
    );
  }
  const filtros = {
    aguardando: (c) => c.pausado,
    humano: (c) => c.humanoAssumiu,
    reuniao: (c) => c.reuniao,
    clientes: (c) => c.pagou || c.clienteAtivo,
  };
  if (filtros[filtro]) lista = lista.filter(filtros[filtro]);

  return lista.sort((a, b) => (b.atividade || 0) - (a.atividade || 0));
}

function conversa(chatId) {
  const c = contatos().find((x) => x.chatId === chatId);
  if (!c) return null;
  return {
    chatId: c.chatId,
    telefone: (c.chatId || "").split("@")[0],
    nome: c.name || null,
    perfil: c.perfil || {},
    resumo: c.resumo || null,
    pausado: !!c.paused || !!c.atendimentoManual,
    atendidoNaMao: !!c.atendimentoManual,
    humanoAssumiu: !!c.atendimentoManual,
    pagou: !!c.paid,
    reuniao: !!c.callRequested,
    clienteAtivo: !!c.clienteAgencia,
    observacao: c.clienteAgenciaObs || null,
    historico: (c.history || []).map((m) => ({
      autor: m.role,
      texto: m.content,
      quando: m.at || m.ts || null,
    })),
  };
}

/** Custo de IA acumulado, lido do log que o openai.js já escreve. */
function custos() {
  const arquivo = path.join(__dirname, "..", "..", "data", "chat-costs.log");
  if (!fs.existsSync(arquivo)) return { total: 0, hoje: 0, chamadas: 0, linhas: [] };
  const linhas = fs
    .readFileSync(arquivo, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      const data = l.split(" | ")[0];
      const usd = Number((l.match(/usd=([\d.]+)/) || [])[1] || 0);
      return { data, usd };
    });
  const hojeISO = new Date().toISOString().slice(0, 10);
  return {
    total: linhas.reduce((t, l) => t + l.usd, 0),
    hoje: linhas.filter((l) => l.data.startsWith(hojeISO)).reduce((t, l) => t + l.usd, 0),
    chamadas: linhas.length,
    linhas: linhas.slice(-200).reverse(),
  };
}

/** Estado das conexões — o que precisa estar de pé pro agente funcionar. */
function conexoes() {
  const negocio = path.join(__dirname, "..", "..", "negocio.md");
  const negocioLocal = path.join(__dirname, "..", "..", "data", "negocio.local.md");
  const negocioLocalRaiz = path.join(__dirname, "..", "..", "negocio.local.md");
  const arquivoNegocio = fs.existsSync(negocioLocal)
    ? negocioLocal
    : fs.existsSync(negocioLocalRaiz)
      ? negocioLocalRaiz
      : negocio;
  return {
    whatsapp: {
      ok: !!(config.evolution.baseUrl && config.evolution.apiKey && config.evolution.instance),
      detalhe: config.evolution.baseUrl
        ? `${config.evolution.instance || "?"} @ ${config.evolution.baseUrl}`
        : "não configurado",
    },
    ia: { ok: !!config.ia.apiKey, detalhe: config.ia.chatModel || "—" },
    agenda: {
      ok: !!(config.googleCalendar?.oauthRefreshToken && config.googleCalendar?.calendarId),
      detalhe: config.googleCalendar?.calendarId || "não configurada",
    },
    conhecimento: {
      ok: fs.existsSync(arquivoNegocio),
      detalhe: fs.existsSync(arquivoNegocio)
        ? `${(fs.statSync(arquivoNegocio).size / 1024).toFixed(1)} KB`
        : "negocio.md ausente",
      caminho: arquivoNegocio,
    },
    pagamento: {
      ok: !!config.cakto?.webhookSecret,
      detalhe: config.cakto?.webhookSecret ? "webhook ativo" : "não configurado",
    },
  };
}

function lerConhecimento() {
  const c = conexoes().conhecimento;
  return c.ok ? fs.readFileSync(c.caminho, "utf8") : "";
}

function salvarConhecimento(texto) {
  // Grava sempre em data/negocio.local.md para persistir no volume /app/data no Docker/Easypanel.
  const destino = path.join(__dirname, "..", "..", "data", "negocio.local.md");
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.writeFileSync(destino, texto, "utf8");
  return destino;
}

module.exports = { resumo, listaConversas, conversa, custos, conexoes, lerConhecimento, salvarConhecimento };
