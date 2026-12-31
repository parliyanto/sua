import { readFileSync } from "node:fs";
import { defineConfig } from "vite";

const proxy = { "/api": "http://127.0.0.1:3001" };

// `vite preview` memakai header keamanan yang sama dengan Vercel. Bedanya hanya
// ws: untuk LiveKit lokal, yang tidak memakai TLS.
const headers = Object.fromEntries(
  JSON.parse(readFileSync("vercel.json", "utf8")).headers[0].headers.map((h) => [
    h.key,
    h.value.replace("wss:", "wss: ws: http:"),
  ]),
);

export default defineConfig({
  server: { port: 5173, strictPort: true, proxy, watch: { ignored: ["**/target/**", "**/.local/**"] } },
  preview: { port: 4173, strictPort: true, proxy, headers },
});
