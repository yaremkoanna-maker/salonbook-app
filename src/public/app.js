const form = document.querySelector("#booking-form");
const list = document.querySelector("#booking-list");
const emptyState = document.querySelector("#empty-state");
const message = document.querySelector("#message");
const aiMessageInput = document.querySelector("#client-message");
const aiStatus = document.querySelector("#ai-status");
const aiButton = document.querySelector("#parse-ai1");
const aiLoading = document.querySelector("#ai-loading");
const ai2Question = document.querySelector("#ai2-question");
const ai2Button = document.querySelector("#ask-ai2");
const ai2Loading = document.querySelector("#ai2-loading");
const ai2Status = document.querySelector("#ai2-status");
const ai2Answer = document.querySelector("#ai2-answer");
const ai2AnswerText = document.querySelector("#ai2-answer-text");
const ai2Sources = document.querySelector("#ai2-sources");
const reindexButton = document.querySelector("#reindex-records");
const reindexLoading = document.querySelector("#reindex-loading");
const agentRequest = document.querySelector("#agent-request");
const agentButton = document.querySelector("#run-agent");
const agentLoading = document.querySelector("#agent-loading");
const agentStatus = document.querySelector("#agent-status");
const agentResult = document.querySelector("#agent-result");
const agentAnswer = document.querySelector("#agent-answer");
const agentActions = document.querySelector("#agent-actions");
const submitButton = document.querySelector("#submit-button");
const cancelEditButton = document.querySelector("#cancel-edit");
const appointmentDateInput = form.elements.AppointmentDate;
const appointmentTimeInput = form.elements.AppointmentTime;
let editingId = null;

function toLocalDateTime(value) {
  const date = new Date(value);
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}

function setMessage(text = "") {
  message.textContent = text;
}

async function request(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...options.headers,
    },
  });
  const result = response.status === 204 ? null : await response.json();
  if (!response.ok) {
    const isAiRequest = path.startsWith("/api/ai/");
    if (response.status === 429 && isAiRequest) {
      throw new Error("Забагато запитів, спробуйте за хвилину.");
    }
    if (response.status === 503 && isAiRequest) {
      throw new Error("AI-функція тимчасово недоступна, решта застосунку працює.");
    }
    throw new Error(result.error || "Не вдалося виконати запит.");
  }

  const indexWarning =
    response.headers.get("X-BeautySlot-Index-Warning") === "unavailable";
  return indexWarning
    ? { ...(result && typeof result === "object" ? result : {}), indexWarning }
    : result;
}

function resetForm() {
  form.reset();
  editingId = null;
  submitButton.textContent = "Додати запис";
  cancelEditButton.hidden = true;
  appointmentDateInput.min = toLocalDateTime(new Date().toISOString()).slice(0, 10);
}

function renderBookings(bookings) {
  list.replaceChildren();
  emptyState.hidden = bookings.length > 0;

  for (const booking of bookings) {
    const item = document.createElement("li");
    item.className = "booking-item";

    const details = document.createElement("div");
    details.className = "booking-details";
    const client = document.createElement("strong");
    client.textContent = booking.ClientName;
    const service = document.createElement("span");
    service.textContent = booking.ServiceName || "Послугу не вказано";
    const appointment = document.createElement("span");
    appointment.textContent = new Intl.DateTimeFormat("uk-UA", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(booking.AppointmentAt));
    details.append(client, service, appointment);

    const actions = document.createElement("div");
    actions.className = "booking-actions";
    const editButton = document.createElement("button");
    editButton.className = "secondary";
    editButton.type = "button";
    editButton.textContent = "Редагувати";
    editButton.addEventListener("click", () => startEditing(booking));
    const deleteButton = document.createElement("button");
    deleteButton.className = "danger";
    deleteButton.type = "button";
    deleteButton.textContent = "Видалити";
    deleteButton.addEventListener("click", () => deleteBooking(booking.Id));
    actions.append(editButton, deleteButton);

    item.append(details, actions);
    list.append(item);
  }
}

async function loadBookings() {
  const bookings = await request("/api/bookings");
  renderBookings(bookings);
}

function startEditing(booking) {
  editingId = booking.Id;
  form.elements.ClientName.value = booking.ClientName;
  form.elements.ServiceName.value = booking.ServiceName;
  const appointment = toLocalDateTime(booking.AppointmentAt);
  appointmentDateInput.value = appointment.slice(0, 10);
  appointmentTimeInput.value = appointment.slice(11, 16);
  submitButton.textContent = "Зберегти зміни";
  cancelEditButton.hidden = false;
  setMessage();
  form.elements.ClientName.focus();
}

