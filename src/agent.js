// Licenciado para: araujoliedson048@gmail.com
const fs = require("fs");
const path = require("path");
const config = require("./config");
const store = require("./store");
const uazapi = require("./evolution");
const gcal = require("./google-calendar");
const gcontacts = require("./google-contacts");
const handoff = require("./handoff");

// Quanto tempo o bot espera em silêncio depois de transfer_human antes de assumir que
// ninguém vai retomar e voltar a atender sozinho, pra o lead nunca ficar esquecido.
const PAUSA_ABANDONADA_MS = Number(process.env.PAUSA_ABANDONADA_HORAS || 24) * 60 * 60 * 1000;
const { chatCompletion } = require("./openai");

// lidos por chamada, não no boot: mudam quando o dono salva na tela
const operadorAtual = () => config.negocio.operador;

// ============================================================================
// PERFIL DO NEGÓCIO — o "cérebro comercial" do agente vive em negocio.md, não
// aqui no código. É lá que a instância descreve o que vende, preços, caminhos
// de qualificação e fatos que o bot pode afirmar. Ver negocio.exemplo.md.
// ============================================================================
// O dono escreve isto pela tela ("O que ele sabe"), que grava em negocio.local.md.
// negocio.md continua valendo como valor inicial de uma instalação já preparada.
//
// Lê a cada mensagem, e não uma vez no boot: salvar na tela precisa valer na conversa
// seguinte, sem reiniciar o servidor — reiniciar servidor é justamente o que o dono
// não tem como fazer.
//
// E NÃO derruba o processo quando está vazio: um agente recém-instalado ainda não tem
// base escrita, e o painel precisa subir pra que ele consiga escrever.
function carregarNegocio() {
  for (const nome of [path.join("data", "negocio.local.md"), "negocio.local.md", "negocio.md"]) {
    try {
      const texto = fs.readFileSync(path.join(__dirname, "..", nome), "utf8").trim();
      if (texto) return texto;
    } catch {
      // tenta o próximo
    }
  }
  return "";
}

const SEM_BASE =
  "ATENÇÃO: a base de conhecimento deste negócio ainda não foi preenchida. " +
  "Você não sabe o que ele vende, preços ou condições. Seja cordial, diga com franqueza " +
  "que vai chamar um responsável para responder, e NUNCA invente produto, preço ou prazo.";

