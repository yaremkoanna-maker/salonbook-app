const express = require("express");
const path = require("node:path");
const {
  ValidationError,
  createBooking,
  sortBookings,
  updateBooking,
} = require("./booking");
const { Ai1Error, parseBookingMessage } = require("./ai1");

const app = express();
const bookings = new Map();

app.use(express.json({ limit: "16kb" }));
app.use(express.static(path.join(__dirname, "public")));

app.post("/api/ai/parse-booking", async (request, response) => {
  const result = await parseBookingMessage(request.body?.message);
  response.json(result);
});

app.get("/api/bookings", (request, response) => {
  response.json(sortBookings([...bookings.values()]));
});

app.post("/api/bookings", (request, response) => {
  const booking = createBooking(request.body);
  bookings.set(booking.Id, booking);
  response.status(201).json(booking);
});

app.put("/api/bookings/:id", (request, response) => {
  if (!bookings.has(request.params.id)) {
    response.status(404).json({ error: "Запис не знайдено." });
    return;
  }

  const booking = updateBooking(request.params.id, request.body);
  bookings.set(booking.Id, booking);
  response.json(booking);
});

app.delete("/api/bookings/:id", (request, response) => {
  if (!bookings.delete(request.params.id)) {
    response.status(404).json({ error: "Запис не знайдено." });
    return;
  }

  response.status(204).end();
});

app.use("/api", (request, response) => {
  response.status(404).json({ error: "Маршрут API не знайдено." });
});

app.use((error, request, response, next) => {
  if (error instanceof Ai1Error) {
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

module.exports = app;
