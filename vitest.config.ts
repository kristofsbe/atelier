import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    // Each integration file can launch several local Chrome processes and project servers.
    maxWorkers: 1,
    include: ["test/**/*.test.ts"],
  },
})
