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
const pool = require("./db");
const { VectorStore } = require("./vector-store");

function createApp({
  vectorStore = new VectorStore(pool),
  embedText = createEmbedding,
  ragAnswer = answerQuestion,
  agentRunner = runAgentService,
  agentClock = () => new Date(),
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

  const agentTools = createAgentTools({
    bookings,
    now: agentClock,
    saveBooking: async (booking) => {
      await upsertBookingIndex(booking);
      bookings.set(booking.Id, booking);
    },
  });

  app.use(express.json({ limit: "16kb" }));
  app.use(express.static(path.join(__dirname, "public")));

  app.post("/api/ai/parse-booking", async (request, response) => {
    const result = await parseBookingMessage(request.body?.message);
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
    await upsertBookingIndex(booking);
    bookings.set(booking.Id, booking);
    response.status(201).json(booking);
  });

  app.put("/api/bookings/:id", async (request, response) => {
    if (!bookings.has(request.params.id)) {
      response.status(404).json({ error: "Запис не знайдено." });
      return;
    }

    const booking = updateBooking(request.params.id, request.body);
    await upsertBookingIndex(booking);
    bookings.set(booking.Id, booking);
    response.json(booking);
  });

  app.delete("/api/bookings/:id", async (request, response) => {
    if (!bookings.has(request.params.id)) {
      response.status(404).json({ error: "Запис не знайдено." });
      return;
    }

    try {
      await vectorStore.delete(request.params.id);
    } catch {
      throw new Ai2Error(503, "Не вдалося видалити embedding із PostgreSQL.");
    }
    bookings.delete(request.params.id);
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
