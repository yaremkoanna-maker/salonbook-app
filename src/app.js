const express = require("express");
const path = require("node:path");
const {
  ValidationError,
  createBooking,
  formatBookingContent,
  sortBookings,
  updateBooking,
} = require("./booking");
const { Ai1Error, parseBookingMessage } = require("./ai1");
const { Ai2Error } = require("./ai2-error");
const { createAgentTools } = require("./agent-tools");
const { runAgent: runAgentService } = require("./agent-service");
const { answerQuestion } = require("./embedding-rag");
const { createEmbedding } = require("./embedding-service");
const { runAi1Evaluation } = require("./ai1-evaluation");
const { createAiRateLimiter } = require("./ai-rate-limiter");
const { logAiCall } = require("./ai-logger");
const pool = require("./db");
const { VectorStore } = require("./vector-store");

function createApp({
  vectorStore = new VectorStore(pool),
  embedText = createEmbedding,
  ragAnswer = answerQuestion,
  agentRunner = runAgentService,
  agentClock = () => new Date(),
  ai1Parser = parseBookingMessage,
  aiEvaluator = runAi1Evaluation,
  environment = process.env.NODE_ENV,
  aiRateLimit = 10,
  aiRateWindowMs = 60_000,
  aiRateClock = Date.now,
} = {}) {
  const app = express();
  const bookings = new Map();

  async function createIndexEntry(booking) {
    const content = formatBookingContent(booking);
    let embedding;
    try {
      embedding = await embedText(content);
    } catch (error) {
      if (error instanceof Ai2Error) {
        throw error;
      }
      throw new Ai2Error(503, "Не вдалося створити embedding запису.");
    }

    return { recordId: booking.Id, content, embedding };
  }

  async function upsertBookingIndex(booking) {
    const entry = await createIndexEntry(booking);
    try {
      await vectorStore.upsert(entry.recordId, entry.content, entry.embedding);
    } catch {
      throw new Ai2Error(
        503,
        "Не вдалося оновити векторний індекс у PostgreSQL.",
      );
    }
  }

  async function tryUpsertBookingIndex(booking) {
    const startedAt = Date.now();
    try {
      await upsertBookingIndex(booking);
      return false;
    } catch {
      logAiCall({
        feature: "booking_index",
        durationMs: Date.now() - startedAt,
        ok: false,
        status: 503,
      });
      return true;
    }
  }

  async function tryDeleteBookingIndex(recordId) {
    const startedAt = Date.now();
    try {
      await vectorStore.delete(recordId);
      return false;
    } catch {
      logAiCall({
        feature: "booking_index",
        durationMs: Date.now() - startedAt,
        ok: false,
        status: 503,
      });
      return true;
    }
  }

  const agentTools = createAgentTools({
    bookings,
    now: agentClock,
    saveBooking: async (booking) => {
      bookings.set(booking.Id, booking);
      return { indexUnavailable: await tryUpsertBookingIndex(booking) };
    },
  });

  app.use(express.json({ limit: "16kb" }));
  app.use(
    "/api/ai",
    createAiRateLimiter({
      limit: aiRateLimit,
      windowMs: aiRateWindowMs,
      now: aiRateClock,
    }),
  );
  app.use(express.static(path.join(__dirname, "public")));

  app.post("/api/ai/parse-booking", async (request, response) => {
    const result = await ai1Parser(request.body?.message);
    response.json(result);
  });

  app.post("/api/ai/ask", async (request, response) => {
    const result = await ragAnswer(request.body?.question, {
      embeddingService: embedText,
      vectorStore,
    });
    response.json(result);
  });

  app.post("/api/ai/agent", async (request, response) => {
    const result = await agentRunner(request.body?.text, { tools: agentTools });
    response.json(result);
  });

  app.get("/api/ai/eval", async (request, response) => {
    if (environment === "production") {
      response.status(404).json({ error: "Маршрут не знайдено." });
      return;
    }
    response.json(await aiEvaluator());
  });

  app.post("/api/ai/reindex", async (request, response) => {
    const entries = [];
    for (const booking of bookings.values()) {
      entries.push(await createIndexEntry(booking));
    }

    try {
      await vectorStore.replaceAll(entries);
    } catch {
      throw new Ai2Error(
        503,
        "Не вдалося переіндексувати записи в PostgreSQL.",
      );
    }

    response.json({ reindexed: entries.length });
  });

  app.get("/api/bookings", (request, response) => {
    response.json(sortBookings([...bookings.values()]));
  });

  app.post("/api/bookings", async (request, response) => {
    const booking = createBooking(request.body);
    bookings.set(booking.Id, booking);
    if (await tryUpsertBookingIndex(booking)) {
      response.set("X-BeautySlot-Index-Warning", "unavailable");
    }
    response.status(201).json(booking);
  });

  app.put("/api/bookings/:id", async (request, response) => {
    if (!bookings.has(request.params.id)) {
      response.status(404).json({ error: "Запис не знайдено." });
      return;
    }

    const booking = updateBooking(request.params.id, request.body);
    bookings.set(booking.Id, booking);
    if (await tryUpsertBookingIndex(booking)) {
      response.set("X-BeautySlot-Index-Warning", "unavailable");
    }
    response.json(booking);
  });

  app.delete("/api/bookings/:id", async (request, response) => {
    if (!bookings.has(request.params.id)) {
      response.status(404).json({ error: "Запис не знайдено." });
      return;
    }

    bookings.delete(request.params.id);
    if (await tryDeleteBookingIndex(request.params.id)) {
      response.set("X-BeautySlot-Index-Warning", "unavailable");
    }
    response.status(204).end();
  });

  app.use("/api", (request, response) => {
    response.status(404).json({ error: "Маршрут API не знайдено." });
  });

  app.use((error, request, response, next) => {
    if (error instanceof Ai1Error || error instanceof Ai2Error) {
      response.status(error.status).json({ error: error.message });
      return;
    }
    if (error instanceof ValidationError) {
      response.status(400).json({ error: error.message });
      return;
    }
    if (error && error.type === "entity.parse.failed") {
      response.status(400).json({ error: "Тіло запиту має містити коректний JSON." });
      return;
    }
    if (error && error.type === "entity.too.large") {
      response.status(413).json({ error: "Розмір запиту перевищує 16 КБ." });
      return;
    }
    if (response.headersSent) {
      next(error);
      return;
    }

    console.error("Неочікувана помилка сервера:", error);
    response.status(500).json({ error: "Внутрішня помилка сервера." });
  });

  return app;
}

const app = createApp();

module.exports = { app, createApp };
