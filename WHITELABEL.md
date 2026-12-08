<!-- Licenciado para: araujoliedson048@gmail.com -->
# Instalação — seu agente de IA no WhatsApp

Agente de atendimento e vendas que responde os leads do seu WhatsApp 24/7:
qualifica, responde dúvidas com os fatos do SEU negócio, manda link de compra,
agenda call na sua agenda real do Google e transfere pra você quando precisa.

Não é um chatbot de menu. O motor traz o que só se aprende operando de verdade:

- **Memória de longo prazo por contato** — quem volta depois de dias é
  reconhecido, com resumo automático do que já foi conversado e fatos
  confirmados que o bot nunca pergunta de novo.
- **Mensagens picadas viram um turno só** — quem digita "oi" / "queria saber
  do curso" / "quanto é?" em 3 mensagens recebe UMA resposta, não três.
- **Áudio, imagem e PDF entendidos** — transcrição e leitura automáticas.
- **Detecção de humano na conversa** — se você responder o lead pelo celular,
  o bot sai de cena por 12h e não atropela; depois reassume com contexto.
- **Anti-abandono** — lead transferido pra humano que ninguém atendeu em 24h
  volta pro bot em vez de ficar no vácuo (e você é avisado).
- **Follow-up de checkout** — quem recebeu o link e não comprou recebe até 2
  lembretes espaçados, que param sozinhos se a pessoa responder.
- **"Digitando..." realista** — presença e tempo de digitação proporcionais ao
  tamanho da resposta.

Tempo de instalação: ~30 minutos.

---

## O que você vai precisar

