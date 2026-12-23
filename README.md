# BeautySlot

BeautySlot is an AI-assisted salon booking web app for salon administrators and clients, designed to make appointment scheduling and finding available time slots easier.

## Screenshot

![Main screen](docs/screenshots/image3.png)

## Features

- Create, view, edit, and delete bookings with input validation; the AI booking flow checks for time-slot conflicts before creating an appointment.
- **AI-1 — Message parsing:** prepares booking fields (client, service, date, and time) from a client's free-form message; it extracts service/date/time, while the client name is confirmed or entered by the user before saving.
- **AI-2 — RAG:** answers questions using booking records indexed in PostgreSQL with pgvector and supplies chronologically ordered sources.
- **AI-3 — Agent:** uses `get_today`, `list_bookings`, and `create_booking`, with a maximum of five steps and no delete tool.
- **AI-4 — Hardening:** exponential-backoff retries, input and output-token limits (`num_predict: 500`), rate limiting (10 requests per minute; HTTP 429), structured logs without PII, prompt-injection protection tags, and the AI-1 evaluation suite at `GET /api/ai/eval` (development only).

## Tech stack

- **Runtime and API:** Node.js 18+, Express 5.
- **Database:** PostgreSQL with pgvector; PostgreSQL access through the `pg` package.
- **Local infrastructure:** Docker container `ragdb`.
- **AI:** Ollama with `qwen3:4b-instruct` for chat and `embeddinggemma:latest` for embeddings.
- **Frontend:** HTML, CSS, and JavaScript.

## How to run

The commands below use PowerShell. Start the existing PostgreSQL container:

```powershell
docker start ragdb
```

If this is the first setup, create the pgvector extension and application table:

```powershell
Get-Content .\src\schema.sql | docker exec -i ragdb psql -U postgres -d postgres
```

Install and start Ollama, make sure it is listening on `127.0.0.1:11434`, and download the required models:

```powershell
$env:OLLAMA_ENDPOINT = "http://127.0.0.1:11434"
ollama pull qwen3:4b-instruct
ollama pull embeddinggemma:latest
```

Configure PostgreSQL for the current PowerShell session. Enter your own local password when prompted; do not put it in project files:

```powershell
$env:PGHOST = "localhost"
$env:PGPORT = "5433"
$env:PGUSER = "postgres"
$env:PGPASSWORD = Read-Host "PostgreSQL password"
$env:PGDATABASE = "postgres"
```

Install dependencies and start the server:

```powershell
npm install
npm start
```

Open `http://localhost:3000`. To add the 12 demo bookings, leave the server running and execute this in a **second** terminal:

```powershell
npm run seed:demo
```

The server keeps bookings in memory, so run the seed command again after restarting it. The vector index is stored in PostgreSQL.

## Tests

Run the automated unit and integration tests (they use mocks and do not require PostgreSQL or Ollama):

```powershell
npm test
```

**Verified result:** 51/51 tests passed. The live AI-1 evaluation passed 5/5 cases after prompt improvements; the initial baseline was 2/5. While the server is running outside production, inspect the evaluation report at `http://localhost:3000/api/ai/eval`.

## What I learned

- Chronological RAG needs explicit comparison against a consistent current time; storing appointment timestamps in UTC while displaying them in `Europe/Kyiv` requires careful timezone handling.
- Tool-calling agents must confirm actions only after a successful tool result; limiting available tools also prevents unsupported actions such as deletion.
- Reliability work benefits from layered safeguards—bounded retries, rate and token limits, untrusted-data tags—and an evaluation set that catches prompt-injection regressions.

## Author

Anna Yaremko — [GitHub](https://github.com/yaremkoanna-maker) — [Portfolio](https://yaremkoanna-maker.github.io)
