const assert = require("node:assert/strict");
const { test } = require("node:test");
const { formatBookingContent } = require("../src/booking");
const { VectorStore } = require("../src/vector-store");

const embedding = new Array(768).fill(0.25);

test("formatBookingContent creates the expected searchable record text", () => {
  // Arrange
  const booking = {
    ClientName: "Ірина",
    ServiceName: "Стрижка",
    AppointmentAt: "2035-01-02T14:30:00.000Z",
  };

  // Act
  const content = formatBookingContent(booking);

  // Assert
  assert.equal(
    content,
    "Client: Ірина. Service: Стрижка. DateTime: 2035-01-02T14:30:00.000Z.",
  );
});

test("upsert uses an idempotent PostgreSQL insert", async () => {
  // Arrange
  let queryText;
  let queryValues;
  const store = new VectorStore({
    async query(text, values) {
      queryText = text;
      queryValues = values;
      return { rows: [] };
    },
  });

  // Act
  await store.upsert("record-1", "Client: Ірина.", embedding);

  // Assert
  assert.match(queryText, /INSERT INTO record_embeddings/);
  assert.match(queryText, /ON CONFLICT \(record_id\) DO UPDATE/);
  assert.deepEqual(queryValues, [
    "record-1",
    "Client: Ірина.",
    `[${embedding.join(",")}]`,
  ]);
});

test("delete removes the vector associated with the record id", async () => {
  // Arrange
  let queryText;
  let queryValues;
  const store = new VectorStore({
    async query(text, values) {
      queryText = text;
      queryValues = values;
      return { rows: [] };
    },
  });

  // Act
  await store.delete("record-1");

  // Assert
  assert.match(queryText, /DELETE FROM record_embeddings WHERE record_id = \$1/);
  assert.deepEqual(queryValues, ["record-1"]);
});

test("search orders results by cosine distance and uses the requested limit", async () => {
  // Arrange
  let queryText;
  let queryValues;
  const store = new VectorStore({
    async query(text, values) {
      queryText = text;
      queryValues = values;
      return {
        rows: [
          {
            record_id: "record-1",
            content: "Client: Ірина.",
            distance: "0.12",
          },
        ],
      };
    },
  });

  // Act
  const results = await store.search(embedding, 3);

  // Assert
  assert.match(queryText, /embedding <=> \$1::vector/);
  assert.match(queryText, /ORDER BY embedding <=> \$1::vector/);
  assert.deepEqual(queryValues, [`[${embedding.join(",")}]`, 3]);
  assert.deepEqual(results, [
    { recordId: "record-1", content: "Client: Ірина.", distance: 0.12 },
  ]);
});

test("replaceAll atomically clears and rebuilds the vector index", async () => {
  // Arrange
  const statements = [];
  const client = {
    async query(text, values = []) {
      statements.push({ text, values });
      return { rows: [] };
    },
    release() {
      statements.push({ text: "RELEASE", values: [] });
    },
  };
  const store = new VectorStore({
    async connect() {
      return client;
    },
  });

  // Act
  await store.replaceAll([
    { recordId: "record-1", content: "Client: Ірина.", embedding },
  ]);

  // Assert
  assert.equal(statements[0].text, "BEGIN");
  assert.match(statements[1].text, /DELETE FROM record_embeddings/);
  assert.match(statements[2].text, /INSERT INTO record_embeddings/);
  assert.equal(statements[3].text, "COMMIT");
  assert.equal(statements[4].text, "RELEASE");
});

test("upsert rejects embeddings with the wrong dimensions", async () => {
  // Arrange
  const store = new VectorStore({ query: async () => ({ rows: [] }) });

  // Act / Assert
  await assert.rejects(
    () => store.upsert("record-1", "Client: Ірина.", [0.1, 0.2]),
    /768 finite numbers/,
  );
});