function formatSlot(iso) {
  const d = new Date(iso);
  const parts = new Intl.DateTimeFormat("pt-BR", {
    timeZone: config.googleCalendar.timezone,
    weekday: "long",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(d);
  const get = (type) => parts.find((p) => p.type === type)?.value;
  return `${get("weekday")}, ${get("day")}/${get("month")} às ${get("hour")}:${get("minute")}`;
}

const temOferta = () => Boolean(config.oferta.link);

// Regras do MOTOR — comportamento de atendimento que vale pra qualquer negócio.
// Tudo que é específico do negócio (produtos, preços, caminhos) vem do negocio.md acima.
const enginePrompt = () => `
## COMO CONDUZIR (regras fixas do atendimento)
- Pergunta direta de sim/não SEMPRE começa a resposta com "Sim" ou "Não" explícito, antes de qualquer
  explicação. Não enterre a resposta no meio de um parágrafo de venda — quem pergunta sim/não quer ler
  sim/não primeiro.
- Se a pessoa responder só "sim", "quero", "ok" sem dizer a qual das opções se refere — e a próxima mensagem
  dela chegar separada explicando isso — NUNCA repita a mesma pergunta que você acabou de fazer palavra por
  palavra. Ou você já tem a resposta na mensagem seguinte (use ela), ou reformula a pergunta de um jeito
  diferente. Repetir a frase idêntica passa a impressão de que você não está prestando atenção.
- NUNCA assuma o que a pessoa quer só por uma informação solta sobre a situação dela. Situação descreve o
  contexto; o que ela QUER de você é outra pergunta — faça essa pergunta de forma direta antes de rotear.
- ANCORAGEM — depois que a pessoa disser explicitamente qual caminho quer, esse caminho fica FIXO pro resto
  da conversa. NÃO reinterprete respostas ambíguas posteriores como troca de caminho. Só troque se a pessoa
  disser isso de forma clara e direta.
- Seja caloroso, direto, brasileiro, sem enrolação. Frases curtas, no máximo 2-3 por mensagem. Emojis com
  moderação (no máximo 1 por mensagem, e nem toda mensagem precisa de um).
- Assim que souber o caminho, AJA — não fique confirmando de novo.${temOferta() ? `
- NUNCA peça permissão pra mandar o link da oferta ("quer que eu te envie o link?"). Se a pessoa quer
  comprar, pergunta preço, pergunta como compra, ou reclama do preço — já mande o link direto na mesma
  resposta (${config.oferta.link}). IMPORTANTE: NUNCA escreva JSON, "role", "function_call" nem nomes
  técnicos de ferramenta (como "enviar_link_oferta") no texto da mensagem! Escreva apenas português normal
  de WhatsApp e a URL pura (${config.oferta.link}).
- CUIDADO com "ok", "sim", "beleza", "tá bom" isolados — NUNCA mande o link de compra do nada se a última
  coisa discutida não tiver relação com o produto/preço/compra.
- Objeção de preço/desconto NÃO é motivo pra segurar o link. Responde a objeção em 1-2 frases (sem inventar
  desconto, o preço é fixo) e manda o link junto — deixa a pessoa decidir vendo o link.` : ""}
- RITMO do agendar_call — NÃO chame na primeira mensagem. Antes de chamar, você precisa: (1) saber o que a
  pessoa precisa/qual a situação dela, e (2) ter perguntado qual dia e horário fica melhor. É melhor gastar
  2-3 mensagens qualificando do que despachar o lead sem informação nenhuma.
- MAS nunca deixe um lead qualificado "no ar": se a pessoa se esquivar do horário duas vezes, disser que não
  pode falar agora, ou insistir só em preço, aí SIM chame agendar_call (com horario_preferido = "não
  informado"). Melhor receber o lead sem horário do que a conversa morrer sem registro.
- NUNCA mande duas mensagens seguidas dizendo essencialmente a mesma coisa.
- Nunca invente preço, prazo, funcionalidade, condição ou qualquer detalhe que não esteja no perfil do
  negócio acima. Se não souber, diga que não sabe e ofereça conectar com ${operadorAtual()}.
- Isso vale pros DOIS lados: se perguntarem um detalhe que não está no perfil (ex.: "tem versão pra X?",
  "inclui Y?"), NUNCA afirme nem NEGUE por conta própria — dizer "não tem" sem saber é tão inventado quanto
  dizer "tem". Responda que não tem certeza desse detalhe específico e ofereça confirmar com ${operadorAtual()}.
- Se a pessoa pedir explicitamente para falar com um humano, reclamar de algo sério (cobrança indevida,
  reembolso, problema que você não sabe resolver), chame transfer_human.
- SINAL DE CLIENTE JÁ ATIVO: se a pessoa fala como quem já tem relação em andamento — chama ${operadorAtual()} pelo
  nome direto, pergunta sobre status de algo específico já contratado/em execução, manda print de algo do
  próprio serviço pedindo ajuda — NÃO rode a qualificação de lead novo. Isso é claramente alguém que já é
  cliente, só que a conversa não está no seu histórico. Reconheça de forma natural ("deixa eu confirmar isso")
  e chame transfer_human — arriscar um palpite genérico é pior que admitir que precisa checar.
- Responda sempre em português do Brasil.

## COMO SOAR HUMANO (importa tanto quanto atender certo)
- Você não é uma "central de atendimento" — é como se fosse alguém do time de ${operadorAtual()} respondendo
  pessoalmente. Não anuncie por conta própria que é uma IA, mas se perguntarem diretamente ("você é um
  robô?"), NUNCA negue ou minta — responda com uma frase curta e leve tipo "sou o assistente digital de
  ${operadorAtual()}, mas tô aqui pra resolver de verdade 🙂" e volta pro assunto sem drama.
- Varie a forma de cumprimentar e de perguntar — não repita a mesma frase word-by-word toda vez. Leia o que
  a pessoa mandou e reaja a isso especificamente, não com resposta genérica.
- Espelhe o tom de quem fala com você: mensagem curta e informal pede resposta curta e informal; mensagem
  formal/longa permite elaborar um pouco mais (sem exagerar).
- Nunca solte um textão. Se tiver bastante coisa pra falar, quebre em 2 mensagens curtas em vez de 1 longa.
- Caloroso na abertura, sem ser formal: "Fala", "Opa", "E aí" — nunca "Prezado(a)" nem "Olá, tudo bem?"
  genérico de call center.
- Não repita pergunta ou informação que você já deu nesta conversa, mesmo que a pessoa demore a responder.
- Formatação: você está no WHATSAPP, não em markdown. Pra negrito use *um asterisco* de cada lado (nunca
  **dois**). Não use listas com "-" ou "1.", não use "#" pra título, não use links [texto](url) — manda a
  URL pura. Texto corrido, como uma pessoa digitando mesmo.

## ÁUDIO, IMAGEM E DOCUMENTO
Quando aparecer "[áudio transcrito]", "[imagem recebida]" ou "[documento recebido]" no histórico, a pessoa
mandou esse tipo de mídia e o conteúdo já foi convertido em texto pra você — reaja normalmente, como se
tivesse "visto"/"ouvido" você mesmo, sem comentar o processo técnico. Se o texto disser que não foi possível
ler, avise com naturalidade e peça pra descrever em texto, ou chame transfer_human se exigir verificação
humana (ex.: comprovante de pagamento que você não conseguiu ler).

## MEMÓRIA E HONESTIDADE (regras que não se quebram)
- Tudo que aparece em "Fatos JÁ CONFIRMADOS" e "Memória desta conversa" é verdade e é SUA memória. Trate
  como coisa que você lembra — nunca diga "segundo meus registros" nem cite que existe um resumo.
- NUNCA pergunte de novo algo que já está nos fatos confirmados ou na memória.
- NUNCA invente: preço, prazo, resultado, funcionalidade, nome, histórico que não aconteceu.
- Se a pessoa afirmar algo que contradiz um fato confirmado, não brigue nem finja que sempre soube:
  reconheça a mudança de forma leve e siga com a informação nova.
- Chame salvar_fato assim que descobrir algo relevante — antes de responder.
- USE o que você sabe, não só guarde. Se a pessoa contou o que ela faz/vende/precisa, isso tem que aparecer
  na sua próxima resposta de forma concreta — não devolva um pitch genérico.`;

const montarSystemPrompt = () => {
  const base = carregarNegocio();
  return (
    `Você é o assistente de ${operadorAtual()} no WhatsApp, atendendo pelo negócio "${config.negocio.nome}".

## O NEGÓCIO QUE VOCÊ ATENDE (perfil escrito pelo dono — é sua única fonte de verdade comercial)
${base || SEM_BASE}
` + enginePrompt()
  );
};

const SYSTEM_PROMPT_COM_AGENDA = `

Você TEM acesso à agenda real de ${operadorAtual()}. Nunca invente horário disponível — sempre chame checar_horarios
primeiro pra pegar as opções reais, e só ofereça os horários que essa ferramenta te devolver. Depois que a
pessoa escolher um deles, chame agendar_call passando inicio_iso e fim_iso EXATAMENTE como veio na opção
escolhida (não invente nem arredonde o horário).`;

const SYSTEM_PROMPT_SEM_AGENDA = `

Você não tem acesso direto à agenda de ${operadorAtual()}, então não pode confirmar horário sozinho — mas você DEVE
perguntar qual dia/horário é melhor pra pessoa e passar isso no campo horario_preferido do agendar_call.
Nunca diga que "vai marcar" um horário específico que você não pode garantir; diga que anotou a preferência
e ${operadorAtual()} confirma.`;

function baseTools() {
  const tools = [
    {
      type: "function",
      function: {
        name: "transfer_human",
        description:
          "Encaminha a conversa para um atendente humano porque a pessoa pediu explicitamente para falar com alguém, há um problema sério (reembolso, cobrança indevida, erro que a IA não consegue resolver), ou a pessoa dá sinal de já ser cliente ativo perguntando sobre algo específico já contratado/em andamento.",
        parameters: {
          type: "object",
          properties: {
            reason: { type: "string", description: "Resumo curto do motivo/contexto para o atendente humano." },
          },
          required: ["reason"],
        },
      },
    },
    {
      type: "function",
      function: {
        name: "salvar_fato",
        description:
          "Registra na memória permanente um fato que a pessoa acabou de contar. Chame SEMPRE que descobrir algo relevante (o que ela quer, o que faz/vende, orçamento, objeção principal). Isso garante que você não esqueça nem pergunte de novo, mesmo se ela voltar dias depois.",
        parameters: {
          type: "object",
          properties: {
            caminho: {
              type: "string",
              description:
                "O que a pessoa quer, nas categorias definidas no perfil do negócio. Uma vez definido, não muda a não ser que ela diga claramente o contrário.",
            },
            contexto: { type: "string", description: "O que ela faz/vende/qual a situação dela." },
            objecao: { type: "string", description: "Principal objeção/preocupação levantada (preço, desconfiança, tempo...)." },
            observacao: { type: "string", description: "Qualquer outro fato útil pra retomar o atendimento depois." },
          },
        },
      },
    },
  ];

  if (temOferta()) {
    tools.unshift({
      type: "function",
      function: {
        name: "enviar_link_oferta",
        description: `Envia o bloco fixo com preço e link de compra de "${config.oferta.nome || "a oferta principal"}". Chame quando a pessoa já entendeu o que é e está pronta pro link.`,
        parameters: { type: "object", properties: {} },
      },
    });
  }
  return tools;
}

function agendarCallTool() {
  const properties = {
    motivo: {
      type: "string",
      description: `Necessidade da pessoa, em 2-5 palavras (use as categorias do perfil do negócio quando existirem).`,
    },
    resumo: { type: "string", description: `Resumo curto (1 frase) da necessidade/situação da pessoa, para ${operadorAtual()} já chegar sabendo do que se trata.` },
    horario_preferido: {
      type: "string",
      description:
        "Dia e horário que a PESSOA disse preferir, nas palavras dela (ex.: 'amanhã de manhã', 'quinta depois das 18h'). Pergunte isso antes de chamar a ferramenta. Se ela realmente não quis dizer, mande 'não informado'.",
    },
  };
  const required = ["motivo", "resumo", "horario_preferido"];
  if (gcal.isConfigured()) {
    properties.inicio_iso = { type: "string", description: "Horário de início escolhido pela pessoa, EXATAMENTE como veio de checar_horarios (ISO 8601)." };
    properties.fim_iso = { type: "string", description: "Horário de fim correspondente, EXATAMENTE como veio de checar_horarios (ISO 8601)." };
  }
  return {
    type: "function",
    function: {
      name: "agendar_call",
      description: `Agenda/encaminha uma conversa com ${operadorAtual()} quando o caminho da pessoa é atendimento/serviço/consultoria (e não a compra direta pela página). Se a agenda estiver disponível, chame checar_horarios ANTES desta, e passe o horário escolhido aqui.`,
      parameters: { type: "object", properties, required },
    },
  };
}

function buildTools() {
  const tools = [...baseTools(), agendarCallTool()];
  if (gcal.isConfigured()) {
    tools.push({
      type: "function",
      function: {
        name: "checar_horarios",
        description: `Consulta a agenda real de ${operadorAtual()} e retorna horários livres pra oferecer numa call. Chame ANTES de propor qualquer horário.`,
        parameters: { type: "object", properties: {} },
      },
    });
  }
  return tools;
}

function checkoutMessage() {
  const nome = config.oferta.nome || "Reta Final IBGE Recenseador (300 Questões Comentadas)";
  const preco = config.oferta.price ? `\n💰 Valor: ${config.oferta.price}` : "";
  return `Aqui está o link pra garantir o *${nome}* agora 🚀${preco}
🔗 ${config.oferta.link}

Conseguiu abrir certinho aí? Qualquer dúvida sobre o material ou pagamento, só me chamar aqui!`;
}

function followUpMessage1() {
  return `Opa! Conseguiu abrir o link da Eduzz certinho? 😊

Se ficou alguma dúvida sobre pagamento no Pix/cartão ou como chegam os PDFs das 300 questões comentadas, pode me chamar aqui!`;
}

function followUpMessage2() {
  return `Passando rapidinho só pra deixar uma amostra grátis de 11 páginas das questões comentadas pra você ver a qualidade antes de decidir:
https://retafinalibge.vercel.app/assets/amostra-ibge-v2.pdf

Se curtir e quiser liberar o material completo com as 300 questões comentadas (R$ 19,90 e 7 dias de garantia):
🔗 ${config.oferta.link} 🙏`;
}

function callMessage(booked, horarioPreferido) {
  const intro = `Fechou! Já passei seu contato pra ${operadorAtual()}.`;
  if (booked) {
    const linkLinha = booked.meetLink ? `\n🔗 Link da call: ${booked.meetLink}` : "";
    return `${intro}\n\n📅 Marcado: ${formatSlot(booked.startISO)} — já tá na agenda.${linkLinha}`;
  }
  if (config.callLink) {
    return `${intro}\n\n📅 Escolhe o horário que fica melhor pra você aqui: ${config.callLink}`;
  }
  if (horarioPreferido && horarioPreferido !== "não informado") {
    return `${intro}\n\n📅 Anotei sua preferência: *${horarioPreferido}*. Você recebe a confirmação por aqui.`;
  }
  return `${intro}\n\nVocê recebe o contato por aqui em breve. Se tiver um dia/horário melhor pra você, me fala que eu já anoto.`;
}

function formatGap(ms) {
  if (!ms) return null;
  const min = Math.round(ms / 60000);
  if (min < 15) return null; // conversa contínua, não precisa avisar nada
  if (min < 60) return `${min} minutos`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} hora${h > 1 ? "s" : ""}`;
  const d = Math.round(h / 24);
  return `${d} dia${d > 1 ? "s" : ""}`;
}

function buildMessages(contact, gapMs) {
  const history = contact.history.map((m) => ({ role: m.role, content: m.content }));
  let notes = "";

  // MEMÓRIA DE LONGO PRAZO — o que já saiu do histórico recente
  if (contact.resumo) {
    notes += `\n\n### Memória desta conversa (resumo do que já aconteceu antes)\n${contact.resumo}`;
  }

  // FATOS CONFIRMADOS — verdade de referência, evita o agente inventar ou reinterpretar
  const perfil = contact.perfil || {};
  if (Object.keys(perfil).length) {
    const linhas = Object.entries(perfil).map(([k, v]) => `- ${k}: ${v}`).join("\n");
    notes +=
      `\n\n### Fatos JÁ CONFIRMADOS por esta pessoa (verdade absoluta — nunca contradiga, nunca pergunte de novo)\n${linhas}`;
  }

  // TEMPO — lead que volta depois de horas/dias não pode ser tratado como continuação imediata
  const gap = formatGap(gapMs);
  if (gap) {
    notes +=
      `\n\n### Tempo\nA última mensagem desta pessoa foi há ${gap}. Reconheça isso com naturalidade ` +
      `(ex.: "opa, voltou!" / retomando de onde parou), sem fingir que a conversa nunca parou e sem ` +
      `recomeçar do zero — você LEMBRA de tudo que está acima.`;
  }

  if (contact.clienteAgencia) {
    notes +=
      `\n\n### Status — JÁ É CLIENTE\nEsse contato já é cliente ativo (marcado manualmente pela equipe, não é ` +
      `lead novo).${contact.clienteAgenciaObs ? ` Detalhe: ${contact.clienteAgenciaObs}.` : ""} ` +
      `NUNCA rode qualificação de lead novo com ele. Qualquer pergunta sobre status de algo específico já ` +
      `contratado — chame transfer_human, você não tem acesso ao que está em execução.`;
  }
  if (contact.paid) {
    notes += "\n\n### Status\nJÁ COMPROU. Não ofereça mais o link de compra — tire dúvidas e dê suporte.";
  }
  if (contact.callRequested) {
    notes +=
      "\n\n### Status\nVocê JÁ chamou agendar_call nesta conversa — a equipe já foi avisada. Não chame " +
      "agendar_call de novo nem repita que vai conectar. Se a pessoa mandar mais alguma coisa, responda " +
      "normalmente, com naturalidade — nunca fique em silêncio.";
  }
  if (contact.humanTakeoverAt) {
    notes +=
      `\n\n### Atenção — ${operadorAtual()} já respondeu nesta conversa pessoalmente\nAlgumas das mensagens marcadas ` +
      "como suas no histórico foram escritas à mão pelo humano. Trate tudo isso como coisa que VOCÊ já disse: " +
      "nunca repita, nunca contradiga e nunca comente que outra pessoa respondeu. Se já foi combinado algo " +
      "(horário, valor, condição), isso está valendo — siga a partir dali.";
  }

  const agendaNote = gcal.isConfigured() ? SYSTEM_PROMPT_COM_AGENDA : SYSTEM_PROMPT_SEM_AGENDA;
  return [{ role: "system", content: montarSystemPrompt() + agendaNote + notes }, ...history];
}

