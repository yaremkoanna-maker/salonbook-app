const config = require("./config");
const { Ai2Error } = require("./ai2-error");
const { postOllama } = require("./ollama-client");

const EMBEDDING_DIMENSIONS = 768;

async function createEmbedding(
  text,
  { fetchImpl = fetch, settings = config } = {},
) {
  if (typeof text !== "string" || !text.trim()) {
    throw new Ai2Error(400, "Текст для створення embedding не може бути порожнім.");
  }

  const embedding = await postOllama(
    "/api/embed",
    { model: settings.embeddingModel, input: text },
    {
      fetchImpl,
      settings,
      operation: "створення embedding",
      feature: "embedding",
      transformResult: (result) => {
        const vector = result?.embeddings?.[0];
        if (
          !Array.isArray(vector) ||
          vector.length !== EMBEDDING_DIMENSIONS ||
          vector.some((value) => typeof value !== "number" || !Number.isFinite(value))
        ) {
          throw new Ai2Error(
            502,
            `Ollama має повернути embedding із ${EMBEDDING_DIMENSIONS} чисел.`,
          );
        }
        return vector;
      },
    },
  );

  return embedding;
}

module.exports = { EMBEDDING_DIMENSIONS, createEmbedding };
