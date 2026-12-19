// local/start.mjs — `npm run local`
//
// Runs the whole app on this machine with no external services: creates .env
// on first run, starts a project-local Postgres (data in .pgdata/), applies
// migrations, seeds login users, then starts Next.js on 127.0.0.1 only.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import EmbeddedPostgres from "embedded-postgres";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(root);

const DB_PORT = 54329;
const APP_PORT = process.env.PORT ?? "3000";
const random = (bytes) => crypto.randomBytes(bytes).toString("hex");

if (!fs.existsSync(".env")) {
  fs.writeFileSync(
    ".env",
    [
      `DATABASE_URL="postgresql://postgres:${random(16)}@127.0.0.1:${DB_PORT}/siege"`,
      `SESSION_SECRET="${random(32)}"`,
      `# Free key from https://console.groq.com/keys. Restart after changing it.`,
      `GROQ_API_KEY=""`,
      `SEED_ADMIN_PASSWORD="${random(8)}"`,
      "",
    ].join("\n")
  );
  console.log("Created .env");
}
process.loadEnvFile(".env");

const dbUrl = new URL(process.env.DATABASE_URL);
let pg = null;

// Only manage Postgres when .env points at the local one.
if (dbUrl.hostname === "127.0.0.1" && dbUrl.port === String(DB_PORT)) {
  const databaseDir = path.join(root, ".pgdata");
  pg = new EmbeddedPostgres({
    databaseDir,
    port: DB_PORT,
    user: dbUrl.username,
    password: dbUrl.password,
    authMethod: "scram-sha-256",
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
    // io_method=sync: no I/O worker processes, which can outlive a force-killed
    // server on Windows and keep the port busy.
    postgresFlags: ["-c", "listen_addresses=127.0.0.1", "-c", "io_method=sync"],
    onLog: () => {},
  });
  if (!fs.existsSync(path.join(databaseDir, "PG_VERSION"))) await pg.initialise();
  await pg.start();

  const dbName = dbUrl.pathname.slice(1);
  const client = pg.getPgClient("postgres", "127.0.0.1");
  await client.connect();
  const { rowCount } = await client.query(
    "SELECT 1 FROM pg_database WHERE datname = $1",
    [dbName]
  );
  if (!rowCount) await client.query(`CREATE DATABASE ${client.escapeIdentifier(dbName)}`);
  await client.end();
  console.log(`Postgres ready on 127.0.0.1:${DB_PORT}`);
}

function run(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`${args[0]} exited with ${code}`))
    );
  });
}

// Auto-scan: ask the app to scan every asset with AUTO-SCAN on.
process.env.CRON_SECRET ||= random(32);
const scanMinutes = Number(process.env.AUTO_SCAN_MINUTES) || 15;
setInterval(async () => {
  try {
    const res = await fetch(`http://127.0.0.1:${APP_PORT}/api/cron/scan-assets`, {
      headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
    });
    console.log("Auto-scan:", res.status, await res.text());
  } catch (err) {
    console.error("Auto-scan failed:", err.message);
  }
}, scanMinutes * 60_000);

let exitCode = 0;
try {
  if (pg) {
    await run(["node_modules/prisma/build/index.js", "migrate", "deploy"]);
    await run(["local/seed.mjs"]);
  }
  await run(["node_modules/next/dist/bin/next", "dev", "-H", "127.0.0.1", "-p", APP_PORT]);
} catch (err) {
  console.error(err);
  exitCode = 1;
}
await pg?.stop();
process.exit(exitCode);
