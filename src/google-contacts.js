// Licenciado para: araujoliedson048@gmail.com
// Salva o lead que agendou call como contato no Google Contacts do operador (People API), usando
// o mesmo OAuth do google-calendar.js — mesma conta, mesmo refresh token, escopo "contacts" já
// autorizado junto com "calendar". Evita duplicar: procura por telefone antes de criar.
const axios = require("axios");
const config = require("./config");
const gcal = require("./google-calendar");

function isConfigured() {
  return gcal.isConfigured(); // mesma credencial OAuth
}

// Formata pro padrão E.164 aproximado (só garante o "+" na frente; número já vem com DDI da uazapi).
function toE164(numberDigits) {
  return numberDigits.startsWith("+") ? numberDigits : `+${numberDigits}`;
}

async function buscarPorTelefone(phoneE164) {
  const headers = await gcal.authHeader();
  const { data } = await axios.get("https://people.googleapis.com/v1/people:searchContacts", {
    headers,
    params: { query: phoneE164, readMask: "names,phoneNumbers" },
  });
  return data.results?.[0]?.person || null;
}

// Cria (ou, se já existir por telefone, apenas retorna) um contato com nome + telefone + uma nota
// curta de origem, pra quem atende já ver quem é ao abrir o WhatsApp/telefone.
async function salvarContato({ nome, numero, observacao }) {
  const phoneE164 = toE164(numero);

  const existente = await buscarPorTelefone(phoneE164).catch((err) => {
    console.warn("[google-contacts] busca por telefone falhou, seguindo pra criar mesmo assim:", err.response?.data?.error?.message || err.message);
    return null;
  });
  if (existente) return { criado: false, resourceName: existente.resourceName };

  const headers = await gcal.authHeader();
  const body = {
    names: [{ givenName: nome || numero }],
    phoneNumbers: [{ value: phoneE164, type: "mobile" }],
    biographies: observacao ? [{ value: observacao, contentType: "TEXT_PLAIN" }] : undefined,
  };
  const { data } = await axios.post("https://people.googleapis.com/v1/people:createContact", body, { headers });
  return { criado: true, resourceName: data.resourceName };
}

async function apagarContato(resourceName) {
  const headers = await gcal.authHeader();
  await axios.delete(`https://people.googleapis.com/v1/${resourceName}:deleteContact`, { headers });
}

module.exports = { isConfigured, salvarContato, apagarContato };
