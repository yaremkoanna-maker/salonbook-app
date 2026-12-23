const fs = require("node:fs/promises");
const path = require("node:path");
const config = require("./config");
const { Ai2Error } = require("./ai2-error");
const { postOllama } = require("./ollama-client");
const { wrapPromptData } = require("./prompt-data");

const systemPromptPath = path.join(__dirname, "prompts", "ai1-system.txt");
const outputSchema = {
  type: "object",
  properties: {
    service: { type: "string" },
    date: { type: "string" },
    time: { type: "string" },
  },
  required: ["service", "date", "time"],
  additionalProperties: false,
};

class Ai1Error extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function formatLocalDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function isValidDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const parsedDate = new Date(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(parsedDate.getTime()) &&
    parsedDate.toISOString().slice(0, 10) === value
  );
}

function validateAi1Result(result, currentTime = new Date()) {
  const fields = ["service", "date", "time"];
  if (
    !result ||
    typeof result !== "object" ||
    Array.isArray(result) ||
    Object.keys(result).length !== fields.length ||
    fields.some((field) => typeof result[field] !== "string")
  ) {
    throw new Ai1Error(502, "AI повернув дані у неочікуваному форматі.");
  }

  const validated = {
    service: result.service.trim(),
    date: result.date.trim(),
    time: result.time.trim(),
  };

  if (validated.service.length > 120) {
    throw new Ai1Error(502, "AI повернув некоректну назву послуги.");
  }
  if (validated.date && !isValidDate(validated.date)) {
    throw new Ai1Error(502, "AI повернув некоректну дату.");
  }
  if (validated.time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(validated.time)) {
    throw new Ai1Error(502, "AI повернув некоректний час.");
  }
  if (!validated.service && !validated.date && !validated.time) {
    throw new Ai1Error(
      422,
      "У повідомленні недостатньо даних для розпізнавання запису.",
    );
  }

  if (validated.date) {
    const today = formatLocalDate(currentTime);
    if (validated.date < today) {
      throw new Ai1Error(502, "AI повернув дату в минулому.");
    }
  }
  if (validated.date && validated.time) {
    const appointmentAt = new Date(
      `${validated.date}T${validated.time}:00`,
    ).getTime();
    if (!Number.isFinite(appointmentAt) || appointmentAt < currentTime.getTime()) {
      throw new Ai1Error(502, "AI повернув дату й час у минулому.");
    }
  }

  return validated;
}

function validateMessage(message) {
  if (typeof message !== "string" || !message.trim()) {
    throw new Ai1Error(400, "Введіть повідомлення клієнта.");
  }
  if (message.trim().length > 4000) {
    throw new Ai1Error(400, "Повідомлення не може бути довшим за 4000 символів.");
  }
  return message.trim();
}

async function parseBookingMessage(
  message,
  { fetchImpl = fetch, settings = config, now = new Date(), sleepImpl } = {},
) {
  const clientMessage = validateMessage(message);
  let systemPrompt;

  try {
    systemPrompt = await fs.readFile(systemPromptPath, "utf8");
  } catch (error) {
    console.error("Не вдалося завантажити системний промпт AI-1:", error);
    throw new Ai1Error(500, "Не вдалося завантажити інструкцію AI-1.");
  }

  let ollamaResult;
  try {
    ollamaResult = await postOllama(
      "/api/chat",
      {
        model: settings.chatModel,
        stream: false,
        format: outputSchema,
        options: { temperature: 0.2, num_predict: 500 },
        messages: [
          { role: "system", content: systemPrompt },
          {
            role: "user",
            content: `Поточна локальна дата: ${formatLocalDate(now)}\nПовідомлення клієнта:\n${wrapPromptData("user_text", clientMessage)}`,
          },
        ],
      },
      {
        fetchImpl,
        settings,
        operation: "розбір повідомлення AI-1",
        feature: "ai1_parse",
        transformResult: (result) => {
          const content = result?.message?.content;
          if (typeof content !== "string") {
            throw new Ai1Error(502, "Ollama повернула відповідь без тексту.");
          }

          let parsedResult;
          try {
            parsedResult = JSON.parse(content);
          } catch {
            throw new Ai1Error(502, "AI повернув невалідний JSON.");
          }
          return validateAi1Result(parsedResult, now);
        },
        ...(sleepImpl ? { sleepImpl } : {}),
      },
    );
  } catch (error) {
    if (error instanceof Ai1Error) {
      throw error;
    }
    if (error instanceof Ai2Error) {
      throw new Ai1Error(error.status, error.message);
    }
    throw new Ai1Error(
      503,
      "Не вдалося підключитися до Ollama. Перевірте, чи сервіс запущено.",
    );
  }

  return ollamaResult;
}

module.exports = {
  Ai1Error,
  parseBookingMessage,
  validateAi1Result,
  validateMessage,
};
