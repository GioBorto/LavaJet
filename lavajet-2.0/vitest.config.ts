import { defineConfig } from "vitest/config";

// Separate from vite.config.ts: the tests call the server code directly, without the Start plugins.
export default defineConfig({ test: { include: ["tests/**/*.test.ts"] } });
