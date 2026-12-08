// Licenciado para: araujoliedson048@gmail.com
require('../sva-licenca.cjs'); // licença do Método SVA: confere na partida
const path = require("path");
const express = require("express");
const config = require("./config");
const webhookRouter = require("./webhook");
const followup = require("./followup");
const store = require("./store");
const { criarPainel } = require("./painel");

store.load();

// O painel mostra as conversas dos clientes e deixa responder por eles: não existe modo aberto.
// A senha vem do .env (PAINEL_SENHA) ou do que já foi salvo na tela de Configuração.
if (!config.painelSenha) {
  console.error(
    "\nPAINEL_SENHA não está definida. O agente não sobe sem a senha do painel.\n" +
      "Abra o arquivo .env, preencha PAINEL_SENHA e inicie de novo (veja o WHITELABEL.md).\n"
  );
  process.exit(1);
}

const app = express();
app.set("trust proxy", 1);
app.use(express.json({ limit: "10mb" }));

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "..", "views"));

app.get("/health", (req, res) => res.json({ ok: true, uptime: process.uptime() }));

// webhook da uazapi (mensagens recebidas do WhatsApp)
app.use(`/webhook/${config.server.webhookSecret}`, webhookRouter);

// webhook da Cakto (pagamento aprovado) — só monta se a instância configurou o secret
if (config.cakto.webhookSecret) {
  const caktoWebhookRouter = require("./cakto-webhook");
  app.use("/webhook/cakto-payment", caktoWebhookRouter);
}

// Painel do dono. Fica por último pra não interceptar as rotas de webhook acima.
app.use("/", criarPainel());

app.listen(config.server.port, () => {
  console.log(`Agente IA (${config.negocio.nome}) rodando na porta ${config.server.port}`);
  console.log(`Configure no painel Evolution API v2 (evento messages.upsert): https://<seu-dominio>/webhook/${config.server.webhookSecret}`);
  if (config.cakto.webhookSecret) {
    console.log(`Configure no painel Cakto: https://<seu-dominio>/webhook/cakto-payment`);
  }
  followup.start();
});

process.on("unhandledRejection", (err) => console.error("unhandledRejection:", err));
process.on("uncaughtException", (err) => console.error("uncaughtException:", err));
