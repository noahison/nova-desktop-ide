import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config";
export default mergeConfig(viteConfig, defineConfig({ test: { environment: "jsdom", environmentOptions: { jsdom: { url: `http://127.0.0.1:43123/${"a".repeat(64)}` } }, include: ["src/**/*.test.ts", "src/**/*.test.tsx"], setupFiles: ["src/test-setup.ts"] } }));
