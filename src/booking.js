const { randomUUID } = require("node:crypto");

class ValidationError extends Error {}

function parseAppointmentTimestamp(value) {
  const dateTimeMatch =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?$/i.exec(
      value,
    );
  if (!dateTimeMatch) {
    return Number.NaN;
  }

  const [, year, month, day, hour, minute, second = "0"] = dateTimeMatch;
  const datePart = `${year}-${month}-${day}`;
  const parsedDate = new Date(`${datePart}T00:00:00.000Z`);
  if (
    parsedDate.toISOString().slice(0, 10) !== datePart ||
    Number(hour) > 23 ||
    Number(minute) > 59 ||
    Number(second) > 59
  ) {
    return Number.NaN;
  }

  return Date.parse(value);
}

function validateBooking(input, currentTime = Date.now()) {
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

  const appointmentTimestamp = parseAppointmentTimestamp(appointmentAt);
  if (!Number.isFinite(appointmentTimestamp)) {
    throw new ValidationError("Вкажіть коректні дату й час запису у форматі ISO.");
  }
  if (appointmentTimestamp < currentTime) {
    throw new ValidationError("Дата й час запису не можуть бути в минулому.");
  }

  return {
    ClientName: clientName,
    ServiceName:
      typeof input.ServiceName === "string" ? input.ServiceName.trim() : "",
    AppointmentAt: new Date(appointmentTimestamp).toISOString(),
  };
}

function buildBooking(id, input) {
  return {
    Id: id,
    ...validateBooking(input),
  };
}

function createBooking(input) {
  return buildBooking(randomUUID(), input);
}

function updateBooking(id, input) {
  return buildBooking(id, input);
}

function sortBookings(bookings) {
  return [...bookings].sort(
    (first, second) =>
      Date.parse(first.AppointmentAt) - Date.parse(second.AppointmentAt),
  );
}

function formatBookingContent(booking) {
  return `Client: ${booking.ClientName}. Service: ${booking.ServiceName}. DateTime: ${booking.AppointmentAt}.`;
}

module.exports = {
  ValidationError,
  createBooking,
  formatBookingContent,
  sortBookings,
  updateBooking,
  validateBooking,
};
