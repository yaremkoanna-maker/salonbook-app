const fs = require("node:fs/promises");
const path = require("node:path");
const config = require("./config");
const { Ai2Error } = require("./ai2-error");
const { postOllama } = require("./ollama-client");
const { createEmbedding } = require("./embedding-service");
const { wrapPromptData } = require("./prompt-data");

const systemPromptPath = path.join(__dirname, "prompts", "ai2-system.txt");

function validateQuestion(question) {
  if (typeof question !== "string" || !question.trim()) {
    throw new Ai2Error(400, "Введіть запитання.");
  }
  if (question.trim().length > 1000) {
    throw new Ai2Error(400, "Запитання не може бути довшим за 1000 символів.");
  }
  return question.trim();
}

function getAppointmentTimestamp(content) {
  const match = /\bDateTime:\s*(\S+)\s*$/.exec(content);
  if (!match) {
    return Number.POSITIVE_INFINITY;
  }

  const timestamp = Date.parse(match[1].replace(/\.$/, ""));
  return Number.isFinite(timestamp) ? timestamp : Number.POSITIVE_INFINITY;
}

async function chatWithContext(
  question,
  context,
  { fetchImpl = fetch, settings = config } = {},
) {
  let systemPrompt;
  try {
    systemPrompt = await fs.readFile(systemPromptPath, "utf8");
  } catch (error) {
    console.error("Не вдалося завантажити системний промпт AI-2:", error);
    throw new Ai2Error(500, "Не вдалося завантажити інструкцію AI-2.");
  }

  const answer = await postOllama(
    "/api/chat",
    {
      model: settings.chatModel,
      stream: false,
      options: { temperature: 0.2, num_predict: 500 },
      messages: [
        { role: "system", content: systemPrompt },
        {
          role: "user",
          content: `${wrapPromptData("question", question)}\n\nCONTEXT:\n${wrapPromptData("context", context)}`,
        },
      ],
    },
    {
      fetchImpl,
      settings,
      operation: "формування RAG-відповіді",
      feature: "ai2_ask",
      transformResult: (result) => {
        const content = result?.message?.content;
        if (typeof content !== "string" || !content.trim()) {
          throw new Ai2Error(502, "Чат-модель повернула порожню відповідь.");
        }
        return content.trim();
      },
    },
  );
  return answer;
}

async function answerQuestion(
  question,
  {
    embeddingService = createEmbedding,
    vectorStore,
    chatService = chatWithContext,
  } = {},
) {
  const validatedQuestion = validateQuestion(question);
  let queryEmbedding;

  try {
    queryEmbedding = await embeddingService(validatedQuestion);
  } catch (error) {
    if (error instanceof Ai2Error) {
      throw error;
    }
    throw new Ai2Error(503, "Не вдалося створити embedding запитання.");
  }

  let records;
  try {
    records = await vectorStore.search(queryEmbedding, 3);
  } catch {
    throw new Ai2Error(
      503,
      "Не вдалося виконати пошук у PostgreSQL. Перевірте підключення до бази даних.",
    );
  }

  const sources = records
    .slice(0, 3)
    .map((record, index) => ({
      recordId: record.recordId,
      content: record.content,
      index,
      appointmentTimestamp: getAppointmentTimestamp(record.content),
    }))
    .sort((first, second) => {
      if (first.appointmentTimestamp !== second.appointmentTimestamp) {
        return first.appointmentTimestamp < second.appointmentTimestamp ? -1 : 1;
      }
      return first.index - second.index;
    })
    .map(({ recordId, content }) => ({ recordId, content }));
  if (sources.length === 0) {
    return {
      answer: "У базі записів немає даних для відповіді на це запитання.",
      sources,
    };
  }

  const currentDateTime = new Date().toISOString();
  const context = [
    `CURRENT_DATETIME: ${currentDateTime} (UTC)`,
    ...sources.map((source, index) => `[${index + 1}] ${source.content}`),
  ].join("\n");
  let answer;
  try {
    answer = await chatService(validatedQuestion, context);
  } catch (error) {
    if (error instanceof Ai2Error) {
      throw error;
    }
    throw new Ai2Error(503, "Не вдалося отримати відповідь від чат-моделі.");
  }

  if (typeof answer !== "string" || !answer.trim()) {
    throw new Ai2Error(502, "Чат-модель повернула порожню відповідь.");
  }

  return { answer: answer.trim(), sources };
}

module.exports = { answerQuestion, chatWithContext, validateQuestion };
