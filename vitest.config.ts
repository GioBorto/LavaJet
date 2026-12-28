import { defineConfig } from "vitest/config";

// foundation/ and supabase/functions/ are Deno suites: run them with `npm run test:foundation`.
export default defineConfig({
  test: { include: ["tests/**/*.test.ts"] },
});
