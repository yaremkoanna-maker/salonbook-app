const { app } = require("./app");

const port = process.env.PORT || 3000;
const server = app.listen(port, () => {
  console.log(`BeautySlot доступний за адресою http://localhost:${port}`);
});

server.on("error", (error) => {
  console.error("Не вдалося запустити сервер:", error);
  process.exitCode = 1;
});