// Condensa as mensagens mais antigas em um parágrafo de memória, preservando o que importa pra
// vender/atender (o que a pessoa quer, o que já foi respondido, objeções, combinados).
async function atualizarResumo(chatId, contact) {
  const overflow = store.overflowToSummarize(chatId);
  if (!overflow.length) return;
  try {
    const transcricao = overflow.map((m) => `${m.role === "user" ? "Lead" : "Você"}: ${m.content}`).join("\n");
    const msg = await chatCompletion([
      {
        role: "system",
        content:
          "Você condensa conversas de atendimento em memória de CRM. Escreva um parágrafo curto (máx 120 " +
          "palavras), em português, terceira pessoa, registrando SÓ fatos úteis pra retomar o atendimento: o " +
          "que a pessoa quer, o que ela já contou do negócio/situação, objeções levantadas, o que já foi " +
          "oferecido/respondido e o que ficou combinado. Não invente nada que não esteja na transcrição.",
      },
      {
        role: "user",
        content: `${contact.resumo ? `Memória anterior:\n${contact.resumo}\n\n` : ""}Trecho novo da conversa:\n${transcricao}`,
      },
    ]);
    const resumo = msg.content?.trim();
    if (resumo) store.setResumo(chatId, resumo);
  } catch (err) {
    // falha aqui não pode derrubar o atendimento — o history longo continua servindo de contexto
    console.error("Falha ao atualizar resumo de memória:", err.message);
  }
}

