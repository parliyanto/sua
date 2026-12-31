// Menjalankan semuanya di laptop: database, server video, API Rust, dan web.
// Bagian yang sudah diisi di .env memakai layanan online tersebut.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const preview = process.argv.includes("--preview");
if (existsSync(".env")) process.loadEnvFile(".env");
const env = { ...process.env };
const children = [];
let db, dbServer, stopping = false;

async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const c of children) c.kill();
  await dbServer?.stop().catch(() => {});
  await db?.close().catch(() => {});
  process.exit(code);
}
process.on("SIGINT", () => stop());
process.on("SIGTERM", () => stop());

function run(name, cmd, args) {
  const c = spawn(cmd, args, { env, stdio: ["ignore", "inherit", "inherit"] });
  children.push(c);
  c.on("error", (e) => { console.error(`${name}: ${e.message}`); stop(1); });
  c.on("exit", (code) => { if (!stopping) { console.error(`${name} berhenti (kode ${code}).`); stop(1); } });
}

const LK = {
  version: "1.14.1",
  sha256: "e97e314cde8907ed0a99aebca43f569f9e1ddb0a04e995c37bd04c4acf202734",
};
async function livekitBinary() {
  if (process.platform !== "win32") return "livekit-server"; // macOS: brew install livekit
  const dir = join(".local", "livekit"), exe = join(dir, "livekit-server.exe");
  if (existsSync(exe)) return exe;
  console.log("Mengunduh server video LiveKit (sekali saja)…");
  mkdirSync(dir, { recursive: true });
  const res = await fetch(`https://github.com/livekit/livekit/releases/download/v${LK.version}/livekit_${LK.version}_windows_amd64.zip`);
  if (!res.ok) throw new Error(`Unduhan LiveKit gagal (${res.status})`);
  const zip = Buffer.from(await res.arrayBuffer());
  if (createHash("sha256").update(zip).digest("hex") !== LK.sha256) throw new Error("Unduhan LiveKit rusak, coba lagi");
  const file = join(dir, "livekit.zip");
  writeFileSync(file, zip);
  const tar = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
  const r = spawnSync(tar, ["-xf", "livekit.zip"], { cwd: dir, stdio: "inherit" });
  rmSync(file);
  if (r.status !== 0) throw new Error("Gagal mengekstrak LiveKit");
  return exe;
}

try {
  if (!env.DATABASE_URL) {
    const { PGlite } = await import("@electric-sql/pglite");
    const { PGLiteSocketServer } = await import("@electric-sql/pglite-socket");
    mkdirSync(".local", { recursive: true });
    db = await PGlite.create(join(".local", "db"));
    dbServer = new PGLiteSocketServer({ db, port: 5433, host: "127.0.0.1" });
    await dbServer.start();
    env.DATABASE_URL = "postgres://postgres:postgres@127.0.0.1:5433/postgres?sslmode=disable";
    env.DB_MAX_CONNECTIONS = "1";
    env.DB_SHARED_SESSION = "1";
  }
  if (!env.LIVEKIT_URL) {
    env.LIVEKIT_URL = "ws://127.0.0.1:7880";
    env.LIVEKIT_API_KEY = "devkey";
    env.LIVEKIT_API_SECRET = "secret";
    run("LiveKit", await livekitBinary(), ["--dev", "--bind", "127.0.0.1", "--node-ip", "127.0.0.1"]);
  }
  run("API", "cargo", ["run", "-j", "4", "--bin", "local"]);
  // Kompilasi pertama bisa beberapa menit; web baru dibuka setelah API menjawab
  while (!(await fetch("http://127.0.0.1:3001/api/health").catch(() => null))?.ok) {
    await new Promise((r) => setTimeout(r, 500));
  }
  run("Web", process.execPath, [join("node_modules", "vite", "bin", "vite.js"), ...(preview ? ["preview"] : [])]);
} catch (e) {
  console.error(e.message);
  await stop(1);
}
