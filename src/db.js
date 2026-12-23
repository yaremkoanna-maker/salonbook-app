const { Pool } = require("pg");
const config = require("./config");

const pool = new Pool({
  ...config.postgres,
  max: 10,
  connectionTimeoutMillis: 5000,
});

pool.on("error", (error) => {
  console.error("Неочікувана помилка з’єднання PostgreSQL:", error);
});

module.exports = pool;
