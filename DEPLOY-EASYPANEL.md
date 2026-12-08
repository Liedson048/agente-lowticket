# Deploy no Easypanel — Reta Final IBGE (Evolution API v2 + Groq)

## Passo 1 — Criar o projeto no Easypanel
1. No Easypanel, clique em **+ Project** e dê o nome `retafinal-ibge`.

## Passo 2 — Subir a Evolution API v2 (1 clique no Easypanel)
1. Dentro do projeto `retafinal-ibge`, clique em **+ Service > Templates**.
2. Pesquise por **Evolution API** e clique em **Create**.
   - O Easypanel já sobe a **Evolution API v2 + Postgres + Redis** automaticamente.
3. Aguarde o serviço ficar verde e anote:
   - **URL pública da Evolution** (ex.: `https://evo.seudominio.com` ou o domínio gerado pelo Easypanel).
   - **API Key global** (`AUTHENTICATION_API_KEY` nas variáveis de ambiente do serviço Evolution).
4. Abra o Manager da Evolution (`https://SUA-EVOLUTION/manager`), faça login com a API Key:
   - Crie uma instância chamada **`atendimento`**.
   - Escaneie o **QR Code** com o WhatsApp que vai atender os leads.

## Passo 3 — Subir o Agente IA no Easypanel
1. Suba esta pasta (`agente-ia-evolution-groq`) para um repositório **privado** no GitHub (o `.gitignore` já bloqueia `.env` e `data/`).
2. No mesmo projeto `retafinal-ibge` do Easypanel, clique em **+ Service > App**:
   - **Nome:** `agente-ia`
   - **Source:** conecte o repositório GitHub (Build: **Dockerfile**).
   - **Domains:** adicione seu domínio (ex.: `atendimento.seudominio.com` ou o domínio do Easypanel) apontando para a porta **`3333`** com **HTTPS** ativado.
   - **Mounts / Storage:** adicione um volume persistente:
     - Type: `Volume`
     - Name: `agente-data`
     - Mount Path: **`/app/data`**
     *(Isso garante que conversas, configurações do painel, treinamento editado e logs nunca se percam ao atualizar o container.)*
3. Em **Environment**, cole estas variáveis (trocando pelos seus dados reais):

```dotenv
PORT=3333
NEGOCIO_NOME=Reta Final IBGE
OPERADOR_NOME=Liedson

EVOLUTION_BASE_URL=https://SUA-EVOLUTION-AQUI
EVOLUTION_API_KEY=SUA-API-KEY-DA-EVOLUTION
EVOLUTION_INSTANCE=atendimento

GROQ_API_KEY=gsk_SUA_CHAVE_AQUI
GROQ_BASE_URL=https://api.groq.com/openai/v1
GROQ_CHAT_MODEL=llama-3.3-70b-versatile
GROQ_VISION_MODEL=meta-llama/llama-4-scout-17b-16e-instruct
GROQ_TRANSCRIBE_MODEL=whisper-large-v3-turbo

WEBHOOK_SECRET=escolha-um-segredo-longo-aleatorio
PAINEL_SENHA=escolha-uma-senha-forte
PAINEL_SESSION_SECRET=escolha-outro-texto-longo-aleatorio

MARCA_NOME=Reta Final IBGE
MARCA_PRODUTO=Atendimento IA
MARCA_SIGLA=IBG
MARCA_ACENTO=#16A34A

OFERTA_NOME=Reta Final IBGE Recenseador (5 Simulados · 300 Questões Comentadas)
OFERTA_PRECO=R$ 19,90 (pagamento único)
OFERTA_LINK=https://chk.eduzz.com/D0R8YN829Y

ADMIN_NUMBER=55SEUDDDSEUNUMERO
IGNORE_NUMBERS=55SEUDDDSEUNUMERO
```

4. Clique em **Deploy** e aguarde o serviço ficar verde.

## Passo 4 — Conectar o Webhook da Evolution API v2 no Agente
1. Volte no **Manager da Evolution API** → abra a instância **`atendimento`** → **Events / Webhook**.
2. Ative o Webhook:
   - **Enabled:** `ON`
   - **URL:** `https://DOMINIO-DO-AGENTE/webhook/SEU-WEBHOOK-SECRET`
   - **Webhook by Events:** `OFF`
   - **Webhook Base64:** `ON` *(recomendado — envia áudios e imagens direto para o agente sem precisar baixar separado)*
   - **Events:** marque **`MESSAGES_UPSERT`**
3. Salve.

## Passo 5 — Testar
1. Acesse `https://DOMINIO-DO-AGENTE/` e entre com sua `PAINEL_SENHA`.
2. Vá em **Canais** e confirme que **WhatsApp**, **Inteligência** e **Base de conhecimento** estão com a luz verde.
3. Mande um *"oi, quero saber sobre os simulados do IBGE"* de outro número de WhatsApp e veja o agente responder!
