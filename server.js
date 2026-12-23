// Запуск сайта на своём сервере (Plesk, Passenger): «Application Startup File» — server.js.
// Перед первым запуском и после каждого обновления: npm install, затем npm run build.
const { createServer } = require("node:http");
const next = require("next");

process.env.NODE_ENV = "production";
process.chdir(__dirname);

const port = Number(process.env.PORT) || 3000;
const app = next({ dev: false, dir: __dirname, port });
const handle = app.getRequestHandler();

app
  .prepare()
  .then(() => {
    createServer((req, res) => handle(req, res)).listen(port, () => {
      console.log(`RoadEye запущен, порт ${port}`);
    });
  })
  .catch((err) => {
    console.error("RoadEye не запустился:", err);
    process.exit(1);
  });
