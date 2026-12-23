const apiBase = process.env.BEAUTYSLOT_URL || "http://localhost:3000";
const demoBookings = [
  { ClientName: "Ірина", ServiceName: "Стрижка", days: 1, hour: 11 },
  { ClientName: "Марія", ServiceName: "Манікюр", days: 1, hour: 15 },
  { ClientName: "Олена", ServiceName: "Фарбування волосся", days: 2, hour: 10 },
  { ClientName: "Софія", ServiceName: "Педикюр", days: 3, hour: 12 },
  { ClientName: "Ірина", ServiceName: "Манікюр", days: 4, hour: 14 },
  { ClientName: "Катерина", ServiceName: "Масаж обличчя", days: 4, hour: 16 },
  { ClientName: "Наталія", ServiceName: "Чистка обличчя", days: 5, hour: 10 },
  { ClientName: "Анна", ServiceName: "Корекція брів", days: 6, hour: 11 },
  { ClientName: "Ірина", ServiceName: "Фарбування волосся", days: 7, hour: 15 },
  { ClientName: "Дарина", ServiceName: "Макіяж", days: 8, hour: 14 },
  { ClientName: "Юлія", ServiceName: "Ламінування вій", days: 10, hour: 12 },
  { ClientName: "Вікторія", ServiceName: "Укладка", days: 12, hour: 9 },
];

function appointmentAt(days, hour) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  date.setHours(hour, 0, 0, 0);
  return date.toISOString();
}

async function request(path, options) {
  const response = await fetch(`${apiBase}${path}`, options);
  const result = response.status === 204 ? null : await response.json();
  if (!response.ok) {
    throw new Error(result?.error || `Запит завершився з HTTP ${response.status}.`);
  }
  return result;
}

async function seedDemoBookings() {
  for (const booking of demoBookings) {
    await request("/api/bookings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ClientName: booking.ClientName,
        ServiceName: booking.ServiceName,
        AppointmentAt: appointmentAt(booking.days, booking.hour),
      }),
    });
  }

  const result = await request("/api/ai/reindex", { method: "POST" });
  console.log(`Додано ${demoBookings.length} демо-записів; індексовано ${result.reindexed}.`);
}

seedDemoBookings().catch((error) => {
  console.error("Не вдалося додати демо-записи:", error.message);
  process.exitCode = 1;
});
