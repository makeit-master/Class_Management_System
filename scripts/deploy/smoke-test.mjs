import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const retryDelays = [2_000, 4_000, 8_000];
const retryableStatuses = new Set([408, 502, 503, 504]);
const retryableNetworkErrors = new Set([
  "EAI_AGAIN", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "UND_ERR_SOCKET",
  "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT",
]);

function vercelStartupError(response, retryUnclassified404) {
  const code = response.headers.get("x-vercel-error");
  if (response.status === 404 && code === "DEPLOYMENT_NOT_FOUND") return code;
  if (response.status === 303 && code === "DEPLOYMENT_NOT_READY_REDIRECTING") return code;
  const contentType = response.headers.get("content-type") ?? "";
  if (retryUnclassified404 && response.status === 404 && !code &&
      !/\bjson\b/i.test(contentType)) return "unclassified Preview 404";
}

async function check({ url, status, assertion, passes, headers, preview,
  retryUnclassified404 = false, log, sleep }) {
  const attempts = retryDelays.length + 1;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    let response;
    let reason;
    let retryable = false;
    try {
      response = await fetch(url, {
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(30_000),
      });
      if (response.status === status) {
        const body = await response.text();
        if (passes(body)) {
          log(`${url} attempt=${attempt}/${attempts} status=${status} passed`);
          return;
        }
        reason = assertion;
      } else {
        const startupError = preview && vercelStartupError(response, retryUnclassified404);
        retryable = Boolean(startupError) || retryableStatuses.has(response.status);
        reason = startupError || `expected HTTP ${status}`;
        await response.body?.cancel();
      }
    } catch (error) {
      const code = error.cause?.code;
      retryable = error.name === "TimeoutError" || retryableNetworkErrors.has(code);
      reason = error.name === "TimeoutError" ? "request timed out" :
        `request failed (${retryableNetworkErrors.has(code) ? code : error.name})`;
    }

    const retry = retryable && attempt < attempts;
    log(`${url} attempt=${attempt}/${attempts} status=${response?.status ?? "none"} ${reason}; ${retry ? "retrying" : "failed"}`);
    if (!retry) throw new Error(`Smoke check failed for ${url}: ${reason}`);
    await sleep(retryDelays[attempt - 1]);
  }
}

function jsonMatches(body, predicate) {
  try {
    return predicate(JSON.parse(body));
  } catch {
    return false;
  }
}

export async function runSmokeChecks({ mode, origin, preview = false, bypassSecret,
  log = console.log, sleep = delay }) {
  if (mode !== "api" && mode !== "web") throw new Error("Expected smoke mode api or web");
  const headers = mode === "web" && bypassSecret ?
    { "x-vercel-protection-bypass": bypassSecret } : {};
  const options = { headers, preview: mode === "web" && preview, log, sleep };

  if (mode === "web") {
    await check({ ...options, url: new URL("/login", origin), status: 200,
      retryUnclassified404: true,
      assertion: 'expected SPA markup containing id="root"',
      passes: (body) => body.includes('id="root"'),
    });
  }

  await check({ ...options, url: new URL("/api/health/ready", origin), status: 200,
    retryUnclassified404: true,
    assertion: 'expected JSON status "ready"',
    passes: (body) => jsonMatches(body, (data) => data?.status === "ready"),
  });

  if (mode === "web") {
    await check({ ...options, url: new URL("/api/auth/me", origin), status: 401,
      assertion: "expected JSON success=false",
      passes: (body) => jsonMatches(body, (data) => data?.success === false),
    });
  }
}

function httpsOrigin(value, variable) {
  const origin = URL.canParse(value) ? new URL(value) : null;
  if (!origin || origin.protocol !== "https:" || origin.username || origin.password ||
      origin.pathname !== "/" || origin.search || origin.hash) {
    throw new Error(`${variable} must be an HTTPS origin without credentials or path`);
  }
  return origin;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const mode = process.argv[2];
    const { TARGET, VERCEL_AUTOMATION_BYPASS_SECRET } = process.env;
    if (mode === "web" && !["preview", "staging", "production"].includes(TARGET)) {
      throw new Error("TARGET must be preview, staging, or production");
    }
    const preview = TARGET === "preview";
    const variable = mode === "api" ? "API_ORIGIN" : preview ? "DEPLOYED_WEB_URL" : "WEB_ORIGIN";
    const origin = httpsOrigin(process.env[variable], variable);
    if (mode === "web" && preview && !origin.hostname.endsWith(".vercel.app")) {
      throw new Error("DEPLOYED_WEB_URL must be on vercel.app");
    }
    await runSmokeChecks({ mode, origin, preview, bypassSecret: VERCEL_AUTOMATION_BYPASS_SECRET });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
