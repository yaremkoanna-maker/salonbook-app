const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  createBooking,
  sortBookings,
  validateBooking,
} = require("../src/booking");

const referenceTime = Date.parse("2035-01-01T12:00:00.000Z");

test("validateBooking normalizes valid booking fields", () => {
  // Arrange
  const input = {
    ClientName: "  Олена  ",
    ServiceName: "  Стрижка  ",
    AppointmentAt: "2035-01-01T12:30:00.000Z",
  };

  // Act
  const result = validateBooking(input, referenceTime);

  // Assert
  assert.deepEqual(result, {
    ClientName: "Олена",
    ServiceName: "Стрижка",
    AppointmentAt: "2035-01-01T12:30:00.000Z",
  });
});

test("createBooking assigns an Id to valid booking data", () => {
  // Arrange
  const input = {
    ClientName: "Ірина",
    ServiceName: "Манікюр",
    AppointmentAt: "2035-01-01T13:00:00.000Z",
  };

  // Act
  const result = createBooking(input);

  // Assert
  assert.match(result.Id, /^[0-9a-f-]{36}$/i);
  assert.equal(result.ClientName, "Ірина");
});

test("validateBooking rejects an empty client name", () => {
  // Arrange
  const input = {
    ClientName: "   ",
    AppointmentAt: "2035-01-01T12:30:00.000Z",
  };

  // Act
  const validate = () => validateBooking(input, referenceTime);

  // Assert
  assert.throws(validate, /ClientName.*обов’язковим/);
});

test("validateBooking rejects an appointment one minute before now", () => {
  // Arrange
  const appointmentTime = new Date(referenceTime - 60_000).toISOString();
  const input = {
    ClientName: "Олена",
    AppointmentAt: appointmentTime,
  };

  // Act
  const validate = () => validateBooking(input, referenceTime);

  // Assert
  assert.throws(validate, /не можуть бути в минулому/);
});

test("validateBooking rejects impossible calendar dates", () => {
  // Arrange
  const input = {
    ClientName: "Олена",
    AppointmentAt: "2035-02-31T12:30:00.000Z",
  };

  // Act
  const validate = () => validateBooking(input, referenceTime);

  // Assert
  assert.throws(validate, /коректні дату й час/);
});

test("sortBookings places the nearest appointment first", () => {
  // Arrange
  const later = {
    Id: "later",
    AppointmentAt: "2035-01-01T13:00:00.000Z",
  };
  const earlier = {
    Id: "earlier",
    AppointmentAt: "2035-01-01T12:30:00.000Z",
  };
  const bookings = [later, earlier];

  // Act
  const result = sortBookings(bookings);

  // Assert
  assert.deepEqual(result, [earlier, later]);
  assert.deepEqual(bookings, [later, earlier]);
});
