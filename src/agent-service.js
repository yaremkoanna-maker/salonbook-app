const fs = require("node:fs/promises");
const path = require("node:path");
const config = require("./config");
const { Ai2Error } = require("./ai2-error");
const { AGENT_TOOL_DEFINITIONS } = require("./agent-tools");
const { postOllama } = require("./ollama-client");

const MAX_ITERATIONS = 5;
const systemPromptPath = path.join(__dirname, "prompts", "ai3-system.txt");

function validateAgentRequest(text) {
  if (typeof text !== "string" || !text.trim()) {
    throw new Ai2Error(400, "Введіть запит для AI-3.");
  }
  if (text.trim().length > 4000) {
    throw new Ai2Error(400, "Запит не може бути довшим за 4000 символів.");
  }
  return text.trim();
}

function parseToolArguments(value) {
  const argumentsObject =
    typeof value === "string" ? JSON.parse(value) : value;
  if (
    !argumentsObject ||
    typeof argumentsObject !== "object" ||
    Array.isArray(argumentsObject)
  ) {
    throw new TypeError("Аргументи інструмента мають бути JSON-об’єктом.");
  }
  return argumentsObject;
}

function claimsBookingCreation(answer) {
  const failedCreation =
    /запис.{0,30}не\s+(?:було\s+)?(?:успішно\s+)?(?:створено|створений|створена|створені|додано|оформлено|підтверджено|записано)|не\s+вдалося\s+(?:створити|додати|оформити|записати)|не\s+можу\s+(?:створити|додати|оформити|записати)/i;
  if (failedCreation.test(answer)) {
    return false;
  }

  return /запис.{0,40}(?:створено|створений|створена|створені|додано|оформлено|підтверджено)|(?:вас|ви|клієнта|Ірину)\s+записано|(?:успішно\s+)?створив(?:ла)?\s+запис|(?:створюю|створю|створимо)\s+запис|запис\s+створюється|зараз\s+(?:створю|оформлю)\s+запис|booking\s+(?:was\s+)?(?:created|confirmed)/i.test(answer);
}

async function loadSystemPrompt() {
  try {
    return await fs.readFile(systemPromptPath, "utf8");
  } catch (error) {
    console.error("Не вдалося завантажити системний промпт AI-3:", error);
    throw new Ai2Error(500, "Не вдалося завантажити інструкцію AI-3.");
  }
}

async function runAgent(
  text,
  { tools, fetchImpl = fetch, settings = config } = {},
) {
  const requestText = validateAgentRequest(text);
  if (!tools || typeof tools !== "object") {
    throw new TypeError("Agent tools are required.");
  }

  const messages = [
    { role: "system", content: await loadSystemPrompt() },
    { role: "user", content: requestText },
  ];
  const actions = [];
  let bookingCreated = false;
  let unconfirmedBookingClaim = false;

  for (let iteration = 0; iteration < MAX_ITERATIONS; iteration += 1) {
    let result;
    try {
      result = await postOllama(
        "/api/chat",
        {
          model: settings.chatModel,
          stream: false,
          options: { temperature: 0.2 },
          messages,
          tools: AGENT_TOOL_DEFINITIONS,
        },
        { fetchImpl, settings, operation: "виконання AI-агента" },
      );
    } catch (error) {
      if (error instanceof Ai2Error) {
        throw new Ai2Error(503, error.message);
      }
      throw new Ai2Error(503, "Не вдалося отримати відповідь від Ollama.");
    }
    const assistantMessage = result?.message;
    if (!assistantMessage || typeof assistantMessage !== "object") {
      throw new Ai2Error(502, "Модель повернула некоректну відповідь агента.");
    }

    const toolCalls = assistantMessage.tool_calls || [];
    if (!Array.isArray(toolCalls)) {
      throw new Ai2Error(502, "Модель повернула некоректний список інструментів.");
    }

    messages.push(assistantMessage);
    if (toolCalls.length === 0) {
      if (typeof assistantMessage.content !== "string" || !assistantMessage.content.trim()) {
        throw new Ai2Error(502, "Модель повернула порожню відповідь агента.");
      }
      const answer = assistantMessage.content.trim();
      if (!bookingCreated && claimsBookingCreation(answer)) {
        unconfirmedBookingClaim = true;
        if (iteration < MAX_ITERATIONS - 1 && actions.length < MAX_ITERATIONS) {
          messages.push({
            role: "user",
            content:
              "Ти повідомив, що запис створюється або створений, але успішного результату create_booking немає. Для початкового запиту, якщо всі дані відомі й час вільний, негайно виклич create_booking і дочекайся результату. Якщо створення неможливе, чесно поясни причину й не стверджуй, що запис створено.",
          });
          continue;
        }
        return {
          answer:
            "Не можу підтвердити створення: інструмент create_booking не завершився успішно. Запис не створено.",
          actions,
        };
      }
      return { answer, actions };
    }

    for (const toolCall of toolCalls) {
      const functionCall = toolCall?.function;
      const name = functionCall?.name;
      const tool =
        typeof name === "string" && Object.hasOwn(tools, name)
          ? tools[name]
          : undefined;
      let toolResult;

      if (typeof tool !== "function") {
        const action = `${String(name || "unknown")}() -> інструмент недоступний`;
        actions.push(action);
        toolResult = { content: "Цей інструмент недоступний." };
      } else {
        let argumentsObject;
        try {
          argumentsObject = parseToolArguments(functionCall.arguments);
        } catch (error) {
          const message = error instanceof Error ? error.message : "Некоректні аргументи.";
          actions.push(`${name}(...) -> помилка: ${message}`);
          toolResult = { content: `Помилка: ${message}` };
        }

        if (!toolResult) {
          try {
            toolResult = await tool(argumentsObject);
          } catch (error) {
            const message =
              error instanceof Error ? error.message : "Помилка інструмента.";
            toolResult = {
              content: `Помилка: ${message}`,
              action: `${name}(...) -> помилка`,
            };
          }
          actions.push(toolResult.action || `${name}(...) -> виконано`);
          if (name === "create_booking" && toolResult.createdBooking === true) {
            bookingCreated = true;
          }
          if (toolResult.errorStatus === 503) {
            throw new Ai2Error(503, toolResult.content);
          }
        }
      }

      messages.push({
        role: "tool",
        content: toolResult.content,
      });
      if (actions.length >= MAX_ITERATIONS) {
        break;
      }
    }

    if (iteration === MAX_ITERATIONS - 1 || actions.length >= MAX_ITERATIONS) {
      return {
        answer: `Досягнуто ліміту ${MAX_ITERATIONS} кроків; запит зупинено.`,
        actions,
      };
    }
  }

  if (unconfirmedBookingClaim && !bookingCreated) {
    return {
      answer:
        "Не можу підтвердити створення: інструмент create_booking не завершився успішно. Запис не створено.",
      actions,
    };
  }

  return {
    answer: `Досягнуто ліміту ${MAX_ITERATIONS} кроків; запит зупинено.`,
    actions,
  };
}

module.exports = {
  MAX_ITERATIONS,
  claimsBookingCreation,
  runAgent,
  validateAgentRequest,
};
