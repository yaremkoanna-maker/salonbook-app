const fs = require("node:fs/promises");
const path = require("node:path");
const config = require("./config");
const { Ai2Error } = require("./ai2-error");
const { postOllama } = require("./ollama-client");
const { wrapPromptData } = require("./prompt-data");

const MAX_ITERATIONS = 5;
const systemPromptPath = path.join(__dirname, "prompts", "ai3-system.txt");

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
      description: "Повертає записи салону на вказану дату.",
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
      description: "Створює запис, якщо дані коректні й час вільний.",
      parameters: {
        type: "object",
        properties: {
          client: { type: "string", description: "Ім’я клієнта." },
          service: { type: "string", description: "Назва послуги." },
          date_time: {
            type: "string",
            description: "Дата й час у форматі ISO 8601.",
          },
        },
        required: ["client", "service", "date_time"],
      },
    },
  },
];

function validateAgentRequest(text) {
  if (typeof text !== "string" || !text.trim()) {
    throw new Ai2Error(400, "Введіть запит для AI-3.");
  }
  if (text.trim().length > 1000) {
    throw new Ai2Error(400, "Запит не може бути довшим за 1000 символів.");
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
    { role: "user", content: wrapPromptData("user_request", requestText) },
  ];
  const actions = [];

  for (let iteration = 0; iteration < MAX_ITERATIONS; iteration += 1) {
    let result;
    try {
      result = await postOllama(
        "/api/chat",
        {
          model: settings.chatModel,
          stream: false,
          options: { temperature: 0.2, num_predict: 500 },
          messages,
          tools: AGENT_TOOL_DEFINITIONS,
        },
        {
          fetchImpl,
          settings,
          operation: "виконання AI-агента",
          feature: "ai3_agent",
          transformResult: (response) => {
            const message = response?.message;
            if (!message || typeof message !== "object") {
              throw new Ai2Error(502, "Модель повернула некоректну відповідь агента.");
            }
            if (
              message.tool_calls !== undefined &&
              !Array.isArray(message.tool_calls)
            ) {
              throw new Ai2Error(
                502,
                "Модель повернула некоректний список інструментів.",
              );
            }
            return response;
          },
        },
      );
    } catch (error) {
      if (error instanceof Ai2Error) {
        throw error;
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
      return { answer: assistantMessage.content.trim(), actions };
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
          if (toolResult.errorStatus === 503) {
            throw new Ai2Error(503, toolResult.content);
          }
        }
      }

      messages.push({
        role: "tool",
        content: wrapPromptData(
          "tool_result",
          typeof toolResult.content === "string"
            ? toolResult.content
            : JSON.stringify(toolResult.content),
        ),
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

  return {
    answer: `Досягнуто ліміту ${MAX_ITERATIONS} кроків; запит зупинено.`,
    actions,
  };
}

module.exports = {
  AGENT_TOOL_DEFINITIONS,
  MAX_ITERATIONS,
  runAgent,
  validateAgentRequest,
};
