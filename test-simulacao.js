// Licenciado para: araujoliedson048@gmail.com
// Harness seguro: intercepta uazapi (console.log em vez de WhatsApp real).
const path = require("path");
const Module = require("module");

const originalRequire = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === "./uazapi" || id.endsWith("src/uazapi") || id.endsWith("src\\uazapi")) {
    return {
      sendText: async (number, text) => { console.log(`\nBOT: ${text}`); return {}; },
      sendPresence: async () => {},
      sendMedia: async () => {},
      markRead: async () => {},
      downloadMessageMedia: async () => ({ base64: "", mimetype: "" }),
      getInstanceStatus: async () => ({}),
      randomDelay: () => 0,
    };
  }
  return originalRequire.apply(this, arguments);
};

const agent = require("./src/agent");

async function conversa(chatId, mensagens) {
  for (const m of mensagens) {
    console.log(`\nLEAD: ${m}`);
    await agent.processMessage(chatId, "5599999999990", m, { senderName: "Teste" });
  }
}

async function main() {
  console.log("===== CENARIO A: quer o curso, pergunta preco =====");
  await conversa("TESTE-WL-A@internal.test", [
    "Oi, vi o anúncio dos doces",
    "Quero aprender a fazer pra vender, quanto custa o curso?",
  ]);

  console.log("\n\n===== CENARIO B: encomenda (caminho de call) =====");
  await conversa("TESTE-WL-B@internal.test", [
    "Boa tarde! Queria encomendar um bolo de casamento pra outubro",
  ]);

  console.log("\n\n===== CENARIO C: pergunta fora dos fatos (nao pode inventar) =====");
  await conversa("TESTE-WL-C@internal.test", [
    "O curso ensina doces sem açúcar pra diabéticos?",
  ]);

  const fs = require("fs");
  const statePath = path.join(__dirname, "data", "state.json");
  const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
  for (const k of Object.keys(state.contacts)) if (k.includes("internal.test")) delete state.contacts[k];
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2));
  console.log("\n[cleanup] contatos de teste removidos");
}

main().catch((err) => { console.error(err); process.exit(1); });
