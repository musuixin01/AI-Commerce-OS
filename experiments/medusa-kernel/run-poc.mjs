import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

// The container is intentionally ephemeral; do not use the product's database.
const name = "ai-commerce-poc-" + randomBytes(5).toString("hex");
const password = randomBytes(24).toString("hex");
let started = false;
function docker(...args) {
  return spawnSync("docker", args, { encoding: "utf8", timeout: 60000 });
}
try {
  const run = docker(
    "run", "--rm", "-d", "--name", name,
    "--label", "ai-commerce-os.poc=true",
    "-e", "POSTGRES_PASSWORD=" + password,
    "-p", "127.0.0.1::5432", "pgvector/pgvector:pg17"
  );
  if (run.status !== 0) throw Error("Docker start failed: " + run.stderr);
  started = true;
  const mapped = docker("port", name, "5432/tcp");
  const port = mapped.stdout.trim().split(":").pop();
  if (!/^\d+$/.test(port)) throw Error("No isolated PostgreSQL port");

  let ready = false;
  for (let i = 0; i < 40; i++) {
    if (docker("exec", name, "pg_isready", "-U", "postgres").status === 0) {
      ready = true;
      break;
    }
    await sleep(1000);
  }
  if (!ready) throw Error("POC database did not become healthy");

  const test = spawnSync(
    process.execPath,
    ["node_modules/tsx/dist/cli.mjs", "src/poc.ts"],
    {
      cwd: process.cwd(),
      encoding: "utf8",
      timeout: 360000,
      env: {
        ...process.env,
        DATABASE_URL: "",
        POC_DATABASE_URL: `postgresql://postgres:${password}@127.0.0.1:${port}/postgres`,
        NODE_ENV: "test",
      },
    }
  );
  if (test.stdout) process.stdout.write(test.stdout);
  if (test.stderr) {
    const lines = test.stderr.trim().split(/\r?\n/);
    process.stderr.write("[poc] vendor stderr (first 24 lines):\n" + lines.slice(0, 24).join("\n") + "\n");
    if (lines.length > 24) process.stderr.write("[poc] remaining vendor stderr lines: " + (lines.length - 24) + "\n");
  }
  if (test.error) throw test.error;
  if (test.status !== 0) throw Error("Medusa POC exited " + test.status);
} finally {
  if (started) {
    const stop = docker("stop", "-t", "3", name);
    if (stop.status === 0) console.log("[poc] Ephemeral PostgreSQL removed");
    else console.warn("[poc] Container cleanup requires manual review:", name);
  }
}
