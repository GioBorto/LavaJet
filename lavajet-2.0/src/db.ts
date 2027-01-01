import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client.js";
import { databaseConnectionString } from "./server/database-url.js";

declare global {
  var __prisma: PrismaClient | undefined;
}

export const prisma = globalThis.__prisma
  ?? new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseConnectionString() }) });

if (process.env.NODE_ENV !== "production") globalThis.__prisma = prisma;
