// Licenciado para: araujoliedson048@gmail.com
// Webhook de pagamento aprovado da Cakto (compra da oferta principal).
// Formato do payload (evento "purchase_approved"), conforme documentação pública da Cakto:
// { "secret": "...", "event": "purchase_approved",
//   "data": { "customer": { "name", "email", "phone" }, "product": { "name" }, "amount", ... } }
//
// Este webhook NÃO promete entrega instantânea — só confirma o recebimento pro comprador
// e avisa o admin pra fazer a entrega/liberação.
const express = require("express");
const config = require("./config");
const store = require("./store");
const uazapi = require("./evolution");

const router = express.Router();

function digitsOnly(value) {
  return (value || "").replace(/\D/g, "");
}

// Garante DDI 55 (Brasil) no número, já que a Cakto às vezes manda o telefone
// sem o código do país (ex: "34999999999" em vez de "5534999999999").
function normalizeBrazilNumber(rawDigits) {
  if (!rawDigits) return rawDigits;
  if (rawDigits.startsWith("55") && rawDigits.length >= 12) return rawDigits;
  return `55${rawDigits}`;
}

router.post("/", async (req, res) => {
  // responde rápido; a Cakto pode re-tentar se demorar
  res.sendStatus(200);

  try {
    const body = req.body || {};

    if (body.secret !== config.cakto.webhookSecret) {
      console.error("[cakto-webhook] secret inválido, ignorando payload.");
      return;
    }

    if (body.event !== "purchase_approved") {
      console.log(`[cakto-webhook] evento ignorado (não é purchase_approved): ${body.event}`);
      return;
    }

    const data = body.data || {};
    const customer = data.customer || {};
    const rawPhone = digitsOnly(customer.phone);
    if (!rawPhone) {
      console.error("[cakto-webhook] payload sem telefone do cliente.");
      return;
    }

    const normalizedDigits = normalizeBrazilNumber(rawPhone);

    let contact = store.findByPhone(normalizedDigits);
    let chatId = contact?.chatId;
    if (!chatId) {
      chatId = `${normalizedDigits}@s.whatsapp.net`;
      contact = store.getContact(chatId);
    }

    store.setName(chatId, customer.name);
    store.setPaid(chatId, true);

    const number = normalizedDigits;
    const confirmText = `Recebemos seu pagamento de ${config.oferta.nome || "sua compra"}, ${customer.name?.split(" ")[0] || ""}! 🎉

Sua entrega/acesso está sendo preparada e você recebe as instruções por e-mail (${customer.email || "o e-mail usado na compra"}) em instantes.

Qualquer coisa, é só chamar aqui mesmo!`;
    await uazapi.sendText(number, confirmText);
    store.appendHistory(chatId, "assistant", confirmText);

    if (config.adminNumber) {
      const adminText = `💰 Venda aprovada — ${customer.name || "?"} (${customer.email || "sem e-mail"})\nTelefone: ${normalizedDigits}\nValor: ${data.amount}\n\nAção: fazer a entrega/liberação do acesso.`;
      await uazapi.sendText(config.adminNumber, adminText);
    }

    console.log(`[cakto-webhook] venda registrada para ${chatId} (valor: ${data.amount})`);
  } catch (err) {
    console.error("[cakto-webhook] erro processando webhook de pagamento:", err);
  }
});

module.exports = router;
