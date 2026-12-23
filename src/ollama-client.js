const config = require("./config");
const { Ai2Error } = require("./ai2-error");
const { logAiCall } = require("./ai-logger");

const MAX_RETRIES = 2;
const INITIAL_RETRY_DELAY_MS = 200;

function sleep(durationMs) {
  return new Promise((resolve) => setTimeout(resolve, durationMs));
}

function isRetryableStatus(status) {
  return status === 408 || status === 429 || status >= 500;
}

async function postOllama(
  apiPath,
  body,
  {
    fetchImpl = fetch,
    settings = config,
    operation,
    feature = operation || "ollama",
    maxRetries = MAX_RETRIES,
    sleepImpl = sleep,
    transformResult,
  } = {},
) {
  const startedAt = Date.now();
  let status = 503;
  let inputTokens;
  let outputTokens;
  let attempts = 0;

  try {
    while (attempts <= maxRetries) {
      attempts += 1;
      let response;
      try {
        response = await fetchImpl(`${settings.ollamaEndpoint}${apiPath}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(settings.timeoutMs),
          body: JSON.stringify(body),
        });
      } catch (error) {
        if (attempts <= maxRetries) {
          await sleepImpl(INITIAL_RETRY_DELAY_MS * 2 ** (attempts - 1));
          continue;
        }
        const timedOut =
          error && ["AbortError", "TimeoutError"].includes(error.name);
        throw new Ai2Error(
          503,
          timedOut
            ? `Час очікування Ollama (${operation}) вичерпано.`
            : `Не вдалося підключитися до Ollama (${operation}). Перевірте, чи сервіс запущено.`,
        );
      }

      if (!response.ok) {
        if (isRetryableStatus(response.status) && attempts <= maxRetries) {
          await sleepImpl(INITIAL_RETRY_DELAY_MS * 2 ** (attempts - 1));
          continue;
        }
        throw new Ai2Error(
          503,
          `Ollama повернула помилку HTTP ${response.status} (${operation}).`,
        );
      }

      let result;
      try {
        result = await response.json();
      } catch {
        throw new Ai2Error(
          502,
          `Ollama повернула некоректну JSON-відповідь (${operation}).`,
        );
      }

      inputTokens = result?.prompt_eval_count;
      outputTokens = result?.eval_count;
      if (typeof transformResult === "function") {
        result = transformResult(result);
      }
      status = 200;
      return result;
    }
  } catch (error) {
    status = Number.isInteger(error?.status) ? error.status : 503;
    throw error;
  } finally {
    logAiCall({
      feature,
      durationMs: Date.now() - startedAt,
      inputTokens,
      outputTokens,
      ok: status === 200,
      status,
      attempts,
    });
  }
}

module.exports = { postOllama };
