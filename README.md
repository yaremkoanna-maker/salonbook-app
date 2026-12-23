# BeautySlot

BeautySlot is an AI-assisted salon booking web app for salon administrators and clients. It helps manage appointments, extract booking details from a message, answer questions from indexed booking records, and create bookings through a restricted AI agent.

## Screenshot

![BeautySlot main screen](docs/screenshots/image3.png)

## Features

- Create, view, edit, and delete salon bookings with server-side validation.
- **AI-1 — Message parsing:** extracts a service, date, and time from a free-form client message. The client name is entered or confirmed by the user; AI-1 does not choose it. The suggested booking details must be checked before saving.
- **AI-2 — Retrieval-augmented generation (RAG):** embeds a question, retrieves up to three semantically similar booking records from PostgreSQL with pgvector, and answers with source references. Indexed records include the client name, service name, and appointment time; the current schema does not contain a separate detailed service catalogue.
- **AI-3 — Booking agent:** can check today's date, list bookings for a date, and create a valid booking after checking availability. It has a five-step limit and no delete tool.
- **AI-4 — Hardening:** bounded retries with exponential backoff, request/output limits (`num_predict: 500`), a rate limit of 10 AI requests per minute (HTTP 429), structured logs without request PII, and prompt-injection protections for untrusted data. The AI-1 evaluation endpoint is development-only.
- **Verification:** 51/51 automated tests passed. The five-case AI-1 live evaluation improved from 2/5 before prompt improvements to 5/5 afterward.

## Tech stack

- **Runtime and API:** Node.js 18+, Express 5.
- **Database:** PostgreSQL with pgvector; PostgreSQL access through `pg`.
- **AI runtime:** Ollama, running locally by default.
- **Chat model:** `qwen3:4b-instruct`.
- **Embedding model:** `embeddinggemma:latest` (768 dimensions).
- **Frontend:** HTML, CSS, and JavaScript.

## Architecture

```mermaid
flowchart LR
    Browser[Browser / User] --> App[Node.js + Express App]
    App --> AI1[AI-1: message parsing]
    App --> AI2[AI-2: RAG]
    App --> AI3[AI-3: booking agent]
    App --> AI4[AI-4: hardening and evaluation]
    AI1 --> Chat[Ollama chat<br/>qwen3:4b-instruct]
    AI2 --> Embed[Ollama embeddings<br/>embeddinggemma:latest]
    AI2 --> Chat
    AI3 --> Chat
    AI2 <--> DB[(PostgreSQL + pgvector)]
    App --> DB
```

## AI features

| Feature | What it does | Model | Data sent to the model |
| --- | --- | --- | --- |
| AI-1 | Extracts service, date, and time from a client message for the user to review. The user provides or confirms the client name. | Ollama chat: `qwen3:4b-instruct` | The text of the client's message. The client name is not inferred by AI-1. |
| AI-2 | Retrieves up to three similar indexed booking records, orders returned sources chronologically, and drafts an answer with source references. | Ollama embeddings: `embeddinggemma:latest`; Ollama chat: `qwen3:4b-instruct` | The question is sent to the embedding model. The question and retrieved records (client, service name, appointment time), plus the current UTC time, are sent to the chat model. |
| AI-3 | Uses a restricted set of tools to check the date, list bookings, and create an available booking. | Ollama chat: `qwen3:4b-instruct` | The user's request and the tool results needed for the requested action, including booking details returned by the tools. |
| AI-4 | Applies limits, retries, safe logging, and untrusted-data handling around AI calls; provides a development-only AI-1 evaluation endpoint. | Cross-cutting safeguards; no separate model | No additional model data beyond the inputs of AI-1, AI-2, and AI-3. |

Ollama and both models can run locally. The default endpoint is `http://localhost:11434`; configure `OLLAMA_ENDPOINT` if your local Ollama instance uses a different address. AI-2 can answer from indexed booking facts and service names, but the current application does not store detailed service descriptions.

### Limitations

- AI responses can be incorrect or incomplete. They are generated from the supplied prompt/context and should be checked; AI-2 cannot provide information that is absent from its retrieved records.
- If Ollama or a required AI dependency is unavailable, AI requests can return HTTP 503. Booking CRUD remains separate from the AI routes.
- AI routes are limited to 10 requests per minute per client IP; excess requests receive HTTP 429.
- Booking data is held in the application process's memory. PostgreSQL stores the AI vector index, not the live booking list.

## Installation and run

Requirements: Node.js 18 or newer with npm, Docker, and Ollama. The steps below use PowerShell and placeholder values only; replace each `YOUR_...` value with your own local setting. Do not commit passwords or other secrets.

1. Install Node.js, Docker, and Ollama using their official instructions. Start Docker and Ollama.
2. Download both local Ollama models:

   ```powershell
   ollama pull qwen3:4b-instruct
   ollama pull embeddinggemma:latest
   ```

3. Start a PostgreSQL container with pgvector. Replace the placeholder credentials and database name with local values:

   ```powershell
   docker run --name ragdb `
     -e "POSTGRES_USER=YOUR_DB_USER" `
     -e "POSTGRES_PASSWORD=YOUR_LOCAL_PASSWORD" `
     -e "POSTGRES_DB=YOUR_DB_NAME" `
     -p 5433:5432 `
     -d pgvector/pgvector:pg16
   ```

   For an existing container, start it with `docker start ragdb`. Create the vector extension and index table:

   ```powershell
   Get-Content .\src\schema.sql | docker exec -i ragdb psql -U YOUR_DB_USER -d YOUR_DB_NAME
   ```

4. Set the connection variables in the PowerShell session. Replace placeholder values locally; keep the password out of repository files:

   ```powershell
   $env:PGHOST = "localhost"
   $env:PGPORT = "5433"
   $env:PGUSER = "YOUR_DB_USER"
   $env:PGPASSWORD = "YOUR_LOCAL_PASSWORD"
   $env:PGDATABASE = "YOUR_DB_NAME"
   ```

   `OLLAMA_ENDPOINT` defaults to `http://localhost:11434`. Set it only if your Ollama endpoint differs:

   ```powershell
   $env:OLLAMA_ENDPOINT = "YOUR_LOCAL_OLLAMA_ENDPOINT"
   ```

5. Install dependencies and start the app:

   ```powershell
   npm install
   npm start
   ```

   Open `http://localhost:3000`. In a second terminal with the same database environment variables, add the 12 demo bookings and index them:

   ```powershell
   npm run seed:demo
   ```

   The server keeps bookings in memory, so run the seed command again after restarting it. The vector index is stored in PostgreSQL.

6. Run the automated unit and integration tests (they use mocks and do not require PostgreSQL or Ollama):

   ```powershell
   npm test
   ```

   The development-only AI-1 evaluation report is available at `http://localhost:3000/api/ai/eval` while the server is running outside production.

## What I learned

- Chronological RAG needs explicit comparison against a consistent current time; storing appointment timestamps in UTC while displaying them in the user's local time requires careful timezone handling.
- Tool-calling agents must confirm actions only after a successful tool result; limiting available tools also prevents unsupported actions such as deletion.
- Reliability work benefits from layered safeguards—bounded retries, rate and output limits, untrusted-data tags—and an evaluation set that catches prompt-injection regressions.

## Author

Anna Yaremko — [GitHub](https://github.com/yaremkoanna-maker) — [Portfolio](https://yaremkoanna-maker.github.io)