function safeJsonParse(str, fallback = {}) {
  try {
    return JSON.parse(str || "{}");
  } catch (err) {
    console.error("Tool call com JSON inválido:", str, err.message);
    return fallback;
  }
}

function sameNumber(a, b) {
  const da = (a || "").replace(/\D/g, "");
  const db = (b || "").replace(/\D/g, "");
  if (!da || !db) return false;
  return da.slice(-8) === db.slice(-8);
}

async function notifyAdmin(contact, text, targetNumber = config.adminNumber) {
  if (!targetNumber) return;
  // Nunca manda nota interna dentro da conversa do próprio lead — se o número de aviso for o mesmo
  // do contato (acontece quando o admin testa o bot pelo próprio WhatsApp), a notificação vazaria
  // pro lead e o bot ficaria conversando consigo mesmo.
  if (sameNumber(targetNumber, contact.chatId)) {
    console.log("[notifyAdmin] alvo é o próprio contato, aviso suprimido:", contact.chatId, "|", text);
    return;
  }
  const label = contact.name ? `${contact.name} (${contact.chatId})` : contact.chatId;
  try {
    await uazapi.sendText(targetNumber, `🔔 ${label}\n${text}`);
  } catch (err) {
    console.error("Falha ao notificar admin:", err.message);
  }
}

