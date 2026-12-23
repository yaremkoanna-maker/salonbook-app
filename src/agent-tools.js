const {
  createBooking,
  ValidationError,
  validateBooking,
} = require("./booking");

function toolResult(content, action, errorStatus) {
  return { content, action, ...(errorStatus ? { errorStatus } : {}) };
}

function isValidDate(date) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return false;
  }

  const parsed = new Date(`${date}T00:00:00.000Z`);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === date
  );
}

function createAgentTools({
  bookings,
  saveBooking,
  now = () => new Date(),
  bookingFactory = createBooking,
} = {}) {
  if (!(bookings instanceof Map)) {
    throw new TypeError("Agent tools require a booking Map.");
  }
  if (typeof saveBooking !== "function") {
    throw new TypeError("Agent tools require a booking persistence function.");
  }

  async function get_today() {
    const date = now().toISOString().slice(0, 10);
    return toolResult(date, `get_today() -> ${date}`);
  }

  async function list_bookings({ date } = {}) {
    if (!isValidDate(date)) {
      const message = "Дата має бути у форматі YYYY-MM-DD.";
      return toolResult(
        message,
        `list_bookings(${JSON.stringify(date)}) -> помилка: ${message}`,
      );
    }

    const records = [...bookings.values()]
      .filter((booking) => booking.AppointmentAt.slice(0, 10) === date)
      .map((booking) => ({
        id: booking.Id,
        client: booking.ClientName,
        service: booking.ServiceName,
        date_time: booking.AppointmentAt,
      }));
    return toolResult(
      JSON.stringify(records),
      `list_bookings(${date}) -> ${records.length} записів`,
    );
  }

  async function create_booking({ client, service, date_time } = {}) {
    const actionCall = `create_booking(${JSON.stringify(client)}, ${JSON.stringify(service)}, ${JSON.stringify(date_time)})`;
    let booking;

    try {
      const clientName = typeof client === "string" ? client.trim() : "";
      const serviceName = typeof service === "string" ? service.trim() : "";
      if (!serviceName) {
        throw new ValidationError("Послуга є обов’язковою.");
      }

      const validated = validateBooking(
        {
          ClientName: clientName,
          ServiceName: serviceName,
          AppointmentAt: date_time,
        },
        now().getTime(),
      );
      const appointmentTimestamp = Date.parse(validated.AppointmentAt);
      const conflict = [...bookings.values()].some(
        (existing) =>
          Date.parse(existing.AppointmentAt) === appointmentTimestamp,
      );
      if (conflict) {
        throw new ValidationError(
          "На цей час уже існує запис. Оберіть інший час.",
        );
      }

      booking = bookingFactory(validated);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Аргументи запису некоректні.";
      return toolResult(
        `Помилка: ${message}`,
        `${actionCall} -> помилка: ${message}`,
      );
    }

    let saveResult;
    try {
      saveResult = await saveBooking(booking);
    } catch {
      const message = "Не вдалося зберегти запис або оновити його індекс.";
      return toolResult(
        `Помилка: ${message}`,
        `${actionCall} -> помилка збереження`,
        503,
      );
    }

    const created = {
      id: booking.Id,
      client: booking.ClientName,
      service: booking.ServiceName,
      date_time: booking.AppointmentAt,
    };
    if (saveResult?.indexUnavailable) {
      created.warning =
        "Запис створено, але AI-індекс тимчасово не оновився.";
    }
    return toolResult(
      JSON.stringify(created),
      `${actionCall} -> створено запис ${booking.Id}${saveResult?.indexUnavailable ? "; AI-індекс недоступний" : ""}`,
    );
  }

  return Object.freeze({ get_today, list_bookings, create_booking });
}

module.exports = { createAgentTools };
