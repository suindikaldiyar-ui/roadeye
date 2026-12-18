// OAuth и --check против локального мок-сервера API.

import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { runCheck } from "../lib/check.js";
import { CityPointApi, TokenManager } from "../lib/citypoint.js";
import { Budget } from "../lib/http.js";
import { readJson } from "../lib/state.js";

const SECRET = "client-secret-value";
const PASSWORD = "account-password";
const enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (payload) => `${enc({ alg: "none", typ: "JWT" })}.${enc(payload)}.c2lnbmF0dXJl`;

async function mockApi({ clientCredentials = "deny" } = {}) {
  const log = { grants: [], paths: [] };
  let refreshSeq = 0;
  let validRefresh = null;
  const rejectOnce = new Set();

  const issue = (res, n) => {
    validRefresh = `refresh-${++refreshSeq}`;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({ token_type: "Bearer", expires_in: 300, access_token: jwt({ user_id: 42, n }), refresh_token: validRefresh })
    );
  };

  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const url = new URL(req.url, "http://x");
    log.paths.push(url.pathname);

    if (url.pathname === "/v2.1/oauth/token") {
      const p = new URLSearchParams(body);
      log.grants.push(p.get("grant_type"));
      const ok = p.get("client_secret") === SECRET;
      if (ok && p.get("grant_type") === "password" && p.get("password") === PASSWORD) return issue(res, log.grants.length);
      if (ok && p.get("grant_type") === "refresh_token" && p.get("refresh_token") === validRefresh) {
        return issue(res, log.grants.length);
      }
      if (ok && p.get("grant_type") === "client_credentials" && clientCredentials === "allow") {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ token_type: "Bearer", expires_in: 300, access_token: jwt({ user_id: 42 }) }));
      }
      res.writeHead(401, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: "invalid_client", message: "Client authentication failed" }));
    }

    const auth = req.headers.authorization ?? "";
    if (!auth.startsWith("Bearer ") || rejectOnce.delete(auth)) {
      res.writeHead(401);
      return res.end();
    }
    const json = (data) => {
      res.writeHead(200, { "Content-Type": "application/vnd.api+json" });
      res.end(JSON.stringify({ data }));
    };
    if (url.pathname === "/v2.1/user/42/cars/states") {
      return json([
        { type: "carState", id: "101", attributes: { Lat: 51.23, Lon: 51.37, Velocity: 0, LastPacketDate: "2026-12-18T10:00:00Z" } },
        // машина без регистратора: videoChannels → 404
        { type: "carState", id: "102", attributes: { Lat: 51.2, Lon: 51.3, Velocity: 12 } },
      ]);
    }
    // видео-методы живут только под /api/v2.1 — проверяем подсказку про префикс
    if (url.pathname === "/api/v2.1/user/42/videoRecorders") {
      return json([{ type: "VideoRecorderDevice", id: "7", attributes: { SerialNumber: "SN-001" } }]);
    }
    if (url.pathname === "/api/v2.1/user/42/cars/101/videoChannels") {
      return json([
        { type: "VideoChannel", id: "1", attributes: { Name: "Дорога", Number: 1 } },
        { type: "VideoChannel", id: "2", attributes: { Name: "Салон", Number: 2 } },
      ]);
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { baseUrl: `http://127.0.0.1:${server.address().port}`, log, rejectOnce, close: () => server.close() };
}

function config(baseUrl, overrides = {}) {
  return {
    api: {
      baseUrl,
      clientId: "17",
      clientSecret: SECRET,
      username: "fleet",
      password: PASSWORD,
      dataPrefix: "/v2.1",
      videoPrefix: "/v2.1", // намеренно неверный — --check должен найти /api/v2.1
      dailyLimit: 500,
      dailyReserve: 0,
    },
    vehicleId: "",
    channel: "",
    velocityUnit: "kmh",
    stateDir: mkdtempSync(path.join(os.tmpdir(), "bridge-test-")),
    ...overrides,
  };
}

/** Перехват console.log/error на время fn */
async function capture(fn) {
  const lines = [];
  const orig = [console.log, console.error];
  console.log = console.error = (...a) => lines.push(a.join(" "));
  try {
    return { result: await fn(), out: lines.join("\n") };
  } finally {
    [console.log, console.error] = orig;
  }
}

test("password → refresh_token; новая пара сохраняется; на 401 — один повтор со свежим токеном", async () => {
  const srv = await mockApi();
  try {
    const cfg = config(srv.baseUrl);
    const budget = new Budget({ stateDir: cfg.stateDir, dailyLimit: 500 });
    const auth = new TokenManager(cfg, budget);
    const api = new CityPointApi(cfg, budget, auth);

    await api.carsStates();
    assert.deepEqual(srv.log.grants, ["password"]);
    assert.equal(readJson(cfg.stateDir, "auth.json", {}).refreshToken, "refresh-1");

    srv.rejectOnce.add(`Bearer ${auth.accessToken}`);
    await api.carsStates();
    assert.deepEqual(srv.log.grants, ["password", "refresh_token"]);
    assert.equal(readJson(cfg.stateDir, "auth.json", {}).refreshToken, "refresh-2");

    // перезапуск процесса: вход по сохранённому refresh_token, без пароля
    const auth2 = new TokenManager(cfg, budget);
    await new CityPointApi(cfg, budget, auth2).carsStates();
    assert.deepEqual(srv.log.grants, ["password", "refresh_token", "refresh_token"]);
  } finally {
    srv.close();
  }
});

test("--check: client_credentials отклонён → одна попытка, код 1, секреты не в выводе", async () => {
  const srv = await mockApi({ clientCredentials: "deny" });
  try {
    const { result, out } = await capture(() => runCheck(config(srv.baseUrl), { grant: "client_credentials" }));
    assert.equal(result, 1);
    assert.deepEqual(srv.log.grants, ["client_credentials"]);
    assert.match(out, /HTTP 401: invalid_client: Client authentication failed/);
    assert.ok(!out.includes(SECRET));
  } finally {
    srv.close();
  }
});

test("--check: токен получен → ТС, регистраторы, каналы; подсказка по префиксу; токен не в выводе", async () => {
  const srv = await mockApi({ clientCredentials: "allow" });
  try {
    const cfg = config(srv.baseUrl, { vehicleId: "101", channel: "1" });
    const { result, out } = await capture(() => runCheck(cfg, { grant: "client_credentials" }));
    assert.equal(result, 0, out);
    assert.match(out, /ТС 101: Lat 51.23, Lon 51.37, Velocity 0, LastPacketDate .*← VEHICLE_ID/);
    assert.match(out, /регистратор 7: SerialNumber SN-001/);
    assert.match(out, /\[id 1, Number 1, «Дорога» ← CHANNEL\] \[id 2, Number 2, «Салон»\]/);
    assert.match(out, /ТС 102: нет регистратора \/ каналов \(404\)/);
    // подсказка про префикс — один раз, и 404 машины без регистратора не сбивает подтверждённый префикс
    assert.equal(out.match(/CITYPOINT_VIDEO_PREFIX=\/api\/v2\.1/g)?.length, 1);
    assert.equal(srv.log.paths.filter((p) => p.endsWith("/cars/102/videoChannels")).length, 1);
    assert.ok(!out.includes(SECRET) && !/eyJ/.test(out), "секрет или токен попал в вывод");
  } finally {
    srv.close();
  }
});