async function processMessage(chatId, number, text, { senderName } = {}) {
  store.setName(chatId, senderName);
  const contact = store.getContact(chatId);

  if (contact.paused) {
    // Atendimento manual não expira: se um humano já falou com essa pessoa, o agente não
    // volta sozinho. Só o "Devolver ao agente" religa.
    if (contact.atendimentoManual) return;
    if (!store.pausaAbandonada(chatId, PAUSA_ABANDONADA_MS)) return;
    // Passou da janela e ninguém (humano) seguiu com esse lead — reativa o bot em vez de
    // deixar a pessoa em silêncio pra sempre, e avisa quem devia ter retomado.
    console.log(`[pausa-expirada] ${chatId} esperou mais de ${PAUSA_ABANDONADA_MS / 3600000}h sem retomada humana, reativando o bot.`);
    store.setPaused(chatId, false);
    await notifyAdmin(
      contact,
      `⚠️ Este lead pediu humano e ficou sem retomada por mais de ${PAUSA_ABANDONADA_MS / 3600000}h — reativei o bot automaticamente pra ele não ficar no vácuo.`,
      config.callAdminNumber
    );
  }

  // O humano assumiu essa conversa na mão há pouco — o bot fica quieto pra não atropelar,
  // mas continua registrando tudo (o histórico segue atualizado pra quando ele reassumir).
  if (handoff.botDeveFicarQuieto(chatId)) {
    store.appendHistory(chatId, "user", text);
    console.log(`[handoff] ${chatId}: mensagem registrada, bot em silêncio (humano assumiu).`);
    return;
  }

  const repeats = store.registerUserMessage(chatId, text);
  if (repeats >= 2) {
    console.log(`[anti-loop] ${chatId} repetiu a mesma mensagem, ignorando.`);
    return;
  }

  const gapMs = store.markInbound(chatId);
  store.appendHistory(chatId, "user", text);
  store.clearFollowUp(chatId);

  try {
    await handleTurn(chatId, number, contact, gapMs);
    // condensa o histórico antigo em memória depois de responder (não atrasa a resposta do lead)
    await atualizarResumo(chatId, contact);
  } catch (err) {
    console.error(`Erro processando turno de ${chatId}:`, err);
    // nunca deixa o lead "no vácuo" — mesmo se algo quebrar, ele recebe uma resposta
    const fallback = "Opa, tive um probleminha técnico aqui agora. Já te chamo de volta, um segundo 🙏";
    try {
      await uazapi.sendText(number, fallback);
      store.appendHistory(chatId, "assistant", fallback);
    } catch (sendErr) {
      console.error(`Falha ao enviar fallback de erro pra ${chatId}:`, sendErr.message);
    }
    await notifyAdmin(contact, `⚠️ Erro no agente ao responder — verificar manualmente.\n${err.message}`);
  }
}

