/**
 * Offline physical restore DRILL for the embedded test-only PostgreSQL cluster.
 * Does NOT use pg_dump / pg_restore, provide a hot backup or access production.
 * All scratch outputs are confined to the current project's D: .local tree.
 */
import {
  randomBytes,
  randomUUID,
  createHash,
  generateKeyPairSync,
} from "node:crypto";
import { spawn } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  statfsSync,
  writeFileSync,
} from "node:fs";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import { join, resolve, dirname } from "node:path";
import assert from "node:assert/strict";
import { tsImport } from "tsx/esm/api";

if (process.platform !== "win32" || !/^D:\\/i.test(process.cwd()))
  throw new Error("RESTORE_DRILL_REQUIRES_WINDOWS_PROJECT_ON_D");
if (process.env.NODE_ENV === "production")
  throw new Error("RESTORE_DRILL_REFUSES_PRODUCTION");
const free = statfsSync(process.cwd());
if (free.bavail * free.bsize < 3 * 1024 ** 3)
  throw new Error("RESTORE_DRILL_INSUFFICIENT_PROJECT_DRIVE_SPACE");
const logicalMode = process.argv[2] === "--logical";
if (process.argv.length > 3 || (process.argv[2] && !logicalMode))
  throw new Error("RESTORE_DRILL_UNKNOWN_MODE");
if (
  logicalMode &&
  !existsSync(
    resolve(".local", "postgres-client-17.12-test", "bin", "pg_dump.exe"),
  )
)
  throw new Error(
    "LOGICAL_RESTORE_CLIENT_UNAVAILABLE: run node scripts/pg-test-client-setup.mjs --download-verified",
  );

const parent = resolve(".local", "embedded-postgres-17-test");
const marker = "AI Commerce OS isolated test-only PostgreSQL 17 cluster v1";
if (
  !existsSync(join(parent, ".owned-by-ai-commerce-os-test")) ||
  readFileSync(join(parent, ".owned-by-ai-commerce-os-test"), "utf8") !==
    marker ||
  lstatSync(parent).isSymbolicLink()
)
  throw new Error("RESTORE_DRILL_UNTRUSTED_TEST_CLUSTER");
const originalDir = join(parent, "data");
if (
  !existsSync(join(originalDir, "PG_VERSION")) ||
  lstatSync(originalDir).isSymbolicLink()
)
  throw new Error("RESTORE_DRILL_UNINITIALIZED_SOURCE");

const auth = JSON.parse(readFileSync(join(parent, ".connection.json"), "utf8"));
if (
  auth.user !== "commerce_isolated_test" ||
  !/^[a-f0-9]{64}$/.test(auth.password)
)
  throw new Error("RESTORE_DRILL_AUTH_FILE_INVALID");
const drill = join(parent, "physical-restore-drill");
if (existsSync(drill))
  throw new Error("RESTORE_DRILL_SCRATCH_EXISTS_REFUSE_OVERWRITE");
mkdirSync(drill);
writeFileSync(
  join(drill, ".owned-by-this-drill"),
  "AI Commerce OS physical restore drill",
  { flag: "wx" },
);
const sourceDir = join(drill, "source-data");
const restoredDir = join(drill, "restored-data");
const sourceMedia = join(drill, "source-media");
const restoredMedia = join(drill, "restored-media");
const tempDir = join(drill, "temp");
mkdirSync(tempDir);
const bin = resolve("node_modules/@embedded-postgres/windows-x64/native/bin");
const pgctl = join(bin, "pg_ctl.exe");

const env = {
  ...process.env,
  TEMP: tempDir,
  TMP: tempDir,
  TMPDIR: tempDir,
  COMMERCE_TEST_MODE: "1",
  NODE_ENV: "test",
  APP_MODE: "development",
  OPENAI_API_KEY: "",
  AI_MODEL: "",
  AI_IMAGE_MODEL: "",
  PGOPTIONS: "",
};
for (const key of ["PGHOST", "PGPORT", "PGUSER", "PGPASSWORD"]) delete env[key];
const { Pool } = await import("pg");
const sharp = (await import("sharp")).default;
const { verifyPrivateMedia } = await tsImport(
  "./media-integrity.ts",
  import.meta.url,
);
const { createMediaManifest, compareMediaManifest } = await tsImport(
  "./media-manifest.ts",
  import.meta.url,
);
const { signMediaManifest, verifyMediaManifestSignature } = await tsImport(
  "./media-manifest-signature.ts",
  import.meta.url,
);
const { signRecoveryCheckpoint } = await tsImport(
  "./backup-recovery-checkpoint.ts",
  import.meta.url,
);
const { fingerprintColdPgdata } = await tsImport(
  "./database-backup-fingerprint.ts",
  import.meta.url,
);
const { signDatabaseBoundCheckpoint, verifyDatabaseBoundCheckpoint } =
  await tsImport("./database-bound-checkpoint.ts", import.meta.url);
const {
  fingerprintLogicalDump,
  signLogicalRecoveryCheckpoint,
  verifyLogicalRecoveryCheckpoint,
} = await tsImport("./logical-recovery-checkpoint.ts", import.meta.url);
const { inspectScopedImageTasks } = await tsImport(
  "./image-reconciliation-snapshot.ts",
  import.meta.url,
);

