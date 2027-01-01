import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { describe, expect, it } from "vitest";
import { databaseConnectionString } from "../src/server/database-url";
import { databaseErrorReason } from "../src/server/database-error";

async function reasonFor(url: string): Promise<string> {
  const client = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseConnectionString(url) }), log: [] });
  try {
    await client.servicePackage.findMany();
    return "connected";
  } catch (error) {
    return databaseErrorReason(error);
  } finally {
    await client.$disconnect();
  }
}

describe("databaseErrorReason", () => {
  it("labels real Prisma connection failures", async () => {
    expect(await reasonFor("not-a-url")).toBe("database_url_invalid");
    expect(await reasonFor("")).toBe("database_url_missing");
    expect(await reasonFor("postgresql://u:secret@127.0.0.1:1/x")).toBe("database_unreachable");
  });

  it("never returns the original message", () => {
    expect(databaseErrorReason(new Error("postgresql://u:secret@host"))).toBe("database_error_unknown");
    expect(databaseErrorReason(new Error("Environment variable not found: DATABASE_URL."))).toBe("database_url_missing");
    expect(databaseErrorReason(new Error("FATAL: Tenant or user not found"))).toBe("database_user_unknown");
    expect(databaseErrorReason(new Error("Authentication failed against database server"))).toBe("database_password_rejected");
  });
});
