// Licenciado para: araujoliedson048@gmail.com
// Painel do agente. Monta em / e protege tudo com uma senha só — o produto é de um dono,
// não multiusuário. Se um dia precisar de time, é aqui que entra.
const path = require("path");
const express = require("express");
const session = require("express-session");
const dados = require("./dados");
const config = require("../config");
const store = require("../store");
const envio = require("./envio");
const multer = require("multer");

// arquivo fica em memória e vai direto pra uazapi em base64 — não escrevemos mídia de
// cliente em disco, que é dado sensível e viraria lixo acumulando no servidor.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: envio.LIMITE_BYTES } });

const cfgUsuario = require("./configuracao");

const marcaAtual = () => ({
  nome: cfgUsuario.valor("marcaNome", process.env.MARCA_NOME) || "Seu Agente",
  produto: cfgUsuario.valor("marcaProduto", process.env.MARCA_PRODUTO) || "Agente",
  sigla: (cfgUsuario.valor("marcaSigla", process.env.MARCA_SIGLA) || "AG").slice(0, 3).toUpperCase(),
  acento: cfgUsuario.valor("marcaAcento", process.env.MARCA_ACENTO) || "#FFB347",
});

function criarPainel() {
  const app = express.Router();

  app.use(express.urlencoded({ extended: true, limit: "2mb" }));
  app.use(
    session({
      secret: process.env.PAINEL_SESSION_SECRET || "troque-este-segredo",
      resave: false,
      saveUninitialized: false,
      cookie: { httpOnly: true, sameSite: "lax", maxAge: 30 * 24 * 60 * 60 * 1000 },
    })
  );
  app.use("/estatico", express.static(path.join(__dirname, "..", "..", "public")));

  const base = (req) => ({
    marca: marcaAtual(),
    negocio: config.negocio?.nome || marcaAtual().nome,
    pendencias: cfgUsuario.pendencias(),
    caminho: req.path,
    agente: {
      noAr: !!(
        config.evolution.baseUrl &&
        config.evolution.apiKey &&
        config.evolution.instance &&
        config.ia.apiKey
      ),
    },
    emEspera: dados.resumo().aguardandoHumano,
  });

  const exigirLogin = (req, res, next) => {
    const SENHA = config.painelSenha;
    if (!SENHA) return res.status(503).send("Painel bloqueado: defina PAINEL_SENHA no .env e reinicie."); // nunca fica aberto
    if (req.session?.autenticado) return next();
    res.redirect("/entrar");
  };

  // ---------- entrada ----------
  app.get("/entrar", (req, res) => {
    if (req.session?.autenticado) return res.redirect("/");
    res.render("entrar", { marca: marcaAtual(), erro: null });
  });

  app.post("/entrar", (req, res) => {
    if (req.body.senha && req.body.senha === config.painelSenha) {
      req.session.autenticado = true;
      return res.redirect("/");
    }
    res.status(401).render("entrar", { marca: marcaAtual(), erro: "Senha incorreta." });
  });

  app.get("/sair", (req, res) => req.session.destroy(() => res.redirect("/entrar")));

  app.use(exigirLogin);

  // ---------- painel ----------
  app.get("/", (req, res) => {
    const r = dados.resumo();
    const conversas = dados.listaConversas();

    // a linha do plantão: 24 blocos, um por hora das últimas 24h
    const agora = new Date();
    const horas = Array.from({ length: 24 }, (_, i) => {
      const d = new Date(agora.getTime() - (23 - i) * 3600000);
      return { hora: d.getHours(), inicio: d.setMinutes(0, 0, 0), qtd: 0 };
    });
    for (const c of conversas) {
      if (!c.atividade) continue;
      const bloco = horas.find((h) => c.atividade >= h.inicio && c.atividade < h.inicio + 3600000);
      if (bloco) bloco.qtd++;
    }
    const pico = Math.max(1, ...horas.map((h) => h.qtd));
    const madrugada = horas.filter((h) => h.hora >= 0 && h.hora < 7).reduce((t, h) => t + h.qtd, 0);

    res.render("painel", {
      ...base(req),
      r,
      horas,
      pico,
      madrugada,
      precisamDeVoce: conversas.filter((c) => c.pausado).slice(0, 8),
      recentes: conversas.slice(0, 8),
    });
  });

  // ---------- conversas (inbox) ----------
  // Lista e conversa dividem a mesma tela, como em qualquer aplicativo de mensagem: escolher
  // um contato não deve tirar a lista da frente de quem está atendendo vários ao mesmo tempo.
  const abrirInbox = (req, res) => {
    const filtro = req.query.filtro || "todas";
    const busca = req.query.q || "";
    const lista = dados.listaConversas({ busca, filtro });
    const alvo = req.params.chatId ? decodeURIComponent(req.params.chatId) : lista[0]?.chatId || null;
    const c = alvo ? dados.conversa(alvo) : null;
    if (req.params.chatId && !c) return res.status(404).render("naoencontrado", base(req));
    res.render("conversas", { ...base(req), lista, filtro, busca, c, erroEnvio: req.query.erro || null });
  };

  app.get("/conversas", abrirInbox);
  app.get("/conversas/:chatId", abrirInbox);

  // Enviar texto pela tela.
  app.post("/conversas/:chatId/enviar", async (req, res) => {
    const chatId = decodeURIComponent(req.params.chatId);
    try {
      await envio.enviarTexto(chatId, req.body.texto);
      res.redirect(`/conversas/${encodeURIComponent(chatId)}`);
    } catch (e) {
      res.redirect(`/conversas/${encodeURIComponent(chatId)}?erro=${encodeURIComponent(e.message)}`);
    }
  });

  // Enviar imagem, áudio, vídeo ou documento.
  app.post("/conversas/:chatId/midia", upload.single("arquivo"), async (req, res) => {
    const chatId = decodeURIComponent(req.params.chatId);
    try {
      if (!req.file) throw new Error("Nenhum arquivo escolhido.");
      await envio.enviarMidia(chatId, {
        buffer: req.file.buffer,
        mimetype: req.file.mimetype,
        nomeArquivo: req.file.originalname,
        legenda: req.body.legenda,
      });
      res.redirect(`/conversas/${encodeURIComponent(chatId)}`);
    } catch (e) {
      res.redirect(`/conversas/${encodeURIComponent(chatId)}?erro=${encodeURIComponent(e.message)}`);
    }
  });

  // O inbox pergunta por mensagens novas a cada poucos segundos, em vez de recarregar a
  // página inteira — recarregar perderia o que o dono está digitando.
  app.get("/api/conversas/:chatId/novidades", (req, res) => {
    const chatId = decodeURIComponent(req.params.chatId);
    res.json({ mensagens: envio.novidades(chatId, req.query.desde) });
  });

  // Devolver a conversa ao agente: usado quando o dono terminou de atender na mão.
  app.post("/conversas/:chatId/retomar", (req, res) => {
    const chatId = decodeURIComponent(req.params.chatId);
    store.reativarAgente(chatId);
    res.redirect(`/conversas/${encodeURIComponent(chatId)}`);
  });

  // ---------- conhecimento ----------
  app.get("/conhecimento", (req, res) => {
    res.render("conhecimento", {
      ...base(req),
      texto: dados.lerConhecimento(),
      salvo: req.query.salvo === "1",
      arquivo: dados.conexoes().conhecimento.caminho,
    });
  });

  app.post("/conhecimento", (req, res) => {
    dados.salvarConhecimento(req.body.texto || "");
    res.redirect("/conhecimento?salvo=1");
  });

  // ---------- conexões ----------
  app.get("/conexoes", (req, res) => {
    res.render("conexoes", { ...base(req), c: dados.conexoes(), webhookSecret: config.server.webhookSecret });
  });

  // ---------- configuração ----------
  app.get("/configuracao", (req, res) => {
    res.render("configuracao", {
      ...base(req),
      campos: cfgUsuario.CAMPOS,
      grupos: cfgUsuario.GRUPOS,
      valores: cfgUsuario.paraTela(),
      pendencias: cfgUsuario.pendencias(),
      salvo: req.query.salvo === "1",
    });
  });

  app.post("/configuracao", (req, res) => {
    cfgUsuario.salvar(req.body);
    res.redirect("/configuracao?salvo=1");
  });

  // ---------- custos ----------
  app.get("/custos", (req, res) => {
    res.render("custos", { ...base(req), custo: dados.custos() });
  });

  app.get("/api/ultimo-erro", (req, res) => {
    const fs = require("fs");
    const arq = path.join(__dirname, "..", "..", "data", "last-error.json");
    if (!fs.existsSync(arq)) return res.json({ erro: null });
    try {
      return res.json(JSON.parse(fs.readFileSync(arq, "utf8")));
    } catch {
      return res.json({ erro: null });
    }
  });

  return app;
}

module.exports = { criarPainel };
