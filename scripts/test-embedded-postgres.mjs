/**
 * Docker-free, Windows-only integration harness. It uses the already installed
 * PostgreSQL 17 binaries, never installs software or alters the Docker daemon.
 * The reusable isolated cluster, temp files, and log stay under this project's
 * gitignored .local directory on D:. Tests create their own commerce_test_* DBs.
 */
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  statfsSync,
  writeFileSync,
} from "node:fs";
import { unlink } from "node:fs/promises";
import net from "node:net";
import { resolve, join } from "node:path";

const mode = process.argv[2] ?? "unit";
if (!["unit", "e2e"].includes(mode)) throw new Error("EXPECTED_UNIT_OR_E2E");
if (process.platform !== "win32" || !/^D:\\/i.test(process.cwd()))
  throw new Error("EMBEDDED_PG_REQUIRES_WINDOWS_PROJECT_ON_D");
if (process.env.NODE_ENV === "production")
  throw new Error("EMBEDDED_PG_REFUSES_PRODUCTION");
const free = statfsSync(process.cwd());
if (free.bavail * free.bsize < 3 * 1024 ** 3)
  throw new Error("EMBEDDED_PG_INSUFFICIENT_PROJECT_DRIVE_SPACE");

const base = resolve(".local", "embedded-postgres-17-test");
const markerPath = join(base, ".owned-by-ai-commerce-os-test");
const dataDir = join(base, "data");
const tempDir = join(base, "temp");
const logFile = join(base, "postgres.log");
const authFile = join(base, ".connection.json");
const passwordFile = join(tempDir, ".initdb-password");
const binary = resolve(
  "node_modules/@embedded-postgres/windows-x64/native/bin",
);
const initdb = join(binary, "initdb.exe");
const pgctl = join(binary, "pg_ctl.exe");
const marker = "AI Commerce OS isolated test-only PostgreSQL 17 cluster v1";
if (existsSync(base)) {
  if (
    lstatSync(base).isSymbolicLink() ||
    !existsSync(markerPath) ||
    readFileSync(markerPath, "utf8") !== marker
  )
    throw new Error("EMBEDDED_PG_EXISTING_DIR_NOT_OWNED");
} else {
  mkdirSync(base, { recursive: false });
  writeFileSync(markerPath, marker, { flag: "wx" });
}
for (const dir of [tempDir]) mkdirSync(dir, { recursive: true });
if (existsSync(dataDir) && lstatSync(dataDir).isSymbolicLink())
  throw new Error("EMBEDDED_PG_DATA_SYMLINK_REFUSED");

const env = {
  ...process.env,
  TEMP: tempDir,
  TMP: tempDir,
  TMPDIR: tempDir,
  PGOPTIONS: "",
  NODE_ENV: "development",
  COMMERCE_TEST_MODE: "",
  OPENAI_API_KEY: "",
  AI_IMAGE_MODEL: "",
  AI_MODEL: "",
  COMMERCE_E2E_COMPILED_API: mode === "e2e" ? "1" : "",
  COMMERCE_E2E_BUILT_WEB: mode === "e2e" ? "1" : "",
};
delete env.PGHOST;
delete env.PGPORT;
delete env.PGUSER;
delete env.PGPASSWORD;
let auth;
if (existsSync(authFile)) {
  auth = JSON.parse(readFileSync(authFile, "utf8"));
  if (
    auth.user !== "commerce_isolated_test" ||
    !/^[a-f0-9]{64}$/.test(auth.password)
  )
    throw new Error("EMBEDDED_PG_AUTH_FILE_UNRECOGNIZED");
} else {
  if (existsSync(join(dataDir, "PG_VERSION")))
    throw new Error("EMBEDDED_PG_PASSWORD_MISSING_FOR_EXISTING_CLUSTER");
  auth = {
    user: "commerce_isolated_test",
    password: randomBytes(32).toString("hex"),
  };
  writeFileSync(authFile, JSON.stringify(auth), { flag: "wx", mode: 0o600 });
}

function command(file, args, opts = {}) {
  const { echo = false, timeoutMs = 180_000, stdin = "ignore" } = opts;
  return new Promise((resolveCommand, reject) => {
    const child = spawn(file, args, {
      cwd: process.cwd(),
      env,
      stdio: [stdin, echo ? "inherit" : "pipe", echo ? "inherit" : "pipe"],
      windowsHide: true,
      shell: false,
    });
    let output = "";
    if (!echo) {
      child.stdout?.on("data", (data) => {
        output = (output + data).slice(-8000);
      });
      child.stderr?.on("data", (data) => {
        output = (output + data).slice(-8000);
      });
    }
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("exit", (code, signal) => {
      clearTimeout(timer);
      resolveCommand({ code, signal, output, timedOut });
    });
  });
}

