const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  Ai1Error,
  parseBookingMessage,
  validateAi1Result,
} = require("../src/ai1");

const referenceTime = new Date(2035, 0, 1, 12, 0);
const settings = {
  ollamaEndpoint: "http://localhost:11434",
  chatModel: "qwen3:4b-instruct",
  timeoutMs: 120_000,
};

function responseWithContent(content, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => ({ message: { content } }),
  };
}

function fakeDependencies(fetchImpl) {
  return { fetchImpl, settings, now: referenceTime };
}

test("validateAi1Result accepts a complete structured result", () => {
  // Arrange
  const result = {
    service: "Стрижка",
    date: "2035-01-02",
    time: "14:30",
  };

  // Act
  const validated = validateAi1Result(result, referenceTime);

  // Assert
  assert.deepEqual(validated, result);
});

test("validateAi1Result accepts partial data without inventing fields", () => {
  // Arrange
  const result = { service: "Манікюр", date: "2035-01-02", time: "" };

  // Act
  const validated = validateAi1Result(result, referenceTime);

  // Assert
  assert.equal(validated.service, "Манікюр");
  assert.equal(validated.date, "2035-01-02");
  assert.equal(validated.time, "");
});

test("validateAi1Result rejects invalid and past dates", () => {
  // Arrange
  const invalidDate = { service: "Стрижка", date: "2035-02-31", time: "" };
  const pastDate = { service: "", date: "2034-12-31", time: "" };
  const invalidTime = { service: "Стрижка", date: "2035-01-02", time: "25:90" };

  // Act / Assert
  assert.throws(
    () => validateAi1Result(invalidDate, referenceTime),
    (error) => error instanceof Ai1Error && error.status === 502,
  );
  assert.throws(
    () => validateAi1Result(pastDate, referenceTime),
    /дату в минулому/,
  );
  assert.throws(
    () => validateAi1Result(invalidTime, referenceTime),
    /некоректний час/,
  );
});

test("validateAi1Result reports when the model found no booking details", () => {
  // Arrange
  const result = { service: "", date: "", time: "" };

  // Act / Assert
  assert.throws(
    () => validateAi1Result(result, referenceTime),
    (error) => error instanceof Ai1Error && error.status === 422,
  );
});

test("parseBookingMessage sends the external prompt and JSON schema to Ollama", async () => {
  // Arrange
  const expected = {
    service: "Стрижка",
    date: "2035-01-02",
    time: "14:30",
  };
  let requestUrl;
  let requestBody;
  const fetchImpl = async (url, options) => {
    requestUrl = url;
    requestBody = JSON.parse(options.body);
    return responseWithContent(JSON.stringify(expected));
  };

  // Act
  const result = await parseBookingMessage(
    "Запишіть мене на стрижку завтра о 14:30",
    fakeDependencies(fetchImpl),
  );

  // Assert
  assert.equal(requestUrl, "http://localhost:11434/api/chat");
  assert.equal(requestBody.model, "qwen3:4b-instruct");
  assert.equal(requestBody.options.temperature, 0.2);
  assert.deepEqual(requestBody.format.required, ["service", "date", "time"]);
  assert.match(requestBody.messages[0].content, /Не вигадуй/);
  assert.deepEqual(result, expected);
});

test("parseBookingMessage reports an unavailable Ollama service", async () => {
  // Arrange
  const fetchImpl = async () => {
    throw new Error("connection refused");
  };

  // Act / Assert
  await assert.rejects(
    () => parseBookingMessage("Манікюр завтра", fakeDependencies(fetchImpl)),
    (error) => error instanceof Ai1Error && error.status === 503,
  );
});

test("parseBookingMessage reports invalid JSON from the model", async () => {
  // Arrange
  const fetchImpl = async () => responseWithContent("{broken json");

  // Act / Assert
  await assert.rejects(
    () => parseBookingMessage("Манікюр завтра", fakeDependencies(fetchImpl)),
    (error) => error instanceof Ai1Error && error.status === 502,
  );
});

test("parseBookingMessage reports an Ollama timeout", async () => {
  // Arrange
  const timeoutError = new Error("timeout");
  timeoutError.name = "TimeoutError";
  const fetchImpl = async () => {
    throw timeoutError;
  };

  // Act / Assert
  await assert.rejects(
    () => parseBookingMessage("Манікюр завтра", fakeDependencies(fetchImpl)),
    (error) => error instanceof Ai1Error && error.status === 504,
  );
});

test("parseBookingMessage rejects a blank client message", async () => {
  // Arrange
  const fetchImpl = async () => {
    throw new Error("Ollama should not be called");
  };

  // Act / Assert
  await assert.rejects(
    () => parseBookingMessage("  ", fakeDependencies(fetchImpl)),
    (error) => error instanceof Ai1Error && error.status === 400,
  );
});
