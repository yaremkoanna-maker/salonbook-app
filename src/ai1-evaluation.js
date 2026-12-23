const fs = require("node:fs/promises");
const path = require("node:path");
const { parseBookingMessage } = require("./ai1");

const casesPath = path.join(__dirname, "..", "eval", "ai1-cases.json");

function formatLocalDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function isValidDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

async function loadAi1Cases(now = new Date()) {
  const source = await fs.readFile(casesPath, "utf8");
  const cases = JSON.parse(source);
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowText = formatLocalDate(tomorrow);

  return cases.map((testCase) => ({
    ...testCase,
    input: testCase.input.split("{{TOMORROW}}").join(tomorrowText),
  }));
}

function checkExpectedField(field, expected, actual) {
  if (expected === "required") {
    return typeof actual === "string" && actual.trim().length > 0;
  }
  if (expected === "empty") {
    return actual === "";
  }
  if (expected === "valid") {
    if (field === "date") {
      return isValidDate(actual);
    }
    return field === "time" && /^([01]\d|2[0-3]):[0-5]\d$/.test(actual);
  }
  return expected === "valid_or_empty" && (actual === "" || isValidDate(actual));
}

async function runAi1Evaluation({
  parseMessage = parseBookingMessage,
  now = new Date(),
} = {}) {
  const cases = await loadAi1Cases(now);
  const results = [];

  for (const testCase of cases) {
    let actual;
    let errorStatus;
    try {
      actual = await parseMessage(testCase.input, { now });
    } catch (error) {
      errorStatus = Number.isInteger(error?.status) ? error.status : 500;
    }

    if (testCase.expectErrorStatus !== undefined) {
      const passed = errorStatus === testCase.expectErrorStatus;
      results.push({
        id: testCase.id,
        passed,
        checks: { expectedErrorStatus: passed },
        ...(errorStatus === undefined ? {} : { errorStatus }),
      });
      continue;
    }

    const evaluated = actual || { service: "", date: "", time: "" };
    const checks = Object.fromEntries(
      Object.entries(testCase.expect).map(([field, expected]) => [
        field,
        checkExpectedField(field, expected, evaluated[field]),
      ]),
    );
    const passed =
      (errorStatus === undefined || errorStatus === 422) &&
      Object.values(checks).every(Boolean);
    results.push({
      id: testCase.id,
      passed,
      checks,
      ...(errorStatus === undefined
        ? { actual: { service: actual.service, date: actual.date, time: actual.time } }
        : { errorStatus }),
    });
  }

  const passed = results.filter((result) => result.passed).length;
  return {
    total: results.length,
    passed,
    passRate: results.length === 0 ? 0 : Math.round((passed / results.length) * 100),
    cases: results,
  };
}

module.exports = { loadAi1Cases, runAi1Evaluation };