const testDatabase = new URL("postgresql://127.0.0.1/postgres");
testDatabase.username = auth.user;
testDatabase.password = auth.password;
async function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => resolvePort(address.port));
    });
  });
}
let started = false;
try {
  if (!existsSync(join(dataDir, "PG_VERSION"))) {
    if (existsSync(dataDir)) {
      throw new Error("EMBEDDED_PG_UNINITIALIZED_DIR_EXISTS_REFUSE_OVERWRITE");
    }
    writeFileSync(passwordFile, auth.password + "\n", {
      flag: "wx",
      mode: 0o600,
    });
    try {
      console.log(
        "Embedded PostgreSQL 17: initialising reusable test-only D-drive cluster",
      );
      const initialized = await command(initdb, [
        "-D",
        dataDir,
        "--auth=scram-sha-256",
        "--username=" + auth.user,
        "--pwfile=" + passwordFile,
        "--encoding=UTF8",
        "--no-instructions",
      ]);
      if (initialized.code !== 0) {
        console.error(initialized.output.slice(-1400));
        throw new Error("EMBEDDED_PG_INITDB_FAILED");
      }
    } finally {
      await unlink(passwordFile).catch(() => undefined);
    }
  }
  const status = await command(pgctl, ["-D", dataDir, "status"]);
  if (status.code === 0)
    throw new Error("EMBEDDED_PG_CLUSTER_ALREADY_RUNNING_REFUSE_TAKEOVER");

  const port = await freePort();
  const startedResult = await command(
    pgctl,
    [
      "-D",
      dataDir,
      "-l",
      logFile,
      "-o",
      "-c listen_addresses=127.0.0.1 -p " + port,
      "-w",
      "-t",
      "30",
      "start",
    ],
    { timeoutMs: 45_000 },
  );
  if (startedResult.code !== 0)
    throw new Error(
      "EMBEDDED_PG_START_FAILED: " + startedResult.output.slice(-800),
    );
  started = true;
  testDatabase.port = String(port);
  env.DATABASE_URL = testDatabase.toString();

  // Confirm this is OUR cluster before the standard test-runner provisions a DB.
  const { Pool } = await import("pg");
  const validation = new Pool({
    connectionString: env.DATABASE_URL,
    connectionTimeoutMillis: 3000,
  });
  try {
    const info = await validation.query("SHOW data_directory");
    const actual = resolve(info.rows[0].data_directory).toLowerCase();
    if (actual !== resolve(dataDir).toLowerCase())
      throw new Error("EMBEDDED_PG_CLUSTER_IDENTITY_MISMATCH");
    const listenSetting = await validation.query("SHOW listen_addresses");
    if (listenSetting.rows[0].listen_addresses !== "127.0.0.1")
      throw new Error("EMBEDDED_PG_LISTEN_CONFIG_MISMATCH");
    const listen = await validation.query(
      "SELECT inet_server_addr()::text AS address",
    );
    const address = listen.rows[0].address;
    if (
      !["127.0.0.1", "::ffff:127.0.0.1"].includes(String(address).split("/")[0])
    )
      throw new Error("EMBEDDED_PG_LISTEN_ADDRESS_MISMATCH:" + String(address));
  } finally {
    await validation.end();
  }
  console.log("Embedded PostgreSQL 17 test-only instance verified on loopback");
  const result = await command(
    process.execPath,
    [
      "node_modules/tsx/dist/cli.mjs",
      "scripts/test-runner.ts",
      mode,
      ...process.argv.slice(3),
    ],
    { echo: true, timeoutMs: mode === "e2e" ? 540_000 : 300_000 },
  );
  if (result.code !== 0 || result.timedOut)
    throw new Error("ISOLATED_" + mode.toUpperCase() + "_TEST_FAILED");
  console.log("EMBEDDED_POSTGRES_" + mode.toUpperCase() + "_PASSED");
} finally {
  await unlink(passwordFile).catch(() => undefined);
  if (started) {
    const stop = await command(
      pgctl,
      ["-D", dataDir, "-m", "fast", "-w", "-t", "30", "stop"],
      { timeoutMs: 45_000 },
    );
    if (stop.code !== 0) {
      console.error(stop.output.slice(-800));
      process.exitCode = 1;
      console.error(
        "EMBEDDED_PG_STOP_FAILED: retain owned test files for investigation",
      );
    } else {
      console.log(
        "Embedded test-only PostgreSQL stopped; reusable cluster retained",
      );
    }
  }
}
