function logAiCall({
  feature,
  durationMs,
  inputTokens,
  outputTokens,
  ok,
  status,
  attempts,
}) {
  const entry = {
    event: "ai_call",
    feature,
    durationMs: Math.max(0, Math.round(durationMs)),
    ok: Boolean(ok),
    status,
  };
  if (Number.isFinite(inputTokens)) {
    entry.inputTokens = inputTokens;
  }
  if (Number.isFinite(outputTokens)) {
    entry.outputTokens = outputTokens;
  }
  if (Number.isInteger(attempts)) {
    entry.attempts = attempts;
  }
  console.info(JSON.stringify(entry));
}

module.exports = { logAiCall };
