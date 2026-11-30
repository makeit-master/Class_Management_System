import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";

test("SEC-10: the default proxy policy keeps login attempts in the socket IP bucket", async (t) => {
  process.env.TRUST_PROXY_HOPS = "0";
  const { app } = await import("../app.js");
  const server = app.listen(0, "127.0.0.1");
  t.after(
    () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  );
  await once(server, "listening");

  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}/api/auth/login`;

  function attempt(claimedIp?: string) {
    const headers = new Headers({ "Content-Type": "application/json" });
    if (claimedIp) {
      headers.set("X-Forwarded-For", claimedIp);
      headers.set("Forwarded", `for=${claimedIp}`);
      headers.set("X-Real-IP", claimedIp);
    }
    // Invalid input reaches the real limiter without using Prisma or bcrypt.
    return fetch(url, { method: "POST", headers, body: "{}" });
  }

  for (let index = 0; index < 10; index++) {
    // Model two users behind the same TCP peer with different forwarded IPs.
    const claimedIp = index === 0 ? undefined : `198.51.100.${1 + (index % 2)}`;
    const response = await attempt(claimedIp);
    assert.equal(response.status, 400, `Login attempt ${index + 1}`);
    await response.body?.cancel();
  }

  const blocked = await attempt("203.0.113.1");
  assert.equal(blocked.status, 429);
  const body = await blocked.json();
  assert.equal(body.success, false);
  assert.equal(body.error?.code, "RATE_LIMITED");
  assert.ok(blocked.headers.has("ratelimit"));
});
