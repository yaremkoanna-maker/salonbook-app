const form = document.querySelector("#booking-form");
const list = document.querySelector("#booking-list");
const emptyState = document.querySelector("#empty-state");
const message = document.querySelector("#message");
const submitButton = document.querySelector("#submit-button");
const cancelEditButton = document.querySelector("#cancel-edit");
const appointmentInput = form.elements.AppointmentAt;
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
    throw new Error(result.error || "Не вдалося виконати запит.");
  }
  return result;
}

function resetForm() {
  form.reset();
  editingId = null;
  submitButton.textContent = "Додати запис";
  cancelEditButton.hidden = true;
  appointmentInput.min = toLocalDateTime(new Date().toISOString());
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
  appointmentInput.value = toLocalDateTime(booking.AppointmentAt);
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
    await request(`/api/bookings/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    setMessage("Запис видалено.");
    await loadBookings();
  } catch (error) {
    setMessage(error.message);
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  setMessage();

  const appointmentTimestamp = Date.parse(appointmentInput.value);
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
    await request(path, {
      method: wasEditing ? "PUT" : "POST",
      body: JSON.stringify(booking),
    });
    resetForm();
    setMessage(wasEditing ? "Запис оновлено." : "Запис додано.");
    await loadBookings();
  } catch (error) {
    setMessage(error.message);
  }
});

cancelEditButton.addEventListener("click", resetForm);
appointmentInput.min = toLocalDateTime(new Date().toISOString());
loadBookings().catch((error) => setMessage(error.message));
