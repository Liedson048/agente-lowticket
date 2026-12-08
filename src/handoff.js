// Licenciado para: araujoliedson048@gmail.com
// Detecção de "o humano assumiu a conversa".
//
// REGRA DA CASA, dita mais de uma vez e agora escrita em código:
// **se teve atendimento manual, o bot é desligado PARA SEMPRE naquela conversa.**
//
// Antes isso era uma janela de 12 horas, e o agente voltava sozinho depois — foi assim que
// ele reapareceu em conversa que o atendente humano já estava tocando. Não existe mais
// prazo: uma resposta manual encerra o atendimento automático daquele contato em definitivo.
//
// Para religar, é preciso ato deliberado: `store.reativarAgente(chatId)` (o painel expõe isso
// como "Devolver ao agente"). Nada reativa sozinho — nem tempo, nem mensagem nova do lead.
const fs = require("fs");
const path = require("path");
const store = require("./store");

// Log de respostas reais do atendente — matéria-prima pra calibrar o tom do agente com exemplos
// de verdade, em vez de adjetivo genérico no prompt.
const TOM_LOG = path.join(__dirname, "..", "respostas-do-atendente.log");

function registrarRespostaHumana(chatId, texto) {
  // entra no histórico como fala do assistente: pro modelo, é "o que a gente já respondeu"
  store.appendHistory(chatId, "assistant", texto);
  store.setHumanTakeover(chatId);

  const contato = store.getContact(chatId);
  const primeiraVez = !contato.atendimentoManual;
  contato.atendimentoManual = true; // desligamento definitivo
  contato.atendimentoManualEm = contato.atendimentoManualEm || Date.now();

  const linha = `${new Date().toISOString()} | ${chatId} | ${texto.replace(/\n/g, " ")}\n`;
  fs.appendFile(TOM_LOG, linha, () => {});

  if (primeiraVez) {
    console.log(`[handoff] ${chatId}: atendimento manual — agente DESLIGADO nesta conversa em definitivo.`);
  }
}

/** O bot fica quieto para sempre depois de qualquer atendimento manual. */
function botDeveFicarQuieto(chatId) {
  return !!store.getContact(chatId)?.atendimentoManual;
}

module.exports = { registrarRespostaHumana, botDeveFicarQuieto };
