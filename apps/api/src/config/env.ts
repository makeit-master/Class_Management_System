import "dotenv/config";

const rawPort = process.env.PORT ?? "3000";
const port = Number(rawPort);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535");
}

const nodeEnv = process.env.NODE_ENV ?? "development";
const databaseUrl = process.env.DATABASE_URL || process.env.DIRECT_URL || "";
const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS ?? "0");
if (!Number.isSafeInteger(trustProxyHops) || trustProxyHops < 0) {
  throw new Error("TRUST_PROXY_HOPS must be a nonnegative integer");
}
if (nodeEnv === "production") {
  const runtimeUrl = process.env.DATABASE_URL ?? "";
  if (
    !URL.canParse(runtimeUrl) ||
    !["postgres:", "postgresql:"].includes(new URL(runtimeUrl).protocol)
  ) {
    throw new Error("Production requires a PostgreSQL DATABASE_URL");
  }
}

export const env = {
  port,
  nodeEnv,
  databaseUrl,
  trustProxyHops,
  authJwtSecret: process.env.AUTH_JWT_SECRET || "",
};
