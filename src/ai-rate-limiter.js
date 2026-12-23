const { logAiCall } = require("./ai-logger");

function createAiRateLimiter({
  limit = 10,
  windowMs = 60_000,
  now = Date.now,
} = {}) {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new TypeError("AI rate limit must be a positive integer.");
  }
  if (!Number.isInteger(windowMs) || windowMs < 1) {
    throw new TypeError("AI rate-limit window must be a positive integer.");
  }
  if (typeof now !== "function") {
    throw new TypeError("AI rate limiter requires a clock function.");
  }

  const clients = new Map();
  let nextCleanupAt = 0;

  return function aiRateLimiter(request, response, next) {
    const timestamp = now();
    if (timestamp >= nextCleanupAt) {
      for (const [client, window] of clients) {
        if (timestamp - window.startedAt >= windowMs) {
          clients.delete(client);
        }
      }
      nextCleanupAt = timestamp + windowMs;
    }

    const client = request.ip || request.socket.remoteAddress || "unknown";
    let clientWindow = clients.get(client);
    if (!clientWindow || timestamp - clientWindow.startedAt >= windowMs) {
      clientWindow = { startedAt: timestamp, count: 0 };
      clients.set(client, clientWindow);
    }

    if (clientWindow.count >= limit) {
      logAiCall({
        feature: "rate_limit",
        durationMs: 0,
        ok: false,
        status: 429,
      });
      response.status(429).json({
        error: "Забагато запитів, спробуйте за хвилину.",
      });
      return;
    }

    clientWindow.count += 1;
    next();
  };
}

module.exports = { createAiRateLimiter };
