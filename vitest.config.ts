import { defineConfig } from "vitest/config"
import path from "node:path"

// Gate tests: deterministic, local, free, no network, no database.
// Run with `npm test`. Keep them under 2s so they can sit in a pre-commit hook.
export default defineConfig({
    test: {
        environment: "node",
        include: ["lib/**/*.test.ts", "app/**/*.test.ts"],
    },
    resolve: {
        alias: {
            "@": path.resolve(__dirname, "./"),
        },
    },
})
