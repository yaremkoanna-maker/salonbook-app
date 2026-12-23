const assert = require("node:assert/strict");
const { test } = require("node:test");
const { Ai2Error } = require("../src/ai2-error");
const { createAgentTools } = require("../src/agent-tools");
const {
  AGENT_TOOL_DEFINITIONS,
  MAX_ITERATIONS,
  runAgent,
} = require("../src/agent-service");

const settings = {
  ollamaEndpoint: "http://localhost:11434",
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

function toolResult(content, action) {
  return { content, action };
}

test("get_today and list_bookings use the requested date and output shape", async () => {
  // Arrange
  const bookings = new Map([
    [
      "booking-1",
      {
        Id: "booking-1",
        ClientName: "Ірина",
        ServiceName: "Стрижка",
        AppointmentAt: "2035-06-20T11:00:00.000Z",
      },
    ],
    [
      "booking-2",
      {
        Id: "booking-2",
        ClientName: "Олена",
        ServiceName: "Манікюр",
        AppointmentAt: "2035-06-21T11:00:00.000Z",
      },
    ],
  ]);
  const tools = createAgentTools({
    bookings,
    saveBooking: async () => {},
    now: () => new Date("2035-06-19T10:00:00.000Z"),
  });

  // Act
  const today = await tools.get_today();
  const listed = await tools.list_bookings({ date: "2035-06-20" });

  // Assert
  assert.equal(today.content, "2035-06-19");
  assert.equal(today.action, "get_today() -> 2035-06-19");
  assert.deepEqual(JSON.parse(listed.content), [
    {
      id: "booking-1",
      client: "Ірина",
      service: "Стрижка",
      date_time: "2035-06-20T11:00:00.000Z",
    },
  ]);
  assert.equal(listed.action, "list_bookings(2035-06-20) -> 1 записів");
});

test("create_booking validates fields, prevents conflicts, and persists valid bookings", async () => {
  // Arrange
  const bookings = new Map();
  const saved = [];
  const tools = createAgentTools({
    bookings,
    now: () => new Date("2035-06-19T10:00:00.000Z"),
    bookingFactory: (booking) => ({ Id: "created-1", ...booking }),
    saveBooking: async (booking) => {
      saved.push(booking);
      bookings.set(booking.Id, booking);
    },
  });

  // Act
  const created = await tools.create_booking({
    client: "  Ірина  ",
    service: " Стрижка ",
    date_time: "2035-06-20T11:00:00.000Z",
  });
  const conflict = await tools.create_booking({
    client: "Олена",
    service: "Манікюр",
    date_time: "2035-06-20T11:00:00.000Z",
  });

  // Assert
  assert.deepEqual(JSON.parse(created.content), {
    id: "created-1",
    client: "Ірина",
    service: "Стрижка",
    date_time: "2035-06-20T11:00:00.000Z",
  });
  assert.equal(saved.length, 1);
  assert.match(conflict.content, /час уже існує/);
});

test("create_booking returns errors for an empty client and a past appointment", async () => {
  // Arrange
  const saved = [];
  const tools = createAgentTools({
    bookings: new Map(),
    now: () => new Date("2035-06-19T10:00:00.000Z"),
    saveBooking: async (booking) => saved.push(booking),
  });

  // Act
  const emptyClient = await tools.create_booking({
    client: " ",
    service: "Стрижка",
    date_time: "2035-06-20T11:00:00.000Z",
  });
  const pastAppointment = await tools.create_booking({
    client: "Ірина",
    service: "Стрижка",
    date_time: "2035-06-18T11:00:00.000Z",
  });

  // Assert
  assert.match(emptyClient.content, /ClientName/);
  assert.match(pastAppointment.content, /не можуть бути в минулому/);
  assert.equal(saved.length, 0);
});

test("agent executes read and create tools and returns an action log", async () => {
  // Arrange
  const bookings = new Map();
  const tools = createAgentTools({
    bookings,
    now: () => new Date("2035-06-19T10:00:00.000Z"),
    bookingFactory: (booking) => ({ Id: "created-2", ...booking }),
    saveBooking: async (booking) => bookings.set(booking.Id, booking),
  });
  const calls = [
    {
      function: { name: "get_today", arguments: {} },
    },
    {
      function: {
        name: "list_bookings",
        arguments: { date: "2035-06-20" },
      },
    },
    {
      function: {
        name: "create_booking",
        arguments: {
          client: "Ірина",
          service: "Стрижка",
          date_time: "2035-06-20T11:00:00.000Z",
        },
      },
    },
  ];
  let requestCount = 0;
  const fetchImpl = async (_url, options) => {
    const request = JSON.parse(options.body);
    requestCount += 1;
    if (requestCount === 1) {
      assert.equal(request.options.num_predict, 500);
      assert.match(request.messages[1].content, /<user_request>/);
      assert.deepEqual(
        request.tools.map((tool) => tool.function.name),
        ["get_today", "list_bookings", "create_booking"],
      );
    }
    if (requestCount === 2) {
      assert.match(request.messages.at(-1).content, /<tool_result>/);
    }
    if (requestCount <= calls.length) {
      return ollamaResponse({
        message: { role: "assistant", content: "", tool_calls: [calls[requestCount - 1]] },
      });
    }
    return ollamaResponse({
      message: {
        role: "assistant",
        content: "Запис на стрижку створено на 20 червня о 11:00.",
      },
    });
  };

  // Act
  const result = await runAgent("Запиши Ірину на стрижку завтра об 11:00.", {
    tools,
    ...fakeDependencies(fetchImpl),
  });

  // Assert
  assert.equal(result.answer, "Запис на стрижку створено на 20 червня о 11:00.");
  assert.equal(result.actions.length, 3);
  assert.match(result.actions[0], /^get_today\(\) -> /);
  assert.match(result.actions[1], /^list_bookings\(2035-06-20\)/);
  assert.match(result.actions[2], /^create_booking\(/);
  assert.equal(bookings.size, 1);
  assert.equal(requestCount, 4);
});

test("agent does not expose a delete tool", () => {
  const toolNames = AGENT_TOOL_DEFINITIONS.map((tool) => tool.function.name);
  assert.deepEqual(toolNames, ["get_today", "list_bookings", "create_booking"]);
  assert.equal(toolNames.some((name) => name.includes("delete")), false);
});

test("agent stops after five iterations", async () => {
  // Arrange
  let requestCount = 0;
  let toolCount = 0;
  const tools = {
    get_today: async () => {
      toolCount += 1;
      return toolResult("2035-06-19", "get_today() -> 2035-06-19");
    },
  };
  const fetchImpl = async () => {
    requestCount += 1;
    return ollamaResponse({
      message: {
        role: "assistant",
        content: "",
        tool_calls: [{ function: { name: "get_today", arguments: {} } }],
      },
    });
  };

  // Act
  const result = await runAgent("Перевір записи.", {
    tools,
    ...fakeDependencies(fetchImpl),
  });

  // Assert
  assert.equal(MAX_ITERATIONS, 5);
  assert.equal(requestCount, 5);
  assert.equal(toolCount, 5);
  assert.match(result.answer, /ліміту 5 кроків/);
  assert.equal(result.actions.length, 5);
});

test("agent rejects an empty request without contacting Ollama", async () => {
  let requestCount = 0;

  await assert.rejects(
    () =>
      runAgent(" ", {
        tools: {},
        ...fakeDependencies(async () => {
          requestCount += 1;
          return ollamaResponse({});
        }),
      }),
    (error) => error instanceof Ai2Error && error.status === 400,
  );
  assert.equal(requestCount, 0);
});

test("agent reports malformed model responses as HTTP 502 errors", async () => {
  // Arrange / Act / Assert
  await assert.rejects(
    () =>
      runAgent("Перевір розклад.", {
        tools: {},
        ...fakeDependencies(async () => ollamaResponse({ message: null })),
      }),
    (error) => error instanceof Ai2Error && error.status === 502,
  );
});

test("agent maps Ollama and booking-index failures to 503", async () => {
  // Arrange
  const unavailableOllama = () => runAgent("Перевір записи.", {
    tools: {},
    ...fakeDependencies(async () => {
      throw new Error("connection refused");
    }),
  });
  const tools = createAgentTools({
    bookings: new Map(),
    saveBooking: async () => {
      throw new Error("database unavailable");
    },
  });
  const fetchImpl = async () =>
    ollamaResponse({
      message: {
        role: "assistant",
        content: "",
        tool_calls: [
          {
            function: {
              name: "create_booking",
              arguments: {
                client: "Ірина",
                service: "Стрижка",
                date_time: "2999-06-20T11:00:00.000Z",
              },
            },
          },
        ],
      },
    });

  // Act / Assert
  await assert.rejects(
    unavailableOllama,
    (error) => error instanceof Ai2Error && error.status === 503,
  );
  await assert.rejects(
    () =>
      runAgent("Запиши Ірину.", {
        tools,
        ...fakeDependencies(fetchImpl),
      }),
    (error) => error instanceof Ai2Error && error.status === 503,
  );
});
