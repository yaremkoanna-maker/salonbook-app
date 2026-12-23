const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const app = require("../src/app");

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

  const deleted = await send(`/api/bookings/${laterBooking.Id}`, "DELETE");
  assert.equal(deleted.status, 204);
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

  await send(`/api/bookings/${earlierBooking.Id}`, "DELETE");
});
