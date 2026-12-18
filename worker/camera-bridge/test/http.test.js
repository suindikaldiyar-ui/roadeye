import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { isoSeconds, rfc3986 } from "../lib/citypoint.js";
import { Budget, DailyLimitError, apiFetch } from "../lib/http.js";

const tmp = () => mkdtempSync(path.join(os.tmpdir(), "bridge-test-"));

/** Локальный сервер, отвечающий по очереди статусами из списка */
async function serverWith(statuses) {
  let hits = 0;
  const server = http.createServer((req, res) => {
    const status = statuses[Math.min(hits++, statuses.length - 1)];
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${server.address().port}/x`, hits: () => hits, close: () => server.close() };
}

test("суточный лимит с запасом", async () => {
  const budget = new Budget({ stateDir: tmp(), dailyLimit: 3, reserve: 1 });
  await budget.take();
  await budget.take();
  assert.equal(budget.usedToday(), 2);
  await assert.rejects(budget.take(), DailyLimitError);
});

test("счётчик общий для всех экземпляров с одним STATE_DIR", async () => {
  const dir = tmp();
  await new Budget({ stateDir: dir, dailyLimit: 10 }).take();
  await new Budget({ stateDir: dir, dailyLimit: 10 }).take();
  assert.equal(new Budget({ stateDir: dir, dailyLimit: 10 }).usedToday(), 2);
});

test("429 → пауза и повтор; каждая попытка идёт в счётчик", async () => {
  const srv = await serverWith([429, 200]);
  const budget = new Budget({ stateDir: tmp(), dailyLimit: 100 });
  try {
    const res = await apiFetch(budget, srv.url);
    assert.equal(res.status, 200);
    assert.equal(srv.hits(), 2);
    assert.equal(budget.usedToday(), 2);
  } finally {
    srv.close();
  }
});

test("400 и retry:false не повторяются", async () => {
  const srv = await serverWith([400, 500, 200]);
  const budget = new Budget({ stateDir: tmp(), dailyLimit: 100 });
  try {
    assert.equal((await apiFetch(budget, srv.url)).status, 400);
    assert.equal((await apiFetch(budget, srv.url, { retry: false })).status, 500);
    assert.equal(srv.hits(), 2);
  } finally {
    srv.close();
  }
});

test("фильтр истории кодируется по RFC 3986", () => {
  const since = isoSeconds(new Date("2021-10-01T22:52:24.123Z"));
  assert.equal(since, "2021-10-01T22:52:24Z");
  assert.equal(rfc3986("filter[histState]"), "filter%5BhistState%5D");
  assert.equal(rfc3986(`gte(RecordDate,${since})`), "gte%28RecordDate%2C2021-10-01T22%3A52%3A24Z%29");
});
