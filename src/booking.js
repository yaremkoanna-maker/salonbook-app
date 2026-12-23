const { randomUUID } = require("node:crypto");

class ValidationError extends Error {}

function readBookingFields(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new ValidationError("Тіло запиту має містити дані запису.");
  }

  const clientName =
    typeof input.ClientName === "string" ? input.ClientName.trim() : "";
  if (!clientName) {
    throw new ValidationError("Ім’я клієнта (ClientName) є обов’язковим.");
  }

  const appointmentAt =
    typeof input.AppointmentAt === "string" ? input.AppointmentAt.trim() : "";
  if (!appointmentAt) {
    throw new ValidationError("Дата й час запису (AppointmentAt) є обов’язковими.");
  }

  const appointmentTimestamp = Date.parse(appointmentAt);
  if (!Number.isFinite(appointmentTimestamp)) {
    throw new ValidationError("Вкажіть коректні дату й час запису.");
  }
  if (appointmentTimestamp < Date.now()) {
    throw new ValidationError("Дата й час запису не можуть бути в минулому.");
  }

  return {
    ClientName: clientName,
    ServiceName:
      typeof input.ServiceName === "string" ? input.ServiceName.trim() : "",
    AppointmentAt: new Date(appointmentTimestamp).toISOString(),
  };
}

function createBooking(input) {
  return {
    Id: randomUUID(),
    ...readBookingFields(input),
  };
}

function updateBooking(id, input) {
  return {
    Id: id,
    ...readBookingFields(input),
  };
}

module.exports = { ValidationError, createBooking, updateBooking };
