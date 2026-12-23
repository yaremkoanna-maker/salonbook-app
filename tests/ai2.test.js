const assert = require("node:assert/strict");
const { test } = require("node:test");
const { Ai2Error } = require("../src/ai2-error");
const { createEmbedding } = require("../src/embedding-service");
const { answerQuestion, chatWithContext } = require("../src/embedding-rag");

const embedding = new Array(768).fill(0.125);
const settings = {
  ollamaEndpoint: "http://localhost:11434",
  embeddingModel: "embeddinggemma:latest",
  chatModel: "qwen3:4b-instruct",
  timeoutMs: 120_000,
};

function fakeDependencies(fetchImpl) {
  return { fetchImpl, settings };
}

function ollamaResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

test("createEmbedding requests a 768-dimensional embedding from Ollama", async () => {
  // Arrange
  let requestUrl;
  let requestBody;
  const fetchImpl = async (url, options) => {
    requestUrl = url;
    requestBody = JSON.parse(options.body);
    return ollamaResponse({ embeddings: [embedding] });
  };

  // Act
  const result = await createEmbedding(
    "Client: Ірина. Service: Стрижка.",
    fakeDependencies(fetchImpl),
  );

  // Assert
  assert.equal(requestUrl, "http://localhost:11434/api/embed");
  assert.deepEqual(requestBody, {
    model: "embeddinggemma:latest",
    input: "Client: Ірина. Service: Стрижка.",
  });
  assert.equal(result.length, 768);
});

test("createEmbedding reports unavailable Ollama", async () => {
  // Arrange
  const fetchImpl = async () => {
    throw new Error("connection refused");
  };

  // Act / Assert
  await assert.rejects(
    () => createEmbedding("question", fakeDependencies(fetchImpl)),
    (error) => error instanceof Ai2Error && error.status === 503,
  );
});

test("createEmbedding rejects a malformed embedding response", async () => {
  // Arrange
  const fetchImpl = async () => ollamaResponse({ embeddings: [[0.1, 0.2]] });

  // Act / Assert
  await assert.rejects(
    () => createEmbedding("question", fakeDependencies(fetchImpl)),
    (error) => error instanceof Ai2Error && error.status === 502,
  );
});

test("answerQuestion returns retrieved records as numbered sources", async () => {
  // Arrange
  let requestedTopK;
  let receivedContext;
  const vectorStore = {
    async search(vector, k) {
      assert.equal(vector, embedding);
      requestedTopK = k;
      return [
        {
          recordId: "booking-1",
          content: "Client: Ірина. Service: Стрижка. DateTime: 2035-01-02T14:30:00.",
          distance: 0.1,
        },
      ];
    },
  };
  const chatService = async (question, context) => {
    assert.equal(question, "Коли наступний запис Ірини?");
    receivedContext = context;
    return "Наступний запис Ірини — 2 січня о 14:30 [1].";
  };

  // Act
  const result = await answerQuestion("Коли наступний запис Ірини?", {
    embeddingService: async () => embedding,
    vectorStore,
    chatService,
  });

  // Assert
  assert.equal(requestedTopK, 3);
  assert.match(receivedContext, /\n\[1\] Client: Ірина\./);
  assert.equal(result.answer, "Наступний запис Ірини — 2 січня о 14:30 [1].");
  assert.deepEqual(result.sources, [
    {
      recordId: "booking-1",
      content: "Client: Ірина. Service: Стрижка. DateTime: 2035-01-02T14:30:00.",
    },
  ]);
});

test("answerQuestion sorts sources chronologically and numbers them consistently", async () => {
  // Arrange
  let receivedContext;
  const vectorStore = {
    async search() {
      return [
        {
          recordId: "later",
          content: "Client: Ірина. Service: Фарбування. DateTime: 2035-01-03T13:00:00.000Z.",
        },
        {
          recordId: "nearest",
          content: "Client: Ірина. Service: Стрижка. DateTime: 2035-01-01T09:00:00.000Z.",
        },
        {
          recordId: "middle",
          content: "Client: Ірина. Service: Манікюр. DateTime: 2035-01-02T12:00:00.000Z.",
        },
      ];
    },
  };
  const chatService = async (question, context) => {
    receivedContext = context;
    return "Найближчий запис — на стрижку [1].";
  };

  // Act
  const result = await answerQuestion("Коли наступний запис Ірини?", {
    embeddingService: async () => embedding,
    vectorStore,
    chatService,
  });

  // Assert
  assert.deepEqual(
    result.sources.map((source) => source.recordId),
    ["nearest", "middle", "later"],
  );
  assert.match(receivedContext, /^CURRENT_DATETIME: .*Z \(UTC\)\n/);
  assert.match(receivedContext, /\[1\] Client: Ірина\. Service: Стрижка\./);
  assert.match(receivedContext, /\[2\] Client: Ірина\. Service: Манікюр\./);
  assert.match(receivedContext, /\[3\] Client: Ірина\. Service: Фарбування\./);
  assert.equal(result.answer, "Найближчий запис — на стрижку [1].");
});

test("answerQuestion answers honestly when the vector search has no records", async () => {
  // Arrange
  let chatCalled = false;
  const vectorStore = { async search() { return []; } };
  const chatService = async () => {
    chatCalled = true;
    return "Вигадана відповідь";
  };

  // Act
  const result = await answerQuestion("Коли наступний запис?", {
    embeddingService: async () => embedding,
    vectorStore,
    chatService,
  });

  // Assert
  assert.equal(chatCalled, false);
  assert.match(result.answer, /немає даних для відповіді/);
  assert.deepEqual(result.sources, []);
});

test("answerQuestion returns 400 for an empty question", async () => {
  // Arrange
  let embeddingCalled = false;

  // Act / Assert
  await assert.rejects(
    () =>
      answerQuestion("  ", {
        embeddingService: async () => {
          embeddingCalled = true;
          return embedding;
        },
        vectorStore: { async search() { return []; } },
      }),
    (error) => error instanceof Ai2Error && error.status === 400,
  );
  assert.equal(embeddingCalled, false);
});

test("answerQuestion maps PostgreSQL search errors to a 503", async () => {
  // Arrange
  const vectorStore = {
    async search() {
      throw new Error("database unavailable");
    },
  };

  // Act / Assert
  await assert.rejects(
    () =>
      answerQuestion("Коли наступний запис?", {
        embeddingService: async () => embedding,
        vectorStore,
      }),
    (error) => error instanceof Ai2Error && error.status === 503,
  );
});

test("chatWithContext loads the RAG prompt and uses the configured chat model", async () => {
  // Arrange
  let requestBody;
  const fetchImpl = async (url, options) => {
    requestBody = JSON.parse(options.body);
    return ollamaResponse({ message: { content: "Запис о 14:30 [1]." } });
  };

  // Act
  const answer = await chatWithContext(
    "Коли запис?",
    "[1] Client: Ірина. Service: Стрижка.",
    fakeDependencies(fetchImpl),
  );

  // Assert
  assert.equal(requestBody.model, "qwen3:4b-instruct");
  assert.equal(requestBody.options.temperature, 0.2);
  assert.equal(requestBody.options.num_predict, 500);
  assert.match(requestBody.messages[0].content, /ТІЛЬКИ факти/);
  assert.match(requestBody.messages[0].content, /найранішу майбутню дату/);
  assert.match(requestBody.messages[1].content, /<question>/);
  assert.match(requestBody.messages[1].content, /<context>/);
  assert.match(requestBody.messages[1].content, /\[1\] Client: Ірина/);
  assert.equal(answer, "Запис о 14:30 [1].");
});
