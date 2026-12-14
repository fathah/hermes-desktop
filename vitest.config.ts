import { isBuiltin } from "node:module";
import { resolve } from "path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@renderer": resolve(__dirname, "src/renderer/src"),
      "@shared": resolve(__dirname, "src/shared"),
    },
  },
  test: {
    // Node 22.12 needs the flag for the session fixtures to import node:sqlite.
    execArgv:
      !isBuiltin("node:sqlite") &&
      process.allowedNodeEnvironmentFlags.has("--experimental-sqlite")
        ? ["--experimental-sqlite"]
        : [],
    environment: "jsdom",
    globals: true,
    passWithNoTests: true,
    setupFiles: ["./src/renderer/src/test/setup.ts"],
    include: ["src/**/*.test.ts", "src/**/*.test.tsx", "tests/**/*.test.ts"],
  },
});
