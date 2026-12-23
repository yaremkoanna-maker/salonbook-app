const config = require("./config");
const { Ai2Error } = require("./ai2-error");

async function postOllama(
  apiPath,
  body,
  { fetchImpl = fetch, settings = config, operation } = {},
) {
  let response;
  try {
    response = await fetchImpl(`${settings.ollamaEndpoint}${apiPath}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(settings.timeoutMs),
      body: JSON.stringify(body),
    });
  } catch (error) {
    if (error && ["AbortError", "TimeoutError"].includes(error.name)) {
      throw new Ai2Error(
        504,
        `Час очікування Ollama (${operation}) вичерпано.`,
      );
    }
    throw new Ai2Error(
      503,
      `Не вдалося підключитися до Ollama (${operation}). Перевірте, чи сервіс запущено.`,
    );
  }

  if (!response.ok) {
    throw new Ai2Error(
      503,
      `Ollama повернула помилку HTTP ${response.status} (${operation}).`,
    );
  }

  try {
    return await response.json();
  } catch {
    throw new Ai2Error(
      502,
      `Ollama повернула некоректну JSON-відповідь (${operation}).`,
    );
  }
}

module.exports = { postOllama };
