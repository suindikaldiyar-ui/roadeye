import assert from "node:assert/strict";
import { test } from "node:test";
import { addSecret, redact } from "../lib/log.js";

test("redact: зарегистрированные значения", () => {
  addSecret("super-secret-42");
  addSecret("https://video.example/stream/abc123?x=1", "https://video.example/…");
  assert.equal(redact("secret=super-secret-42!"), "secret=***!");
  assert.equal(redact("url https://video.example/stream/abc123?x=1 end"), "url https://video.example/… end");
});

test("redact: Bearer, JWT, query, JSON и form-urlencoded", () => {
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJ1c2VyX2lkIjo0Mn0.c2lnbmF0dXJl";
  assert.equal(redact("Authorization: Bearer abc.def-ghi"), "Authorization: Bearer ***");
  assert.equal(redact(`token ${jwt}`), "token ***jwt***");
  assert.equal(redact("https://h/v?token=abc&x=1"), "https://h/v?token=***&x=1");
  assert.equal(redact('{"access_token":"abc","refresh_token":"def"}'), '{"access_token":"***","refresh_token":"***"}');
  assert.equal(redact("grant_type=password&password=p%40ss&client_secret=s1"), "grant_type=password&password=***&client_secret=***");
});
