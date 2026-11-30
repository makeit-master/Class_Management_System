import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";

import { runSmokeChecks } from "./smoke-test.mjs";

async function fixture(t, replies) {
  const requests = [];
  const logs = [];
  const delays = [];
  const server = createServer((req, res) => {
    const reply = replies[requests.length] ?? [500, "Unexpected request"];
    requests.push({ path: req.url, bypass: req.headers["x-vercel-protection-bypass"] });
    if (reply === "reset") {
      req.socket.destroy();
      return;
    }
    const [status, body, headers] = reply;
    res.writeHead(status, headers).end(body);
  });
  server.listen(0, "127.0.0.1");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, "listening");
  const options = {
    mode: "web",
    preview: true,
    origin: `http://127.0.0.1:${server.address().port}`,
    bypassSecret: "test-bypass-secret",
    log: (message) => logs.push(message),
    sleep: async (ms) => { delays.push(ms); },
  };
  return { run: (overrides) => runSmokeChecks({ ...options, ...overrides }), requests, logs, delays };
}

const login = [200, '<div id="root"></div>'];
const ready = [200, '{"status":"ready"}'];
const unauthorized = [401, '{"success":false}'];
const missing = [404, "Not Found", { "x-vercel-error": "DEPLOYMENT_NOT_FOUND" }];

test("Preview recovers from edge startup and upstream failures without skipping assertions", async (t) => {
  const pending = [303, "Not Ready", {
    "x-vercel-error": "DEPLOYMENT_NOT_READY_REDIRECTING",
    location: "https://example.invalid/status",
  }];
  const f = await fixture(t, [missing, pending, login, [503, "unavailable"], ready, unauthorized]);
  await f.run();
  assert.deepEqual(f.requests.map(({ path }) => path), [
    "/login", "/login", "/login", "/api/health/ready", "/api/health/ready", "/api/auth/me",
  ]);
  assert.ok(f.requests.every(({ bypass }) => bypass === "test-bypass-secret"));
  assert.deepEqual(f.delays, [2000, 4000, 2000]);
  assert.match(f.logs[0], /\/login attempt=1\/4 status=404 DEPLOYMENT_NOT_FOUND; retrying$/);
  assert.match(f.logs[3], /\/api\/health\/ready attempt=1\/4 status=503 expected HTTP 200; retrying$/);
  assert.ok(f.logs.every((line) => !line.includes("test-bypass-secret")));
});

test("A persistent Vercel deployment 404 fails at the retry limit", async (t) => {
  const f = await fixture(t, [missing, missing, missing, missing]);
  await assert.rejects(f.run(), /Smoke check failed.*DEPLOYMENT_NOT_FOUND/);
  assert.deepEqual(f.delays, [2000, 4000, 8000]);
  assert.equal(f.requests.length, 4);
  assert.match(f.logs.at(-1), /attempt=4\/4 status=404 .*; failed$/);
});

test("A bare Preview 404 on the first two smoke endpoints can recover", async (t) => {
  const f = await fixture(t, [[404, "Not Found"], login, [404, "Not Found"], ready, unauthorized]);
  await f.run();
  assert.deepEqual(f.delays, [2000, 2000]);
  assert.match(f.logs[0], /\/login attempt=1\/4 status=404 unclassified Preview 404; retrying$/);
  assert.match(f.logs[2], /\/api\/health\/ready attempt=1\/4 status=404 unclassified Preview 404; retrying$/);
});

test("A persistent bare Preview 404 never passes the smoke check", async (t) => {
  const f = await fixture(t, Array.from({ length: 4 }, () => [404, "Not Found"]));
  await assert.rejects(f.run(), /unclassified Preview 404/);
  assert.deepEqual(f.delays, [2000, 4000, 8000]);
  assert.equal(f.requests.length, 4);
});

for (const { name, responses, overrides, reason } of [
  { name: "wrong frontend route", responses: [[404, "Not Found", { "x-vercel-error": "NOT_FOUND" }]], reason: /expected HTTP 200/ },
  { name: "non-preview deployment 404", responses: [missing], overrides: { preview: false }, reason: /expected HTTP 200/ },
  { name: "API readiness route returns JSON 404", responses: [login, [404, '{"success":false}', { "content-type": "application/json" }]], reason: /expected HTTP 200/ },
  { name: "auth route returns a bare 404", responses: [login, ready, [404, "Not Found"]], reason: /expected HTTP 401/ },
  { name: "preview protection blocks access", responses: [[403, "Forbidden"]], reason: /expected HTTP 200/ },
  { name: "frontend missing SPA markup", responses: [[200, "Wrong page"]], reason: /SPA markup/ },
  { name: "wrong API rewrite returns HTML", responses: [login, login], reason: /JSON status/ },
  { name: "invalid readiness payload", responses: [login, [200, '{"status":"unavailable"}']], reason: /JSON status/ },
  { name: "protection page returns auth HTTP 401", responses: [login, ready, [401, "Unauthorized"]], reason: /success=false/ },
  { name: "auth endpoint accepts unauthenticated callers", responses: [login, ready, [200, '{"success":true}']], reason: /expected HTTP 401/ },
]) {
  test(`${name} fails immediately`, async (t) => {
    const f = await fixture(t, responses);
    await assert.rejects(f.run(overrides), reason);
    assert.equal(f.requests.length, responses.length);
    assert.deepEqual(f.delays, []);
    assert.match(f.logs.at(-1), /attempt=1\/4 status=\d+ .*; failed$/);
  });
}

test("Direct API readiness retries a connection reset and never sends the bypass secret", async (t) => {
  const f = await fixture(t, ["reset", ready]);
  await f.run({ mode: "api" });
  assert.deepEqual(f.requests, Array.from({ length: 2 }, () => ({
    path: "/api/health/ready", bypass: undefined,
  })));
  assert.deepEqual(f.delays, [2000]);
  assert.match(f.logs[0], /attempt=1\/4 status=none request failed .*; retrying$/);
});
