import { AuditedPrismaPg } from "./audit-adapter.js";
import { PrismaClient } from "../../generated/prisma/client.js";
import { env } from "../config/env.js";

let client: PrismaClient | undefined;

export function getPrisma(): PrismaClient {
  if (!env.databaseUrl) {
    throw new Error("Missing DATABASE_URL or DIRECT_URL in apps/api/.env");
  }
  if (!client) {
    const adapter = new AuditedPrismaPg({
      connectionString: env.databaseUrl,
      connectionTimeoutMillis: 5_000,
      max: 5,
    });
    client = new PrismaClient({ adapter });
  }
  return client;
}

export async function disconnectPrisma(): Promise<void> {
  if (client) {
    await client.$disconnect();
    client = undefined;
  }
}
