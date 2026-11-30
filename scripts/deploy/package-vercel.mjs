import { cp, mkdir, readFile, writeFile } from "node:fs/promises";

const configuredOrigin = process.env.API_ORIGIN ?? "";
const origin = URL.canParse(configuredOrigin) ? new URL(configuredOrigin) : null;
if (!origin || origin.protocol !== "https:" || origin.username || origin.password ||
    origin.pathname !== "/" || origin.search || origin.hash) {
  throw new Error("API_ORIGIN must be an HTTPS origin without credentials or path");
}

const output = ".vercel/output";
await readFile("apps/web/dist/index.html");
await mkdir(output, { recursive: true });
await cp("apps/web/dist", `${output}/static`, { recursive: true });
await writeFile(`${output}/config.json`, JSON.stringify({
  version: 3,
  routes: [
    { src: "^/api(/.*)?$", dest: `${origin.origin}/api$1` },
    { handle: "filesystem" },
    { src: "^/.*$", dest: "/index.html" },
  ],
}, null, 2));
