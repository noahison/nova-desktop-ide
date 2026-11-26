import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
const dir = path.dirname(fileURLToPath(import.meta.url));
export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
  resolve: { alias: [
    { find: "@", replacement: path.resolve(dir, "src") },
    { find: /^lucide-react$/, replacement: path.resolve(dir, "src/lib/lucide-react.tsx") },
    { find: "lucide-react-upstream", replacement: path.resolve(dir, "node_modules/lucide-react") },
    { find: /^recharts$/, replacement: path.resolve(dir, "src/lib/recharts.tsx") },
    { find: "recharts-upstream", replacement: path.resolve(dir, "node_modules/recharts") }
  ] }
});
