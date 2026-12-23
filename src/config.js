const DEFAULT_OLLAMA_ENDPOINT = "http://localhost:11434";
const DEFAULT_CHAT_MODEL = "qwen3:4b-instruct";
const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_TIMEOUT_MS = 180_000;

function readOllamaEndpoint() {
  const value = process.env.OLLAMA_ENDPOINT || DEFAULT_OLLAMA_ENDPOINT;
  let endpoint;

  try {
    endpoint = new URL(value);
  } catch {
    throw new Error("OLLAMA_ENDPOINT має містити коректну URL-адресу.");
  }

  if (
    !["http:", "https:"].includes(endpoint.protocol) ||
    endpoint.username ||
    endpoint.password ||
    endpoint.pathname !== "/" ||
    endpoint.search ||
    endpoint.hash
  ) {
    throw new Error(
      "OLLAMA_ENDPOINT має бути базовою HTTP(S)-адресою без облікових даних.",
    );
  }

  return endpoint.origin;
}

function readTimeoutMs() {
  const value = process.env.OLLAMA_TIMEOUT_MS;
  const timeoutMs = value === undefined ? DEFAULT_TIMEOUT_MS : Number(value);

  if (
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > MAX_TIMEOUT_MS
  ) {
    throw new Error("OLLAMA_TIMEOUT_MS має бути цілим числом від 1 до 180000.");
  }

  return timeoutMs;
}

const chatModel = (process.env.OLLAMA_CHAT_MODEL || DEFAULT_CHAT_MODEL).trim();
if (!chatModel) {
  throw new Error("OLLAMA_CHAT_MODEL не може бути порожнім.");
}

module.exports = Object.freeze({
  ollamaEndpoint: readOllamaEndpoint(),
  chatModel,
  timeoutMs: readTimeoutMs(),
});
