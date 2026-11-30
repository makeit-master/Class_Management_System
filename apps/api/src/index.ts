import { app } from "./app.js";
import { env } from "./config/env.js";
import { disconnectPrisma } from "./lib/prisma.js";

const host = env.nodeEnv === "production" ? "0.0.0.0" : "127.0.0.1";
const server = app.listen(env.port, host, () => {
  console.log(`API running at http://${host}:${env.port}`);
});

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}, shutting down...`);
  server.close(async () => {
    try {
      await disconnectPrisma();
    } catch {
      console.error("Prisma shutdown failed");
      process.exitCode = 1;
    }
  });
}
process.on("SIGINT", () => {
  void shutdown("SIGINT");
});
process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});
