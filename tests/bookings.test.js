const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const { Ai2Error } = require("../src/ai2-error");
const { createApp } = require("../src/app");

const indexedRecords = new Map();
const vectorStore = {
  async upsert(recordId, content, embedding) {
    indexedRecords.set(recordId, { content, embedding });
  },
  async delete(recordId) {
    indexedRecords.delete(recordId);
  },
  async replaceAll(records) {
    indexedRecords.clear();
    for (const record of records) {
      indexedRecords.set(record.recordId, record);
    }
  },
  async search() {
    return [];
  },
};
const app = createApp({
  vectorStore,
  embedText: async () => new Array(768).fill(0),
  agentRunner: async (text, { tools }) => {
    if (typeof text !== "string" || !text.trim()) {
      throw new Ai2Error(400, "Введіть запит для AI-3.");
    }
    const today = await tools.get_today();
    const created = await tools.create_booking({
      client: "AI-3 клієнт",
      service: "Тестова послуга",
      date_time: "2999-05-22T10:00:00.000Z",
    });
    if (created.errorStatus) {
      throw new Ai2Error(created.errorStatus, created.content);
    }
    return {
      answer: created.content,
      actions: [today.action, created.action],
    };
  },
});
let server;
let baseUrl;

before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});

async function send(path, method, body) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

test("booking CRUD validates fields and sorts appointments", async () => {
  const missingClient = await send("/api/bookings", "POST", {
    ClientName: " ",
    AppointmentAt: "2999-05-20T10:00:00.000Z",
  });
  assert.equal(missingClient.status, 400);
  assert.match((await missingClient.json()).error, /ClientName/);

  const pastAppointment = await send("/api/bookings", "POST", {
    ClientName: "Олена",
    AppointmentAt: "2000-01-01T10:00:00.000Z",
  });
  assert.equal(pastAppointment.status, 400);
  assert.match((await pastAppointment.json()).error, /минулому/);

  const later = await send("/api/bookings", "POST", {
    ClientName: "Олена",
    ServiceName: "Фарбування",
    AppointmentAt: "2999-05-20T10:00:00.000Z",
  });
  assert.equal(later.status, 201);
  const laterBooking = await later.json();
  assert.match(indexedRecords.get(laterBooking.Id).content, /Client: Олена\./);
  assert.match(indexedRecords.get(laterBooking.Id).content, /Service: Фарбування\./);

  const earlier = await send("/api/bookings", "POST", {
    ClientName: "Ірина",
    ServiceName: "Стрижка",
    AppointmentAt: "2999-05-19T10:00:00.000Z",
  });
  assert.equal(earlier.status, 201);
  const earlierBooking = await earlier.json();

  const list = await send("/api/bookings", "GET");
  assert.equal(list.status, 200);
  assert.deepEqual(
    (await list.json()).map((booking) => booking.Id),
    [earlierBooking.Id, laterBooking.Id],
  );

  const invalidUpdate = await send(
    `/api/bookings/${laterBooking.Id}`,
    "PUT",
    {
      ClientName: "Олена",
      AppointmentAt: "2000-01-01T10:00:00.000Z",
    },
  );
  assert.equal(invalidUpdate.status, 400);

  const updated = await send(`/api/bookings/${laterBooking.Id}`, "PUT", {
    ClientName: "Олена К.",
    ServiceName: "Стрижка",
    AppointmentAt: "2999-05-21T10:00:00.000Z",
  });
  assert.equal(updated.status, 200);
  assert.equal((await updated.json()).ClientName, "Олена К.");
  assert.match(indexedRecords.get(laterBooking.Id).content, /Client: Олена К\./);

  indexedRecords.set("stale", { content: "stale", embedding: [] });
  const reindex = await send("/api/ai/reindex", "POST", {});
  assert.equal(reindex.status, 200);
  assert.equal((await reindex.json()).reindexed, 2);
  assert.equal(indexedRecords.has("stale"), false);

  const deleted = await send(`/api/bookings/${laterBooking.Id}`, "DELETE");
  assert.equal(deleted.status, 204);
  assert.equal(indexedRecords.has(laterBooking.Id), false);
  const missing = await send(`/api/bookings/${laterBooking.Id}`, "DELETE");
  assert.equal(missing.status, 404);

  const unknownId = "00000000-0000-4000-8000-000000000000";
  const missingUpdate = await send(`/api/bookings/${unknownId}`, "PUT", {
    ClientName: "Олена",
    AppointmentAt: "2999-05-21T10:00:00.000Z",
  });
  assert.equal(missingUpdate.status, 404);
  const missingDelete = await send(`/api/bookings/${unknownId}`, "DELETE");
  assert.equal(missingDelete.status, 404);

  const oversizedResponse = await fetch(`${baseUrl}/api/bookings`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ClientName: "А".repeat(17000) }),
  });
  assert.equal(oversizedResponse.status, 413);
  assert.match((await oversizedResponse.json()).error, /16 КБ/);

  const blankAiQuestion = await send("/api/ai/ask", "POST", { question: " " });
  assert.equal(blankAiQuestion.status, 400);
  assert.match((await blankAiQuestion.json()).error, /запитання/i);

  const noMatchingRecords = await send("/api/ai/ask", "POST", {
    question: "Коли наступний запис?",
  });
  assert.equal(noMatchingRecords.status, 200);
  const noRecordAnswer = await noMatchingRecords.json();
  assert.match(noRecordAnswer.answer, /немає даних для відповіді/);
  assert.deepEqual(noRecordAnswer.sources, []);

  const blankAgentRequest = await send("/api/ai/agent", "POST", { text: " " });
  assert.equal(blankAgentRequest.status, 400);
  assert.match((await blankAgentRequest.json()).error, /запит/i);

  const agentResponse = await send("/api/ai/agent", "POST", {
    text: "Запиши клієнта на тестову послугу.",
  });
  assert.equal(agentResponse.status, 200);
  const agentResult = await agentResponse.json();
  const agentBooking = JSON.parse(agentResult.answer);
  assert.equal(agentResult.actions.length, 2);
  assert.match(indexedRecords.get(agentBooking.id).content, /Client: AI-3 клієнт\./);
  const agentBookingList = await send("/api/bookings", "GET");
  assert.ok(
    (await agentBookingList.json()).some(
      (booking) => booking.Id === agentBooking.id,
    ),
  );
  const deletedAgentBooking = await send(
    `/api/bookings/${agentBooking.id}`,
    "DELETE",
  );
  assert.equal(deletedAgentBooking.status, 204);
  assert.equal(indexedRecords.has(agentBooking.id), false);

  await send(`/api/bookings/${earlierBooking.Id}`, "DELETE");
});