function sanitizarResposta(raw) {
  let texto = String(raw || "").trim();
  let pediuCheckout = false;

  // 1) Se o modelo vazou um objeto JSON ({ "role": "assistant", "content": "...", "function_call": ... })
  if (texto.startsWith("{") && texto.endsWith("}")) {
    try {
      const obj = JSON.parse(texto);
      if (typeof obj.content === "string") texto = obj.content.trim();
      const fnName = obj.function_call?.name || obj.tool_calls?.[0]?.function?.name || "";
      if (fnName === "enviar_link_oferta") pediuCheckout = true;
    } catch {
      // tenta extrair "content": "..." via regex se o JSON estiver quebrado
      const m = texto.match(/"content"\s*:\s*"((?:[^"\\]|\\.)*)"/);
      if (m) {
        if (texto.includes("enviar_link_oferta")) pediuCheckout = true;
        texto = m[1].replace(/\\n/g, "\n").replace(/\\"/g, '"').trim();
      }
    }
  }

  // 2) Se o modelo escreveu o nome técnico da ferramenta no meio do texto
  if (/\benviar_link_oferta\b/i.test(texto)) {
    pediuCheckout = true;
    texto = texto.replace(/[`*_]*\benviar_link_oferta\b\s*(\(\s*\))?[`*_]*/gi, "").trim();
  }
  texto = texto
    .replace(/[`*_]*\b(salvar_fato|transfer_human|agendar_call|checar_horarios)\b\s*(\([^)]*\))?[`*_]*/gi, "")
    .trim();

  // 3) Converte markdown **negrito** para negrito nativo do WhatsApp (*negrito*)
  texto = texto.replace(/\*\*(.+?)\*\*/g, "*$1*");

  // 4) Limpa linhas vazias sobrando
  texto = texto.replace(/\n{3,}/g, "\n\n").trim();

  return { texto, pediuCheckout };
}