async function run(exe, args, opts = {}) {
  const output = [];
  return new Promise((yes, no) => {
    const child = spawn(exe, args, {
      env: opts.env || env,
      cwd: process.cwd(),
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let timer = setTimeout(() => child.kill(), opts.timeout || 120_000);
    child.stdout?.on("data", (d) => {
      if (output.length < 30) output.push(String(d).slice(-1500));
    });
    child.stderr?.on("data", (d) => {
      if (output.length < 30) output.push(String(d).slice(-1500));
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      no(e);
    });
    // pg_ctl can exit while its spawned Windows PostgreSQL child still holds
    // inherited pipe handles. Waiting for close would hang until PG stops.
    child.on("exit", (code) => {
      clearTimeout(timer);
      yes({ code, text: output.join("").slice(-2500) });
    });
  });
}
async function randomPort() {
  return new Promise((ok, fail) => {
    const s = net.createServer();
    s.on("error", fail);
    s.listen(0, "127.0.0.1", () => {
      const port = s.address().port;
      s.close(() => ok(port));
    });
  });
}
function url(port, database = "postgres") {
  const u = new URL("postgresql://127.0.0.1/postgres");
  u.username = auth.user;
  u.password = auth.password;
  u.port = String(port);
  u.pathname = "/" + database;
  return u.toString();
}
async function status(dir) {
  const result = await run(pgctl, ["-D", dir, "status"], { timeout: 10_000 });
  return result.code === 0;
}
async function start(dir, port, label) {
  const r = await run(
    pgctl,
    [
      "-D",
      dir,
      "-l",
      join(drill, label + ".log"),
      "-o",
      "-c listen_addresses=127.0.0.1 -p " + port,
      "-w",
      "-t",
      "30",
      "start",
    ],
    { timeout: 45_000 },
  );
  if (r.code !== 0)
    throw new Error(
      "RESTORE_DRILL_START_FAILED_" + label + ": " + r.text.slice(-300),
    );
}
async function stop(dir, label) {
  const r = await run(
    pgctl,
    ["-D", dir, "-m", "fast", "-w", "-t", "30", "stop"],
    { timeout: 45_000 },
  );
  if (r.code !== 0)
    throw new Error(
      "RESTORE_DRILL_STOP_FAILED_" + label + ": " + r.text.slice(-300),
    );
}
async function identity(pool, expectedDir) {
  const result = await pool.query("SHOW data_directory");
  assert.equal(
    resolve(result.rows[0].data_directory).toLowerCase(),
    resolve(expectedDir).toLowerCase(),
  );
  const listen = await pool.query("SHOW listen_addresses");
  assert.equal(listen.rows[0].listen_addresses, "127.0.0.1");
}

/**
 * Optional real PostgreSQL -Fc logical restore test, never used on business DBs.
 * Reuses this file's already verified isolated 17.10 server and synthetic data.
 * pg_dump 17.12 client binaries come from the SHA-256 verified EDB archive.
 */
async function testLogicalRestore(
  port,
  sourcePool,
  mediaDir,
  manifest,
  sourceSnapshot,
  trust,
) {
  const clientRoot = resolve(".local", "postgres-client-17.12-test");
  const clientMarker = join(
    clientRoot,
    ".owned-by-ai-commerce-os-pg-client-test",
  );
  if (
    !existsSync(clientMarker) ||
    readFileSync(clientMarker, "utf8") !==
      "AI Commerce OS test-only PostgreSQL 17.12 CLI v1"
  )
    throw new Error("LOGICAL_RESTORE_CLIENT_NOT_AUTHORIZED");
  const toolDir = join(clientRoot, "bin");
  const dumpExe = join(toolDir, "pg_dump.exe");
  const restoreExe = join(toolDir, "pg_restore.exe");
  if (!existsSync(dumpExe) || !existsSync(restoreExe))
    throw new Error("LOGICAL_RESTORE_CLIENT_MISSING");
  const targetDatabase = "commerce_test_" + randomBytes(8).toString("hex");
  const backup = join(drill, "isolated-test-logical-backup.pgdump");
  const credentialsEnv = { ...env, PGPASSWORD: auth.password };
  const connectionArgs = [
    "--host=127.0.0.1",
    "--port=" + port,
    "--username=" + auth.user,
  ];
  const admin = new Pool({ connectionString: url(port) });
  let created = false;
  try {
    await identity(admin, restoredDir);
    const saved = await run(
      dumpExe,
      [
        ...connectionArgs,
        "--format=custom",
        "--compress=6",
        "--no-owner",
        "--no-acl",
        "--file=" + backup,
        "--dbname=" + database,
      ],
      { env: credentialsEnv, timeout: 90_000 },
    );
    if (saved.code !== 0)
      throw new Error("LOGICAL_PG_DUMP_FAILED: " + saved.text.slice(-450));
    const first = await readFile(backup);
    // Recognize PostgreSQL's custom-format archive, not just a fake SQL string.
    assert.ok(
      first.length > 1024 && first.subarray(0, 5).toString("ascii") === "PGDMP",
      "pg_dump must create a real PostgreSQL custom-format archive",
    );
    const digestBefore = digest(first);
    const fingerprint = await fingerprintLogicalDump(backup);
    assert.equal(fingerprint.sha256, digestBefore);
    assert.equal(fingerprint.byte_size, String(first.length));
    const signedLogical = signLogicalRecoveryCheckpoint(
      manifest,
      fingerprint,
      { scope_id: org, backup_id: randomUUID(), generation: "12" },
      trust.privateKeyPem,
    );
    assert.deepEqual(
      verifyLogicalRecoveryCheckpoint(
        manifest,
        fingerprint,
        signedLogical.checkpoint,
        signedLogical.signature,
        trust.publicKeyPem,
        trust.externalRecoveryPolicy,
      ),
      signedLogical.checkpoint,
    );
    await admin.query('CREATE DATABASE "' + targetDatabase + '"');
    created = true;
    const loaded = await run(
      restoreExe,
      [
        ...connectionArgs,
        "--no-owner",
        "--no-acl",
        "--exit-on-error",
        "--single-transaction",
        "--dbname=" + targetDatabase,
        backup,
      ],
      { env: credentialsEnv, timeout: 120_000 },
    );
    if (loaded.code !== 0)
      throw new Error("LOGICAL_PG_RESTORE_FAILED: " + loaded.text.slice(-700));

    const restoredPool = new Pool({
      connectionString: url(port, targetDatabase),
    });
    try {
      const tables = (
        await sourcePool.query(
          "SELECT tablename FROM pg_catalog.pg_tables " +
            "WHERE schemaname='public' ORDER BY tablename",
        )
      ).rows.map((row) => row.tablename);
      assert.ok(
        tables.length >= 10,
        "all application tables must be backed up",
      );
      const restoredTables = (
        await restoredPool.query(
          "SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname='public' ORDER BY tablename",
        )
      ).rows.map((row) => row.tablename);
      assert.deepEqual(
        restoredTables,
        tables,
        "full schema table set must be restored",
      );
      for (const table of tables) {
        assert.match(table, /^[a-z_][a-z0-9_]*$/);
        const statement =
          'SELECT count(*)::int AS n FROM public."' + table + '"';
        const [expected, actual] = await Promise.all([
          sourcePool.query(statement),
          restoredPool.query(statement),
        ]);
        assert.equal(
          actual.rows[0].n,
          expected.rows[0].n,
          "restored table row counts must match",
        );
      }
      const restoredTask = await restoredPool.query(
        "SELECT state,spent_amount_micros,reserved_amount_micros FROM agent_tasks WHERE id=$1",
        [taskId],
      );
      assert.equal(restoredTask.rows.length, 1);
      assert.equal(restoredTask.rows[0].state, "UNKNOWN");
      assert.equal(Number(restoredTask.rows[0].spent_amount_micros), 0);
      assert.equal(Number(restoredTask.rows[0].reserved_amount_micros), 2468);
      const restoredAttempt = await restoredPool.query(
        "SELECT state,provider,model FROM agent_task_attempts WHERE task_id=$1",
        [taskId],
      );
      assert.equal(restoredAttempt.rows.length, 1);
      assert.equal(restoredAttempt.rows[0].state, "UNKNOWN");
      assert.equal(restoredAttempt.rows[0].provider, "fixture-provider");
      const matchingScope = await inspectScopedImageTasks(restoredPool, {
        organization_id: org,
        workspace_id: ws,
      });
      assert.deepEqual(matchingScope, sourceSnapshot);
      const other = await inspectScopedImageTasks(restoredPool, {
        organization_id: otherOrg,
        workspace_id: otherWs,
      });
      assert.equal(other.unknown_tasks_requiring_manual_reconciliation, 0);
      const media = await verifyPrivateMedia(
        { query: (sql, params) => restoredPool.query(sql, params) },
        mediaDir,
        { catalogTaskId: catalog },
      );
      assert.equal(media.issues.length, 0);
      assert.equal(compareMediaManifest(media, manifest).matches, true);
      const signedManifestFile = join(
        drill,
        "logical-test-media-manifest.json",
      );
      const mediaProofFile = join(drill, "logical-test-media-signature.json");
      const publicKeyFile = join(drill, "logical-test-trusted-public.pem");
      const checkpointFile = join(drill, "logical-test-checkpoint.json");
      const checkpointProofFile = join(
        drill,
        "logical-test-checkpoint-signature.json",
      );
      const policyFile = join(drill, "logical-test-external-policy.json");
      await writeFile(signedManifestFile, JSON.stringify(manifest), {
        flag: "wx",
      });
      await writeFile(mediaProofFile, JSON.stringify(trust.sourceSignature), {
        flag: "wx",
      });
      await writeFile(publicKeyFile, trust.publicKeyPem, { flag: "wx" });
      await writeFile(
        checkpointFile,
        JSON.stringify(signedLogical.checkpoint),
        { flag: "wx" },
      );
      await writeFile(
        checkpointProofFile,
        JSON.stringify(signedLogical.signature),
        { flag: "wx" },
      );
      await writeFile(
        policyFile,
        JSON.stringify(trust.externalRecoveryPolicy),
        { flag: "wx" },
      );
      const strictArgs = [
        "node_modules/tsx/dist/cli.mjs",
        "scripts/media-verify.ts",
        "--read-only",
        "--media-root",
        mediaDir,
        "--trusted-manifest",
        signedManifestFile,
        "--manifest-signature",
        mediaProofFile,
        "--trusted-public-key",
        publicKeyFile,
        "--logical-checkpoint",
        checkpointFile,
        "--logical-checkpoint-signature",
        checkpointProofFile,
        "--logical-dump",
        backup,
        "--trusted-recovery-policy",
        policyFile,
      ];
      const cliEnv = { ...env, DATABASE_URL: url(port, targetDatabase) };
      const good = await run(process.execPath, strictArgs, {
        env: cliEnv,
        timeout: 60_000,
      });
      assert.equal(
        good.code,
        0,
        "trusted logical dump CLI should accept restored data",
      );
      assert.ok(good.text.includes("SIGNED_MEDIA_AND_LOGICAL_DUMP_MATCHED"));
      assert.ok(good.text.includes("PG_DUMP_CUSTOM_FILE_FINGERPRINT_VERIFIED"));
      const mixed = await run(
        process.execPath,
        [...strictArgs, "--database-checkpoint", join(drill, "unused-v2.json")],
        { env: cliEnv, timeout: 60_000 },
      );
      assert.equal(mixed.code, 1, "v3 must not be combined with v2 flags");
      assert.ok(mixed.text.includes("RECOVERY_CHECKPOINT_ALL_INPUTS_REQUIRED"));
      const old = signLogicalRecoveryCheckpoint(
        manifest,
        fingerprint,
        { scope_id: org, backup_id: randomUUID(), generation: "11" },
        trust.privateKeyPem,
      );
      await writeFile(checkpointFile, JSON.stringify(old.checkpoint));
      await writeFile(checkpointProofFile, JSON.stringify(old.signature));
      const stale = await run(process.execPath, strictArgs, {
        env: cliEnv,
        timeout: 60_000,
      });
      assert.equal(
        stale.code,
        1,
        "valid old logical backup must not pass current policy",
      );
      assert.ok(stale.text.includes("LOGICAL_CHECKPOINT_ROLLBACK_DETECTED"));
      await writeFile(checkpointFile, JSON.stringify(signedLogical.checkpoint));
      await writeFile(
        checkpointProofFile,
        JSON.stringify(signedLogical.signature),
      );
      const missingParts = await run(
        process.execPath,
        strictArgs.filter(
          (_a, i) => i < strictArgs.indexOf("--logical-checkpoint-signature"),
        ),
        { env: cliEnv, timeout: 60_000 },
      );
      assert.equal(missingParts.code, 1, "partial v3 flags must fail closed");
      assert.ok(
        missingParts.text.includes("RECOVERY_CHECKPOINT_ALL_INPUTS_REQUIRED"),
      );
    } finally {
      await restoredPool.end();
    }
    // Exercise a real same-length damaged archive against its prior hash;
    // do not try restoring corrupted bytes over a live database.
    const modified = Buffer.from(first);
    modified[modified.length - 32] ^= 1;
    await writeFile(backup, modified);
    const digestAfter = digest(await readFile(backup));
    assert.notEqual(digestAfter, digestBefore);
    assert.notDeepEqual(await fingerprintLogicalDump(backup), fingerprint);
    const alteredResult = await run(
      process.execPath,
      [
        "node_modules/tsx/dist/cli.mjs",
        "scripts/media-verify.ts",
        "--read-only",
        "--media-root",
        mediaDir,
        "--trusted-manifest",
        join(drill, "logical-test-media-manifest.json"),
        "--manifest-signature",
        join(drill, "logical-test-media-signature.json"),
        "--trusted-public-key",
        join(drill, "logical-test-trusted-public.pem"),
        "--logical-checkpoint",
        join(drill, "logical-test-checkpoint.json"),
        "--logical-checkpoint-signature",
        join(drill, "logical-test-checkpoint-signature.json"),
        "--logical-dump",
        backup,
        "--trusted-recovery-policy",
        join(drill, "logical-test-external-policy.json"),
      ],
      {
        env: { ...env, DATABASE_URL: url(port, targetDatabase) },
        timeout: 60_000,
      },
    );
    assert.equal(
      alteredResult.code,
      1,
      "tampered real pg_dump must be refused",
    );
    assert.ok(
      alteredResult.text.includes("LOGICAL_CHECKPOINT_ARTIFACT_MISMATCH"),
    );
    console.log(
      "P1_LOGICAL_RESTORE_PASSED: real pg_dump -Fc / pg_restore into separate commerce_test_* DB; all table counts, UNKNOWN, tenant scope and media matched; dump SHA-256 detects byte tamper",
    );
  } finally {
    if (created) {
      // The only DROP targets this task's freshly created random test DB.
      await admin.query('DROP DATABASE "' + targetDatabase + '" WITH (FORCE)');
    }
    await admin.end();
  }
}
const database = "commerce_test_" + randomBytes(8).toString("hex");
const org = "10000000-0000-4000-8000-000000000001";
const ws = "20000000-0000-4000-8000-000000000001";
const actor = "30000000-0000-4000-8000-000000000011";
const otherOrg = "10000000-0000-4000-8000-000000000002";
const otherWs = "20000000-0000-4000-8000-000000000002";
const catalog = randomUUID(),
  mediaId = randomUUID(),
  taskId = randomUUID(),
  attemptId = randomUUID();
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
let sourceStarted = false,
  restoredStarted = false,
  allStopped = true,
  succeeded = false;
try {
  if (await status(originalDir))
    throw new Error("RESTORE_DRILL_ORIGINAL_CLUSTER_RUNNING");
  // Copy only the owned, stopped test cluster; never touch live/production files.
  await cp(originalDir, sourceDir, {
    recursive: true,
    force: false,
    errorOnExist: true,
  });
  const sourcePort = await randomPort();
  await start(sourceDir, sourcePort, "source");
  sourceStarted = true;
  const admin = new Pool({ connectionString: url(sourcePort) });
  try {
    await identity(admin, sourceDir);
    await admin.query('CREATE DATABASE "' + database + '"');
  } finally {
    await admin.end();
  }
  const conn = url(sourcePort, database);
  const testEnv = { ...env, DATABASE_URL: conn };
  for (const script of ["migrate", "seed"]) {
    const result = await run(
      process.execPath,
      ["node_modules/tsx/dist/cli.mjs", "scripts/" + script + ".ts"],
      { env: testEnv, timeout: 90_000 },
    );
    if (result.code !== 0)
      throw new Error(
        "RESTORE_DRILL_" +
          script.toUpperCase() +
          "_FAILED: " +
          result.text.slice(-450),
      );
  }
  const originalPng = await sharp({
    create: { width: 32, height: 24, channels: 3, background: "#777777" },
  })
    .png()
    .toBuffer();
  const previewWebp = await sharp(originalPng).webp().toBuffer();
  const key = org + "/" + mediaId + ".original",
    previewKey = org + "/" + mediaId + ".webp";
  for (const [k, bytes] of [
    [key, originalPng],
    [previewKey, previewWebp],
  ]) {
    const dest = resolve(sourceMedia, k);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, bytes, { flag: "wx" });
  }
  const pool = new Pool({ connectionString: conn });
  let sourceManifest,
    sourceSignature,
    backupCheckpoint,
    backupCheckpointProof,
    priorCheckpoint,
    priorCheckpointProof,
    externalRecoveryPolicy,
    privateKeyPem,
    publicKeyPem,
    originalSnapshot,
    productCount;
  try {
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await c.query(
        "INSERT INTO catalog_tasks(id,organization_id,workspace_id,created_by,fields,asset_ids) " +
          "VALUES($1,$2,$3,$4,$5,$6)",
        [
          catalog,
          org,
          ws,
          actor,
          JSON.stringify({ title: "Fixture image part" }),
          [mediaId],
        ],
      );
      await c.query(
        "INSERT INTO media_assets(id,organization_id,workspace_id,task_id,name,mime,sha256," +
          "byte_size,preview_size,width,height,object_key,preview_key,created_by) " +
          "VALUES($1,$2,$3,$4,'fixture.png','image/png',$5,$6,$7,32,24,$8,$9,$10)",
        [
          mediaId,
          org,
          ws,
          catalog,
          digest(originalPng),
          originalPng.length,
          previewWebp.length,
          key,
          previewKey,
          actor,
        ],
      );
      await c.query(
        "INSERT INTO catalog_task_versions(organization_id,workspace_id,task_id,version,fields,asset_ids,created_by) " +
          "VALUES($1,$2,$3,1,$4,$5,$6)",
        [
          org,
          ws,
          catalog,
          JSON.stringify({ title: "Fixture image part" }),
          [mediaId],
          actor,
        ],
      );
      await c.query(
        "INSERT INTO agent_tasks(id,organization_id,workspace_id,catalog_task_id,input_version,input_digest," +
          "created_by,intent,plan_version,state,budget_currency,budget_amount_micros,spent_amount_micros," +
          "reserved_amount_micros,max_attempts,attempt_count,last_error_code) " +
          "VALUES($1,$2,$3,$4,1,$5,$6,'CATALOG_IMAGE_GENERATION','catalog-image-generate/v1'," +
          "'UNKNOWN','USD',50000,0,2468,2,1,'EXTERNAL_OUTCOME_UNKNOWN')",
        [taskId, org, ws, catalog, digest("fixture catalog input"), actor],
      );
      await c.query(
        "INSERT INTO agent_task_attempts(id,organization_id,workspace_id,task_id,attempt_no,state," +
          "worker_id,lease_token,request_key,provider,model,cost_amount_micros,error_code,retryable,finished_at) " +
          "VALUES($1,$2,$3,$4,1,'UNKNOWN','fixture-restore',$5,$6,'fixture-provider','fixture-model'," +
          "0,'EXTERNAL_OUTCOME_UNKNOWN',false,now())",
        [attemptId, org, ws, taskId, randomUUID(), randomUUID()],
      );
      await c.query("COMMIT");
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    } finally {
      c.release();
    }
    const sourceReport = await verifyPrivateMedia(
      { query: (sql, params) => pool.query(sql, params) },
      sourceMedia,
      { catalogTaskId: catalog },
    );
    assert.equal(sourceReport.records_checked, 1);
    assert.equal(sourceReport.files_verified, 2);
    assert.deepEqual(sourceReport.issues, []);
    sourceManifest = createMediaManifest(sourceReport);
    // Ephemeral fixture identity only. Real trusted public keys must be pinned
    // independently of the backup; this keypair never leaves the test process.
    const keys = generateKeyPairSync("ed25519");
    privateKeyPem = keys.privateKey
      .export({ type: "pkcs8", format: "pem" })
      .toString();
    publicKeyPem = keys.publicKey
      .export({ type: "spki", format: "pem" })
      .toString();
    sourceSignature = signMediaManifest(sourceManifest, privateKeyPem);
    const backupId = randomUUID();
    const signedCheckpoint = signRecoveryCheckpoint(
      sourceManifest,
      { scope_id: org, backup_id: backupId, generation: "12" },
      privateKeyPem,
    );
    backupCheckpoint = signedCheckpoint.checkpoint;
    backupCheckpointProof = signedCheckpoint.signature;
    const signedOld = signRecoveryCheckpoint(
      sourceManifest,
      { scope_id: org, backup_id: randomUUID(), generation: "11" },
      privateKeyPem,
    );
    priorCheckpoint = signedOld.checkpoint;
    priorCheckpointProof = signedOld.signature;
    // Test fixture only: policy is deliberately separate from the signed backup.
    // In a real deployment the trusted high-water must live outside backups.
    externalRecoveryPolicy = {
      schema_version: 1,
      scope_id: org,
      minimum_generation: "12",
    };
    originalSnapshot = await inspectScopedImageTasks(pool, {
      organization_id: org,
      workspace_id: ws,
    });
    assert.equal(
      originalSnapshot.unknown_tasks_requiring_manual_reconciliation,
      1,
    );
    assert.equal(originalSnapshot.supplier_invoice_verified, false);
    const count = await pool.query("SELECT count(*)::int AS n FROM products");
    productCount = count.rows[0].n;
    assert.ok(productCount >= 3);
  } finally {
    await pool.end();
  }
  await stop(sourceDir, "source");
  sourceStarted = false;
  // PGDATA is now cleanly stopped. Bind all its files + the media manifest
  // to a separate v2 Ed25519 checkpoint (test-only private key in memory).
  const sourceDbFingerprint = await fingerprintColdPgdata(sourceDir);
  const signedDatabase = signDatabaseBoundCheckpoint(
    sourceManifest,
    sourceDbFingerprint,
    {
      scope_id: org,
      backup_id: backupCheckpoint.backup_id,
      generation: backupCheckpoint.generation,
    },
    privateKeyPem,
  );
  assert.deepEqual(
    verifyDatabaseBoundCheckpoint(
      sourceManifest,
      sourceDbFingerprint,
      signedDatabase.checkpoint,
      signedDatabase.signature,
      publicKeyPem,
      externalRecoveryPolicy,
    ),
    signedDatabase.checkpoint,
  );
  // Cold copy after verified shutdown: consistent physical PGDATA and private files.
  await cp(sourceDir, restoredDir, {
    recursive: true,
    force: false,
    errorOnExist: true,
  });
  await cp(sourceMedia, restoredMedia, {
    recursive: true,
    force: false,
    errorOnExist: true,
  });
  // Compare the restored physical backup BEFORE starting PostgreSQL (startup
  // changes PGDATA bytes). This is an integrity check, not a live backup.
  const restoredDbFingerprint = await fingerprintColdPgdata(restoredDir);
  assert.deepEqual(restoredDbFingerprint, sourceDbFingerprint);
  const restoredPort = await randomPort();
  await start(restoredDir, restoredPort, "restored");
  restoredStarted = true;
  const restoredPool = new Pool({
    connectionString: url(restoredPort, database),
  });
  try {
    await identity(restoredPool, restoredDir);
    const count = await restoredPool.query(
      "SELECT count(*)::int AS n FROM products",
    );
    assert.equal(count.rows[0].n, productCount);
    const row = await restoredPool.query(
      "SELECT state,spent_amount_micros,reserved_amount_micros FROM agent_tasks WHERE id=$1",
      [taskId],
    );
    assert.equal(row.rows[0].state, "UNKNOWN");
    assert.equal(Number(row.rows[0].spent_amount_micros), 0);
    assert.equal(Number(row.rows[0].reserved_amount_micros), 2468);
    const other = await inspectScopedImageTasks(restoredPool, {
      organization_id: otherOrg,
      workspace_id: otherWs,
    });
    assert.equal(other.unknown_tasks_requiring_manual_reconciliation, 0);
    const snap = await inspectScopedImageTasks(restoredPool, {
      organization_id: org,
      workspace_id: ws,
    });
    assert.deepEqual(snap, originalSnapshot);
    const media = await verifyPrivateMedia(
      { query: (sql, params) => restoredPool.query(sql, params) },
      restoredMedia,
      { catalogTaskId: catalog },
    );
    assert.deepEqual(media.issues, []);
    const authenticated = verifyMediaManifestSignature(
      sourceManifest,
      sourceSignature,
      publicKeyPem,
    );
    assert.equal(compareMediaManifest(media, authenticated).matches, true);

    // End-to-end CLI verification uses a separate manifest/proof file and the
    // fixture public key, all confined to the scratch directory and cleaned.
    const manifestFile = join(drill, "private-media-manifest.json");
    const signatureFile = join(drill, "private-manifest-signature.json");
    const publicKeyFile = join(drill, "fixture-public-key.pem");
    await writeFile(manifestFile, JSON.stringify(sourceManifest), {
      flag: "wx",
    });
    await writeFile(signatureFile, JSON.stringify(sourceSignature), {
      flag: "wx",
    });
    await writeFile(publicKeyFile, publicKeyPem, { flag: "wx" });
    const cliArgs = [
      "node_modules/tsx/dist/cli.mjs",
      "scripts/media-verify.ts",
      "--read-only",
      "--media-root",
      restoredMedia,
      "--trusted-manifest",
      manifestFile,
      "--manifest-signature",
      signatureFile,
      "--trusted-public-key",
      publicKeyFile,
    ];
    const cliEnv = { ...env, DATABASE_URL: url(restoredPort, database) };
    const authenticatedResult = await run(process.execPath, cliArgs, {
      env: cliEnv,
      timeout: 45_000,
    });
    assert.equal(
      authenticatedResult.code,
      0,
      "signed media CLI must accept pristine restore",
    );
    assert.ok(authenticatedResult.text.includes("SIGNED_MANIFEST_MATCHED"));
    assert.ok(authenticatedResult.text.includes("ED25519_VERIFIED"));
    const checkpointFile = join(drill, "private-backup-checkpoint.json");
    const checkpointProofFile = join(
      drill,
      "private-backup-checkpoint-signature.json",
    );
    const independentPolicyFile = join(
      drill,
      "fixture-external-recovery-policy.json",
    );
    await writeFile(checkpointFile, JSON.stringify(backupCheckpoint), {
      flag: "wx",
    });
    await writeFile(
      checkpointProofFile,
      JSON.stringify(backupCheckpointProof),
      { flag: "wx" },
    );
    await writeFile(
      independentPolicyFile,
      JSON.stringify(externalRecoveryPolicy),
      { flag: "wx" },
    );
    const strictArgs = [
      ...cliArgs,
      "--recovery-checkpoint",
      checkpointFile,
      "--checkpoint-signature",
      checkpointProofFile,
      "--trusted-recovery-policy",
      independentPolicyFile,
    ];
    const strictResult = await run(process.execPath, strictArgs, {
      env: cliEnv,
      timeout: 45_000,
    });
    assert.equal(
      strictResult.code,
      0,
      "current signed backup checkpoint must pass",
    );
    assert.ok(strictResult.text.includes("SIGNED_RECOVERY_CHECKPOINT_MATCHED"));
    assert.ok(
      strictResult.text.includes("SIGNED_AND_MINIMUM_GENERATION_VERIFIED"),
    );
    const databaseCheckpointFile = join(
      drill,
      "private-database-bound-checkpoint.json",
    );
    const databaseSignatureFile = join(
      drill,
      "private-database-bound-signature.json",
    );
    await writeFile(
      databaseCheckpointFile,
      JSON.stringify(signedDatabase.checkpoint),
      { flag: "wx" },
    );
    await writeFile(
      databaseSignatureFile,
      JSON.stringify(signedDatabase.signature),
      { flag: "wx" },
    );
    const dbArgs = [
      ...cliArgs,
      "--database-checkpoint",
      databaseCheckpointFile,
      "--database-checkpoint-signature",
      databaseSignatureFile,
      "--cold-pgdata",
      sourceDir,
      "--trusted-recovery-policy",
      independentPolicyFile,
    ];
    const databaseResult = await run(process.execPath, dbArgs, {
      env: cliEnv,
      timeout: 60_000,
    });
    assert.equal(
      databaseResult.code,
      0,
      "database+media bound signature must pass",
    );
    assert.ok(
      databaseResult.text.includes("SIGNED_MEDIA_AND_COLD_PGDATA_MATCHED"),
    );
    // Modify only the stopped test-owned backup copy, never the active restore.
    const versionFile = join(sourceDir, "PG_VERSION");
    const pgVersion = await readFile(versionFile);
    try {
      const wrong = Buffer.from(pgVersion);
      wrong[0] ^= 1;
      await writeFile(versionFile, wrong);
      const alteredDb = await run(process.execPath, dbArgs, {
        env: cliEnv,
        timeout: 60_000,
      });
      assert.equal(
        alteredDb.code,
        1,
        "altered DB backup bytes must be rejected",
      );
      assert.ok(
        alteredDb.text.includes("DATABASE_CHECKPOINT_ARTIFACT_MISMATCH"),
      );
    } finally {
      await writeFile(versionFile, pgVersion);
    }
    const v2Old = signDatabaseBoundCheckpoint(
      sourceManifest,
      sourceDbFingerprint,
      {
        scope_id: org,
        backup_id: backupCheckpoint.backup_id,
        generation: "11",
      },
      privateKeyPem,
    );
    await writeFile(databaseCheckpointFile, JSON.stringify(v2Old.checkpoint));
    await writeFile(databaseSignatureFile, JSON.stringify(v2Old.signature));
    const staleDb = await run(process.execPath, dbArgs, {
      env: cliEnv,
      timeout: 60_000,
    });
    assert.equal(staleDb.code, 1, "signed older DB backup must be rejected");
    assert.ok(staleDb.text.includes("DATABASE_CHECKPOINT_ROLLBACK_DETECTED"));
    await writeFile(
      databaseCheckpointFile,
      JSON.stringify(signedDatabase.checkpoint),
    );
    await writeFile(
      databaseSignatureFile,
      JSON.stringify(signedDatabase.signature),
    );
    // Fully valid OLD signature + unchanged media must NOT satisfy current policy.
    await writeFile(checkpointFile, JSON.stringify(priorCheckpoint));
    await writeFile(checkpointProofFile, JSON.stringify(priorCheckpointProof));
    const stale = await run(process.execPath, strictArgs, {
      env: cliEnv,
      timeout: 45_000,
    });
    assert.equal(stale.code, 1, "valid older backup must fail anti-rollback");
    assert.ok(stale.text.includes("RECOVERY_CHECKPOINT_ROLLBACK_DETECTED"));
    await writeFile(checkpointFile, JSON.stringify(backupCheckpoint));
    await writeFile(checkpointProofFile, JSON.stringify(backupCheckpointProof));
    // No signature or key = no "trusted" result, even if the files match.
    const missingProof = await run(process.execPath, cliArgs.slice(0, 7), {
      env: cliEnv,
      timeout: 45_000,
    });
    assert.equal(missingProof.code, 1);
    assert.ok(missingProof.text.includes("MEDIA_MANIFEST_SIGNATURE_REQUIRED"));

    // Valid-looking but replaced signature must fail before accepting content.
    const forgedProof = {
      ...sourceSignature,
      signature:
        (sourceSignature.signature[0] === "A" ? "B" : "A") +
        sourceSignature.signature.slice(1),
    };
    await writeFile(signatureFile, JSON.stringify(forgedProof));
    const wrongSignature = await run(process.execPath, cliArgs, {
      env: cliEnv,
      timeout: 45_000,
    });
    assert.equal(wrongSignature.code, 1);
    assert.ok(
      wrongSignature.text.includes("MEDIA_SIGNATURE_VERIFICATION_FAILED"),
    );
    await writeFile(signatureFile, JSON.stringify(sourceSignature));
    if (logicalMode)
      await testLogicalRestore(
        restoredPort,
        restoredPool,
        restoredMedia,
        sourceManifest,
        originalSnapshot,
        {
          privateKeyPem,
          publicKeyPem,
          sourceSignature,
          externalRecoveryPolicy,
        },
      );
    // Run logical dump while preview and DB references are still pristine.
    const preview = resolve(restoredMedia, previewKey);
    const bytes = Buffer.from(await readFile(preview));
    bytes[0] ^= 1;
    await writeFile(preview, bytes);
    const corrupt = await verifyPrivateMedia(
      { query: (sql, params) => restoredPool.query(sql, params) },
      restoredMedia,
      { catalogTaskId: catalog },
    );
    assert.deepEqual(corrupt.issues, []);
    assert.equal(
      compareMediaManifest(corrupt, sourceManifest).hash_mismatches,
      1,
    );
    const failedResult = await run(process.execPath, cliArgs, {
      env: cliEnv,
      timeout: 45_000,
    });
    assert.equal(
      failedResult.code,
      1,
      "signed media CLI must reject preview corruption",
    );
    assert.ok(failedResult.text.includes("ISSUES_FOUND"));
    console.log(
      "P1_COLD_RESTORE_PASSED: database rows, UNKNOWN reserve, tenant boundary, media original+preview SHA-256",
    );
  } finally {
    await restoredPool.end();
  }
  succeeded = true;
} finally {
  if (restoredStarted) {
    try {
      await stop(restoredDir, "restored");
      restoredStarted = false;
    } catch (e) {
      allStopped = false;
      console.error(String(e).slice(0, 300));
    }
  }
  if (sourceStarted) {
    try {
      await stop(sourceDir, "source");
      sourceStarted = false;
    } catch (e) {
      allStopped = false;
      console.error(String(e).slice(0, 300));
    }
  }
  if (
    succeeded &&
    allStopped &&
    existsSync(join(drill, ".owned-by-this-drill"))
  ) {
    await rm(drill, { recursive: true, force: false });
    console.log("P1_COLD_RESTORE_DRILL_CLEANED");
  } else {
    console.error("P1_COLD_RESTORE_DRILL_RETAINED_FOR_DIAGNOSTICS");
    if (!allStopped) process.exitCode = 1;
  }
}
