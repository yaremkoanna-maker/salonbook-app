const express = require("express");
const path = require("node:path");
const { ValidationError, createBooking, updateBooking } = require("./booking");

const app = express();
const bookings = new Map();

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/bookings", (request, response) => {
  const sortedBookings = [...bookings.values()].sort(
    (first, second) =>
      Date.parse(first.AppointmentAt) - Date.parse(second.AppointmentAt),
  );
  response.json(sortedBookings);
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
  if (error instanceof ValidationError) {
    response.status(400).json({ error: error.message });
    return;
  }
  if (error && error.type === "entity.parse.failed") {
    response.status(400).json({ error: "Тіло запиту має містити коректний JSON." });
    return;
  }
  next(error);
});

module.exports = app;
