// Licenciado para: araujoliedson048@gmail.com
// Relógio de urgência: varre os contatos periodicamente e dispara follow-up quando o
// contato recebeu o link de checkout do curso e não respondeu nem comprou dentro do prazo.
// Usa uma varredura por intervalo (em vez de setTimeout por contato) porque o estado é
// persistido em disco (data/state.json) e assim sobrevive a um restart do processo.
const store = require("./store");
const uazapi = require("./evolution");
const agent = require("./agent");

const SWEEP_MS = 60 * 1000; // varre a cada 1 minuto
const STAGE1_MS = 20 * 60 * 1000; // 1º follow-up: 20 min sem resposta após o link
const STAGE2_MS = 24 * 60 * 60 * 1000; // 2º follow-up (final com amostra): +24h depois do 1º

async function sweepOnce() {
  const pending = store.listPendingFollowUps({ stage1Ms: STAGE1_MS, stage2Ms: STAGE2_MS });
  for (const contact of pending) {
    const number = (contact.chatId || "").split("@")[0];
    if (!number) continue;
    try {
      if (contact.followUpStage === 0) {
        const text = agent.followUpMessage1();
        await uazapi.sendText(number, text);
        store.appendHistory(contact.chatId, "assistant", text);
        store.setFollowUpStage(contact.chatId, 1);
      } else if (contact.followUpStage === 1) {
        const text = agent.followUpMessage2();
        await uazapi.sendText(number, text);
        store.appendHistory(contact.chatId, "assistant", text);
        store.setFollowUpStage(contact.chatId, 2); // final, não manda mais nada depois disso
      }
    } catch (err) {
      console.error(`Erro mandando follow-up para ${contact.chatId}:`, err.message);
    }
  }
}

function start() {
  setInterval(() => {
    sweepOnce().catch((err) => console.error("Erro na varredura de follow-up:", err));
  }, SWEEP_MS);
  console.log(`Relógio de follow-up de urgência ativo (varredura a cada ${SWEEP_MS / 1000}s).`);
}

module.exports = { start, sweepOnce };
