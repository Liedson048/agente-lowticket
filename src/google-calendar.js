// Licenciado para: araujoliedson048@gmail.com
// Integração com Google Calendar via OAuth (refresh token da conta Google da instância) — age
// como ele mesmo, não como conta de serviço. Isso importa porque conta de serviço em Gmail
// pessoal (sem Workspace/delegação de domínio) não consegue gerar Google Meet nem editar agenda
// pessoal direito. Só funciona se as 3 variáveis OAuth estiverem configuradas; senão,
// isConfigured() retorna false e o agente cai no fallback (agendar_call sem checar horário real,
// só notifica o admin).
const axios = require("axios");
const { OAuth2Client } = require("google-auth-library");
const config = require("./config");

let oauthClient = null;

function isConfigured() {
  return Boolean(
    config.googleCalendar.oauthClientId &&
      config.googleCalendar.oauthClientSecret &&
      config.googleCalendar.oauthRefreshToken
  );
}

function getClient() {
  if (oauthClient) return oauthClient;
  oauthClient = new OAuth2Client(config.googleCalendar.oauthClientId, config.googleCalendar.oauthClientSecret);
  oauthClient.setCredentials({ refresh_token: config.googleCalendar.oauthRefreshToken });
  return oauthClient;
}

async function authHeader() {
  const { token } = await getClient().getAccessToken();
  return { Authorization: `Bearer ${token}` };
}

async function freeBusy(timeMinISO, timeMaxISO) {
  const headers = await authHeader();
  const { data } = await axios.post(
    "https://www.googleapis.com/calendar/v3/freeBusy",
    { timeMin: timeMinISO, timeMax: timeMaxISO, items: [{ id: config.googleCalendar.calendarId }] },
    { headers }
  );
  return data.calendars?.[config.googleCalendar.calendarId]?.busy || [];
}

// Gera até `count` horários livres de `durationMin` minutos, em dias úteis, dentro do expediente
// (workStartHour–workEndHour, horário local do CALENDAR_TIMEZONE), pulando o que já estiver
// ocupado segundo o freeBusy real da agenda.
async function suggestSlots({ count = 3, days = 6, durationMin = 30, workStartHour = 9, workEndHour = 18 } = {}) {
  const now = new Date();
  const timeMin = now.toISOString();
  const timeMax = new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
  const busy = await freeBusy(timeMin, timeMax);

  const slots = [];
  for (let d = 0; d < days && slots.length < count; d++) {
    const day = new Date(now);
    day.setDate(day.getDate() + d);
    const dow = day.getDay();
    if (dow === 0 || dow === 6) continue; // pula sábado/domingo

    for (let h = workStartHour; h < workEndHour && slots.length < count; h++) {
      for (let m = 0; m < 60 && slots.length < count; m += durationMin) {
        const start = new Date(day);
        start.setHours(h, m, 0, 0);
        if (start < now) continue;
        const end = new Date(start.getTime() + durationMin * 60 * 1000);

        const overlaps = busy.some((b) => new Date(b.start) < end && new Date(b.end) > start);
        if (!overlaps) slots.push({ start: start.toISOString(), end: end.toISOString() });
      }
    }
  }
  return slots;
}

// Pede pro Google gerar um Google Meet junto com o evento (conferenceDataVersion=1 é obrigatório
// pra API aceitar o campo conferenceData). Com OAuth de usuário real isso deve funcionar mesmo em
// Gmail pessoal — mas se por algum motivo falhar, refaz sem conferenceData pra garantir que o
// evento pelo menos seja criado (agenda real continua funcionando, só sem link automático).
async function createEvent({ summary, description, startISO, endISO, attendeeEmail }) {
  const headers = await authHeader();
  const baseEvent = {
    summary,
    description,
    start: { dateTime: startISO, timeZone: config.googleCalendar.timezone },
    end: { dateTime: endISO, timeZone: config.googleCalendar.timezone },
    // Alerta 1h antes (popup + e-mail), além do padrão de 10min do Google — pedido explícito do
    // operador não perder call agendada pelo agente.
    reminders: {
      useDefault: false,
      overrides: [
        { method: "popup", minutes: 60 },
        { method: "popup", minutes: 10 },
        { method: "email", minutes: 60 },
      ],
    },
  };
  if (attendeeEmail) baseEvent.attendees = [{ email: attendeeEmail }];

  const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(config.googleCalendar.calendarId)}/events`;

  try {
    const comMeet = {
      ...baseEvent,
      conferenceData: {
        createRequest: { requestId: `agent-${Date.now()}`, conferenceSolutionKey: { type: "hangoutsMeet" } },
      },
    };
    const { data } = await axios.post(url, comMeet, { headers, params: { conferenceDataVersion: 1 } });
    const meetLink = data.conferenceData?.entryPoints?.find((e) => e.entryPointType === "video")?.uri || null;
    return { ...data, meetLink };
  } catch (err) {
    console.warn("[google-calendar] falha ao criar Meet automático, criando evento sem link:", err.response?.data?.error?.message || err.message);
    const { data } = await axios.post(url, baseEvent, { headers });
    return { ...data, meetLink: null };
  }
}

async function deleteEvent(eventId) {
  const headers = await authHeader();
  await axios.delete(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(config.googleCalendar.calendarId)}/events/${eventId}`,
    { headers }
  );
}

module.exports = { isConfigured, freeBusy, suggestSlots, createEvent, deleteEvent, authHeader };
