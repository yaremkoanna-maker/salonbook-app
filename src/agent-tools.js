const {
  createBooking,
  ValidationError,
  validateBooking,
} = require("./booking");

const AGENT_TOOL_DEFINITIONS = [
  {
    type: "function",
    function: {
      name: "get_today",
      description: "Повертає поточну дату у форматі YYYY-MM-DD.",
      parameters: { type: "object", properties: {}, required: [] },
    },
  },
  {
    type: "function",
    function: {
      name: "list_bookings",
      description:
        "Повертає записи салону на вказану місцеву дату Europe/Kyiv; поле date_time у відповіді показує місцевий час із UTC-зсувом.",
      parameters: {
        type: "object",
        properties: {
          date: { type: "string", description: "Дата у форматі YYYY-MM-DD." },
        },
        required: ["date"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "create_booking",
      description:
        "Обов’язково виклич після list_bookings(date), якщо користувач просить створити запис, відомі клієнт, послуга, дата й час, а запитаний місцевий час Europe/Kyiv вільний. Перетвори місцевий час у повний ISO 8601 UTC timestamp із Z, наприклад 2026-12-26T10:00 у Києві -> 2026-12-26T08:00:00.000Z. Не повідомляй про створення до успішного результату цього інструмента.",
      parameters: {
        type: "object",
        properties: {
          client: { type: "string", description: "Обов’язкове ім’я клієнта." },
          service: { type: "string", description: "Обов’язкова назва послуги." },
          date_time: {
            type: "string",
            description:
              "Обов’язкові дата й час у повному форматі ISO 8601 UTC із часовою зоною Z.",
          },
        },
        required: ["client", "service", "date_time"],
      },
    },
  },
];

const kyivDateTimeFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Kyiv",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
  numberingSystem: "latn",
});

function toolResult(content, action, errorStatus, createdBooking = false) {
  return {
    content,
    action,
    ...(errorStatus ? { errorStatus } : {}),
    ...(createdBooking ? { createdBooking: true } : {}),
  };
}

function formatKyivDateTime(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new TypeError("AppointmentAt має містити коректний час.");
  }

  const parts = Object.fromEntries(
    kyivDateTimeFormatter
      .formatToParts(date)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value]),
  );
  const localAsUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  const offsetMinutes = Math.round((localAsUtc - date.getTime()) / 60_000);
  const offsetSign = offsetMinutes >= 0 ? "+" : "-";
  const absoluteOffset = Math.abs(offsetMinutes);
  const offset = `${offsetSign}${String(Math.floor(absoluteOffset / 60)).padStart(2, "0")}:${String(absoluteOffset % 60).padStart(2, "0")}`;

  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${offset}`;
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
    const date = formatKyivDateTime(now().toISOString()).slice(0, 10);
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
      .filter(
        (booking) =>
          formatKyivDateTime(booking.AppointmentAt).slice(0, 10) === date,
      )
      .map((booking) => ({
        id: booking.Id,
        client: booking.ClientName,
        service: booking.ServiceName,
        date_time: formatKyivDateTime(booking.AppointmentAt),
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

    const created = {
      id: booking.Id,
      client: booking.ClientName,
      service: booking.ServiceName,
      date_time: formatKyivDateTime(booking.AppointmentAt),
    };
    try {
      await saveBooking(booking);
    } catch {
      const message = "Не вдалося зберегти запис або оновити його індекс.";
      return toolResult(
        `Помилка: ${message}`,
        `${actionCall} -> помилка збереження`,
        503,
      );
    }

    return toolResult(
      JSON.stringify(created),
      `${actionCall} -> створено запис ${booking.Id}`,
      undefined,
      true,
    );
  }

  return Object.freeze({ get_today, list_bookings, create_booking });
}

module.exports = { AGENT_TOOL_DEFINITIONS, createAgentTools };
