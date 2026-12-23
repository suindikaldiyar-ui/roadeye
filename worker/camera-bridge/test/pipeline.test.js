import assert from "node:assert/strict";
import http from "node:http";
import { test } from "node:test";
import { Pipeline } from "../lib/pipeline.js";

test("кадр уходит в /api/analyze с Authorization: Bearer <WORKER_TOKEN>; 401 не повторяется", async () => {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    seen.push({ auth: req.headers.authorization, body: JSON.parse(body) });
    const ok = req.headers.authorization === "Bearer worker-token-123";
    res.writeHead(ok ? 200 : 401, { "Content-Type": "application/json" });
    res.end(JSON.stringify(ok ? { defects: [], saved: 0, provider: "gemini-2.5-flash" } : { error: "Нужен вход" }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}/api/analyze`;
  const frame = { t: Date.now(), jpeg: Buffer.from([0xff, 0xd8, 0xff, 0xd9]), lat: 51.23, lon: 51.37, speedKmh: 30 };

  try {
    const good = new Pipeline({ analyzeUrl: url, workerToken: "worker-token-123", minSpeedKmh: 5 });
    good.submit(frame);
    await good.drain();
    assert.equal(good.stats.sent, 1);
    assert.equal(seen[0].auth, "Bearer worker-token-123");
    assert.equal(seen[0].body.mimeType, "image/jpeg");

    const bad = new Pipeline({ analyzeUrl: url, workerToken: "wrong", minSpeedKmh: 5 });
    bad.submit(frame);
    await bad.drain();
    assert.equal(bad.stats.failed, 1);
    assert.equal(seen.length, 2, "401 — без повторов");
  } finally {
    server.close();
  }
});
