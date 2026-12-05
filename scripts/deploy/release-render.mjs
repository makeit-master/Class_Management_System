import { setTimeout as delay } from "node:timers/promises";

const { RENDER_API_KEY, RENDER_SERVICE_ID, GITHUB_SHA } = process.env;
if (!RENDER_API_KEY || !/^srv-[a-z0-9]+$/.test(RENDER_SERVICE_ID ?? "") ||
    !/^[0-9a-f]{40}$/.test(GITHUB_SHA ?? "")) {
  throw new Error("Render release credentials or commit SHA are missing");
}

const deploys = `https://api.render.com/v1/services/${RENDER_SERVICE_ID}/deploys`;
const headers = {
  authorization: `Bearer ${RENDER_API_KEY}`,
  "content-type": "application/json",
};
async function request(url, options) {
  const response = await fetch(url, {
    ...options, headers, redirect: "error", signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`Render API returned HTTP ${response.status}`);
  const body = await response.text();
  if (!body.trim() && options?.method === "POST" && response.status === 202) return null;
  if (!body.trim()) throw new Error(`Render API returned an empty HTTP ${response.status} response`);
  return JSON.parse(body);
}

const createdAfter = new Date(Date.now() - 30_000).toISOString();
let deploy = await request(deploys, {
  method: "POST",
  body: JSON.stringify({ commitId: GITHUB_SHA }),
});
if (deploy === null) {
  console.log("Render accepted the release. Waiting for the queued deployment to appear.");
  const query = new URLSearchParams({ createdAfter, limit: "20" });
  for (let attempt = 0; attempt < 12; attempt++) {
    const results = await request(`${deploys}?${query}`);
    deploy = results.find(({ deploy: candidate }) => candidate?.commit?.id === GITHUB_SHA)?.deploy;
    if (deploy) break;
    if (attempt < 11) await delay(5_000);
  }
}
if (!/^dep-[a-z0-9]+$/.test(deploy?.id ?? "")) {
  throw new Error("Render did not return a deploy ID for the tested commit");
}
console.log(`Waiting for Render deployment ${deploy.id}`);
const active = new Set(["created", "build_in_progress", "pre_deploy_in_progress", "update_in_progress"]);
for (let attempt = 0; attempt < 90; attempt++) {
  const result = await request(`${deploys}/${deploy.id}`);
  if (result.status === "live") {
    if (result.commit?.id !== GITHUB_SHA) throw new Error("Render deployed a different commit");
    process.exit(0);
  }
  if (!active.has(result.status)) throw new Error("Render deployment did not become live");
  await delay(10_000);
}
throw new Error("Timed out waiting for Render deployment");