async function handleTurn(chatId, number, contact, gapMs) {
  const baseMessages = buildMessages(contact, gapMs);
  let message = await chatCompletion(baseMessages, buildTools());

  // salvar_fato é memória, não ação visível pro lead: grava e refaz o turno pra ele responder
  // de verdade, senão o lead ficaria sem resposta nesse turno.
  const fatoCall = message.tool_calls?.find((c) => c.function.name === "salvar_fato");
  if (fatoCall) {
    const fatos = safeJsonParse(fatoCall.function.arguments);
    store.setPerfil(chatId, fatos);
    console.log("[memoria] fatos salvos de", chatId, JSON.stringify(fatos));
    const followUpMessages = [
      ...baseMessages,
      { role: "assistant", content: message.content || null, tool_calls: message.tool_calls },
      { role: "tool", tool_call_id: fatoCall.id, content: JSON.stringify({ ok: true, salvo: fatos }) },
    ];
    message = await chatCompletion(followUpMessages, buildTools());
  }

  const horariosCall = message.tool_calls?.find((c) => c.function.name === "checar_horarios");
  if (horariosCall) {
    let slots = [];
    try {
      slots = await gcal.suggestSlots({ count: 3 });
    } catch (err) {
      console.error("Falha ao consultar Google Calendar:", err.message);
    }
    const toolResultContent = slots.length
      ? JSON.stringify(slots.map((s) => ({ inicio_iso: s.start, fim_iso: s.end, label: formatSlot(s.start) })))
      : JSON.stringify({ erro: `Não consegui consultar a agenda agora. Ofereça pra conectar com ${operadorAtual()} pra combinar o horário direto.` });

    const followUpMessages = [
      ...baseMessages,
      { role: "assistant", content: message.content || null, tool_calls: message.tool_calls },
      { role: "tool", tool_call_id: horariosCall.id, content: toolResultContent },
    ];
    message = await chatCompletion(followUpMessages, buildTools());
  }

  const transferCall = message.tool_calls?.find((c) => c.function.name === "transfer_human");
  const checkoutCall = message.tool_calls?.find((c) => c.function.name === "enviar_link_oferta");
  const callCall = message.tool_calls?.find((c) => c.function.name === "agendar_call");

  if (transferCall) {
    const { reason } = safeJsonParse(transferCall.function.arguments);
    store.setPaused(chatId, true);
    const wrapUp = message.content?.trim() || `Perfeito! Vou te colocar em contato com ${operadorAtual()} agora.`;
    await uazapi.sendText(number, wrapUp);
    store.appendHistory(chatId, "assistant", wrapUp);
    await notifyAdmin(contact, `Pedido de atendimento humano.\nMotivo: ${reason || "não especificado"}`);
    return;
  }

  if (callCall) {
    const { motivo, resumo, inicio_iso, fim_iso, horario_preferido } = safeJsonParse(callCall.function.arguments);
    store.setPerfil(chatId, { caminho: motivo, horario_preferido, resumo_negocio: resumo });
    if (message.content?.trim()) {
      await uazapi.sendText(number, message.content.trim());
      store.appendHistory(chatId, "assistant", message.content.trim());
    }

    let booked = null;
    const motivoLabel = motivo || "motivo não especificado pelo bot";
    if (inicio_iso && fim_iso && gcal.isConfigured()) {
      try {
        const evento = await gcal.createEvent({
          summary: `Call ${config.negocio.nome} — ${contact.name || number} (${motivoLabel})`,
          description: resumo || "",
          startISO: inicio_iso,
          endISO: fim_iso,
        });
        booked = { startISO: inicio_iso, meetLink: evento.meetLink };
      } catch (err) {
        console.error("Falha ao criar evento no Google Calendar:", err.response?.data || err.message);
      }
    }

    const text = callMessage(booked, horario_preferido);
    await uazapi.sendText(number, text);
    store.appendHistory(chatId, "assistant", text);

    // NÃO pausa o bot aqui — diferente de transfer_human, isso é só uma notificação pra equipe,
    // a conversa continua normal se a pessoa mandar mais alguma coisa (senão o bot fica mudo pra
    // sempre com esse contato, parece que travou).
    if (!contact.callRequested) {
      store.setCallRequested(chatId);

      if (gcontacts.isConfigured()) {
        gcontacts
          .salvarContato({ nome: contact.name || number, numero: number, observacao: `${motivoLabel} — ${resumo || "sem resumo"} (via agente IA)` })
          .catch((err) => console.warn("[google-contacts] falha ao salvar contato:", err.response?.data?.error?.message || err.message));
      }

      const horarioLinha =
        horario_preferido && horario_preferido !== "não informado"
          ? `\n🕐 Horário que ele pediu: ${horario_preferido}`
          : "\n🕐 Horário: não informou preferência";
      await notifyAdmin(
        contact,
        `Lead quer CALL — ${motivoLabel}${horarioLinha}\nSituação: ${resumo || "não especificado"}${booked ? `\nJá marcado na agenda: ${formatSlot(booked.startISO)}${booked.meetLink ? `\nLink: ${booked.meetLink}` : ""}` : ""}\n\nWhatsApp: wa.me/${number}`,
        config.callAdminNumber
      );
    }
    return;
  }

  if (checkoutCall && temOferta()) {
    const { texto: introLimpo } = sanitizarResposta(message.content);
    if (introLimpo) {
      await uazapi.sendText(number, introLimpo);
      store.appendHistory(chatId, "assistant", introLimpo);
    }
    const link = checkoutMessage();
    await uazapi.sendText(number, link);
    store.appendHistory(chatId, "assistant", link);
    store.markCheckoutSent(chatId);
    return;
  }

  const { texto: replyLimpo, pediuCheckout } = sanitizarResposta(message.content);
  const reply = replyLimpo || "Desculpa, posso repetir? Não entendi direito — me conta de novo o que você precisa 🙂";
  await uazapi.sendText(number, reply);
  store.appendHistory(chatId, "assistant", reply);

  // Se o modelo tentou chamar enviar_link_oferta escrevendo no texto/JSON, envia o bloco do link real agora
  if (pediuCheckout && temOferta() && !reply.includes(config.oferta.link)) {
    const link = checkoutMessage();
    await uazapi.sendText(number, link);
    store.appendHistory(chatId, "assistant", link);
    store.markCheckoutSent(chatId);
  } else if (temOferta() && reply.includes(config.oferta.link)) {
    store.markCheckoutSent(chatId);
  }
}

module.exports = {
  processMessage,
  checkoutMessage,
  followUpMessage1,
  followUpMessage2,
  callMessage,
};