| Item | Onde consegue | Custo |
|---|---|---|
| Servidor com Node.js 18+ | qualquer VPS | a partir de ~R$20/mês |
| Instância UAZAPI (WhatsApp) | [uazapi.com](https://uazapi.com) | conforme o plano |
| Chave da OpenAI | [platform.openai.com](https://platform.openai.com/api-keys) | pago por uso |
| Google Calendar *(opcional)* | veja "Agenda real" abaixo | grátis |
| Webhook da Cakto *(opcional)* | painel da Cakto | grátis |

> A chave da OpenAI é **sua** e o consumo cai na sua conta. Cada resposta
> custa centavos; o custo real fica registrado em `chat-costs.log`.

## Passo 1 — Descreva o seu negócio

```bash
cp negocio.exemplo.md negocio.md
```

Abra o `negocio.md` e escreva: os caminhos de atendimento, os fatos que o bot
pode afirmar (preço, garantia, pagamento), objeções comuns e o seu tom de voz.
**Esse arquivo é o cérebro comercial do agente** — o template explica seção
por seção. Sem ele o agente sobe, mas avisa que vai chamar um responsável e não fala de produto nem de preço.

## Passo 2 — Configuração

Crie um arquivo `.env` na raiz:

```dotenv
# --- IDENTIDADE ---
NEGOCIO_NOME="Minha Empresa"
OPERADOR_NOME="Carlos"            # quem o bot representa e quem assume quando transfere

# --- WHATSAPP (UAZAPI) ---
UAZAPI_BASE_URL="https://sua-instancia.uazapi.com"
UAZAPI_INSTANCE_TOKEN="..."

# --- IA (OpenAI) ---
OPENAI_API_KEY="sk-..."

# --- SERVIDOR ---
PORT="3333"
WEBHOOK_SECRET="um-segredo-longo-aleatorio"   # vira parte da URL do webhook

# --- PAINEL (obrigatório) ---
PAINEL_SENHA="escolha-uma-senha"              # sem ela o agente não sobe
PAINEL_SESSION_SECRET="outro-texto-longo"     # assina o login do painel

# --- AVISOS INTERNOS (opcional) ---
ADMIN_NUMBER="5511999999999"       # recebe avisos de venda/erro/pedido de humano
CALL_ADMIN_NUMBER=""               # avisos de call vão pra outro número (vazio = ADMIN)
IGNORE_NUMBERS="5511888888888"     # números da equipe que o bot NUNCA atende (separar por vírgula)

# --- OFERTA PRINCIPAL (opcional — ativa link de compra + follow-up) ---
OFERTA_NOME="Curso X"
OFERTA_PRECO="R$ 497"
OFERTA_LINK="https://pay.exemplo.com/abc"

# --- PAGAMENTO CAKTO (opcional) ---
CAKTO_WEBHOOK_SECRET=""

# --- AGENDA REAL GOOGLE (opcional) ---
GOOGLE_CALENDAR_OAUTH_CLIENT_ID=""
GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET=""
GOOGLE_CALENDAR_OAUTH_REFRESH_TOKEN=""
CALENDAR_TIMEZONE="America/Sao_Paulo"

# --- AJUSTES FINOS (opcional) ---
OPENAI_CHAT_MODEL="gpt-4o-mini"
HUMAN_TAKEOVER_HORAS="12"          # silêncio do bot depois que um humano responde
PAUSA_ABANDONADA_HORAS="24"        # prazo pra devolver ao bot um lead esquecido
```

**Nunca** versione o `.env` — o `.gitignore` já bloqueia.

## Passo 3 — Subir

```bash
npm install
npm start
```

No painel da UAZAPI, configure o webhook de mensagens para:
`https://SEU-DOMINIO/webhook/SEU-WEBHOOK-SECRET`

Mande um "oi" de outro número e veja o agente responder.

## O painel

O agente vem com um painel no mesmo endereço e porta do servidor
(`http://localhost:3333` ou `https://SEU-DOMINIO/`). Ele pede a senha que você
colocou em `PAINEL_SENHA`. **Sem essa variável o agente não sobe**: o painel
mostra as conversas dos seus clientes e deixa responder por eles, então não
existe modo aberto.

O que tem lá:

- **Painel**: quantas conversas, quem está esperando por você.
- **Conversas**: a caixa de entrada. Dá pra ler, responder com texto ou arquivo
  e devolver a conversa ao agente quando terminar.
- **Treinamento**: o mesmo texto do `negocio.md`, editável pela tela (fica
  salvo em `negocio.local.md` e vale na mensagem seguinte, sem reiniciar).
- **Canais** e **Configuração**: WhatsApp, chave da OpenAI, agenda, marca e a
  própria senha. O que for salvo na tela vence o que está no `.env`.
- **Consumo**: o gasto real com a OpenAI.

Use o painel sempre por HTTPS quando ele estiver na internet.

## Agenda real (opcional)

Com o Google Calendar conectado, o bot consulta seus horários livres de
verdade, oferece 3 opções, cria o evento com link do Google Meet e ainda salva
o lead nos seus contatos do Google. Como conectar:

1. No [Google Cloud Console](https://console.cloud.google.com), crie um
   projeto, ative **Google Calendar API** (e **People API** pros contatos).
2. Em Credenciais, crie um **ID do cliente OAuth** do tipo **Aplicativo para
   computador** — copie o Client ID e o Client Secret pro `.env`.
3. Gere o refresh token: autorize os escopos `calendar` e `contacts` com a sua
   conta Google (qualquer fluxo OAuth local serve) e cole o refresh token no
   `.env`.

Sem essas variáveis o agendamento continua funcionando em modo manual: o bot
anota a preferência de horário e te avisa pra confirmar.

## Perguntas frequentes

**O que acontece se o bot não souber responder?**
Ele diz que não tem certeza e oferece conectar com você — por regra, ele é
proibido de inventar preço, prazo ou condição que não esteja no `negocio.md`.

**Como eu assumo uma conversa?**
É só responder o lead pelo seu WhatsApp normal. O bot detecta, registra o que
você escreveu (pra não repetir nem contradizer) e fica em silêncio por 12h
naquela conversa.

**Como eu atualizo o que o bot sabe?**
Edite o `negocio.md` e reinicie o serviço. Sem build, sem deploy.

**Onde ficam os dados das conversas?**
Em `data/state.json`, no seu servidor. Nada sai da sua máquina além das
chamadas à OpenAI e à UAZAPI.

**Quanto custa por conversa?**
Com gpt-4o-mini, centavos por atendimento. O arquivo `chat-costs.log` registra
o custo real de cada chamada.