async function deleteBooking(id) {
  if (!window.confirm("Видалити цей запис?")) {
    return;
  }

  try {
    const result = await request(`/api/bookings/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    setMessage(
      result?.indexWarning
        ? "Запис видалено, але AI-індекс тимчасово не оновився."
        : "Запис видалено.",
    );
    await loadBookings();
  } catch (error) {
    setMessage(error.message);
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  setMessage();

  const appointmentTimestamp = Date.parse(
    `${appointmentDateInput.value}T${appointmentTimeInput.value}`,
  );
  if (!Number.isFinite(appointmentTimestamp)) {
    setMessage("Вкажіть коректні дату й час запису.");
    return;
  }

  const booking = {
    ClientName: form.elements.ClientName.value,
    ServiceName: form.elements.ServiceName.value,
    AppointmentAt: new Date(appointmentTimestamp).toISOString(),
  };
  const wasEditing = editingId !== null;
  const path = wasEditing
    ? `/api/bookings/${encodeURIComponent(editingId)}`
    : "/api/bookings";

  try {
    const result = await request(path, {
      method: wasEditing ? "PUT" : "POST",
      body: JSON.stringify(booking),
    });
    resetForm();
    setMessage(
      result?.indexWarning
        ? "Запис збережено, але AI-індекс тимчасово не оновився."
        : wasEditing
          ? "Запис оновлено."
          : "Запис додано.",
    );
    await loadBookings();
  } catch (error) {
    setMessage(error.message);
  }
});

aiButton.addEventListener("click", async () => {
  aiStatus.textContent = "";
  if (!aiMessageInput.value.trim()) {
    aiStatus.textContent = "Введіть повідомлення клієнта.";
    return;
  }

  aiButton.disabled = true;
  aiLoading.hidden = false;
  aiStatus.textContent = "Аналізую повідомлення…";

  try {
    const result = await request("/api/ai/parse-booking", {
      method: "POST",
      body: JSON.stringify({ message: aiMessageInput.value }),
    });
    if (result.service) {
      form.elements.ServiceName.value = result.service;
    }
    if (result.date) {
      appointmentDateInput.value = result.date;
    }
    if (result.time) {
      appointmentTimeInput.value = result.time;
    }

    aiStatus.textContent =
      result.service && result.date && result.time
        ? "Дані розпізнано. Перевірте їх перед збереженням."
        : "Розпізнано частково. Перевірте й заповніть відсутні поля.";
  } catch (error) {
    aiStatus.textContent = error.message;
  } finally {
    aiLoading.hidden = true;
    aiButton.disabled = false;
  }
});

ai2Button.addEventListener("click", async () => {
  ai2Status.textContent = "";
  ai2Answer.hidden = true;
  if (!ai2Question.value.trim()) {
    ai2Status.textContent = "Введіть запитання про записи.";
    return;
  }

  ai2Button.disabled = true;
  ai2Loading.hidden = false;
  ai2Status.textContent = "Шукаю записи та формую відповідь…";
  try {
    const result = await request("/api/ai/ask", {
      method: "POST",
      body: JSON.stringify({ question: ai2Question.value }),
    });
    ai2AnswerText.textContent = result.answer;
    ai2Sources.replaceChildren();
    if (result.sources.length === 0) {
      const source = document.createElement("li");
      source.textContent = "Джерел не знайдено.";
      ai2Sources.append(source);
    } else {
      result.sources.forEach((source, index) => {
        const item = document.createElement("li");
        item.textContent = `[${index + 1}] ${source.content}`;
        ai2Sources.append(item);
      });
    }
    ai2Answer.hidden = false;
    ai2Status.textContent = "";
  } catch (error) {
    ai2Status.textContent = error.message;
  } finally {
    ai2Loading.hidden = true;
    ai2Button.disabled = false;
  }
});

reindexButton.addEventListener("click", async () => {
  ai2Status.textContent = "";
  reindexButton.disabled = true;
  reindexLoading.hidden = false;
  ai2Status.textContent = "Переіндексую записи…";
  try {
    const result = await request("/api/ai/reindex", { method: "POST" });
    ai2Status.textContent = `Переіндексовано записів: ${result.reindexed}.`;
  } catch (error) {
    ai2Status.textContent = error.message;
  } finally {
    reindexLoading.hidden = true;
    reindexButton.disabled = false;
  }
});

agentButton.addEventListener("click", async () => {
  agentStatus.textContent = "";
  agentResult.hidden = true;
  if (!agentRequest.value.trim()) {
    agentStatus.textContent = "Введіть запит для AI-асистента.";
    return;
  }

  agentButton.disabled = true;
  agentLoading.hidden = false;
  agentStatus.textContent = "Асистент виконує запит…";
  try {
    const result = await request("/api/ai/agent", {
      method: "POST",
      body: JSON.stringify({ text: agentRequest.value }),
    });
    agentAnswer.textContent = result.answer;
    agentActions.replaceChildren();
    if (result.actions.length === 0) {
      const item = document.createElement("li");
      item.textContent = "Інструменти не викликалися.";
      agentActions.append(item);
    } else {
      for (const action of result.actions) {
        const item = document.createElement("li");
        item.textContent = action;
        agentActions.append(item);
      }
    }
    agentResult.hidden = false;
    agentStatus.textContent = "Оновлюю список записів…";
    await loadBookings();
    agentStatus.textContent = "Запит виконано.";
  } catch (error) {
    agentStatus.textContent = error.message;
  } finally {
    agentLoading.hidden = true;
    agentButton.disabled = false;
  }
});

cancelEditButton.addEventListener("click", resetForm);
appointmentDateInput.min = toLocalDateTime(new Date().toISOString()).slice(0, 10);
loadBookings().catch((error) => setMessage(error.message));
