import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "./prisma/schema.prisma",
  migrations: { path: "./prisma/migrations", seed: "tsx prisma/seed.ts" },
  // Migrations need the direct connection. Empty is fine for `prisma generate` during a build.
  datasource: { url: process.env.DIRECT_URL || process.env.DATABASE_URL || "" },
});
