import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { createMediaManifest } from "../scripts/media-manifest";
import type { MediaIntegrityReport } from "../scripts/media-integrity";
import {
  fingerprintColdPgdata,
  type ColdPgdataFingerprint,
} from "../scripts/database-backup-fingerprint";
import {
  parseDatabaseBoundCheckpoint,
  parseColdPgdataFingerprint,
  signDatabaseBoundCheckpoint,
  verifyDatabaseBoundCheckpoint,
} from "../scripts/database-bound-checkpoint";

const scope = "11111111-1111-4111-8111-111111111111";
const backupId = "22222222-2222-4222-8222-222222222222";
const mediaId = "33333333-3333-4333-8333-333333333333";
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const manifest = createMediaManifest({
  records_checked: 1,
  files_verified: 2,
  issues: [],
  fingerprints: {
    [scope + "/" + mediaId + ".original"]: hash("original"),
    [scope + "/" + mediaId + ".webp"]: hash("preview"),
  },
} satisfies MediaIntegrityReport);
const keypair = generateKeyPairSync("ed25519");
const privateKey = keypair.privateKey
  .export({ type: "pkcs8", format: "pem" })
  .toString();
const publicKey = keypair.publicKey
  .export({ type: "spki", format: "pem" })
  .toString();
const artifact: ColdPgdataFingerprint = {
  kind: "postgres-pgdata-cold",
  sha256: hash("cold-db-snapshot"),
  byte_size: "90071992547409930",
  file_count: 1375,
};
const policy = {
  schema_version: 1,
  scope_id: scope,
  minimum_generation: "20",
  expected_backup_id: backupId,
};

test("v2 signs BOTH the database snapshot fingerprint and the media inventory", () => {
  const signed = signDatabaseBoundCheckpoint(
    manifest,
    artifact,
    {
      scope_id: scope,
      backup_id: backupId,
      generation: "20",
    },
    privateKey,
  );
  assert.equal(signed.checkpoint.schema_version, 2);
  assert.deepEqual(
    verifyDatabaseBoundCheckpoint(
      manifest,
      artifact,
      signed.checkpoint,
      signed.signature,
      publicKey,
      policy,
    ),
    signed.checkpoint,
  );
  const changed = { ...artifact, sha256: hash("different-db") };
  assert.throws(
    () =>
      verifyDatabaseBoundCheckpoint(
        manifest,
        changed,
        signed.checkpoint,
        signed.signature,
        publicKey,
        policy,
      ),
    /ARTIFACT_MISMATCH/,
  );
  const shorter = { ...artifact, byte_size: "1" };
  assert.throws(
    () =>
      verifyDatabaseBoundCheckpoint(
        manifest,
        shorter,
        signed.checkpoint,
        signed.signature,
        publicKey,
        policy,
      ),
    /ARTIFACT_MISMATCH/,
  );
  const changedManifest = JSON.parse(JSON.stringify(manifest));
  changedManifest.files[0].sha256 = hash("another-original");
  assert.throws(
    () =>
      verifyDatabaseBoundCheckpoint(
        changedManifest,
        artifact,
        signed.checkpoint,
        signed.signature,
        publicKey,
        policy,
      ),
    /MEDIA_MISMATCH/,
  );
});

test("v2 refuses tampered fields, old valid signatures, missing policy and v1 downgrade", () => {
  const signed = signDatabaseBoundCheckpoint(
    manifest,
    artifact,
    {
      scope_id: scope,
      backup_id: backupId,
      generation: "19",
    },
    privateKey,
  );
  assert.throws(
    () =>
      verifyDatabaseBoundCheckpoint(
        manifest,
        artifact,
        signed.checkpoint,
        signed.signature,
        publicKey,
        policy,
      ),
    /ROLLBACK_DETECTED/,
  );
  assert.throws(
    () =>
      verifyDatabaseBoundCheckpoint(
        manifest,
        artifact,
        { ...signed.checkpoint, generation: "20" },
        signed.signature,
        publicKey,
        policy,
      ),
    /SIGNATURE_INVALID/,
  );
  assert.throws(
    () =>
      verifyDatabaseBoundCheckpoint(
        manifest,
        artifact,
        signed.checkpoint,
        signed.signature,
        publicKey,
        undefined,
      ),
    /INVALID_FORMAT/,
  );
  assert.throws(() =>
    parseDatabaseBoundCheckpoint({ ...signed.checkpoint, schema_version: 1 }),
  );
  assert.throws(() =>
    parseDatabaseBoundCheckpoint({
      ...signed.checkpoint,
      database_backup: undefined,
    }),
  );
  assert.throws(() =>
    parseDatabaseBoundCheckpoint({
      ...signed.checkpoint,
      extra: "injected",
    }),
  );
  assert.throws(() =>
    parseColdPgdataFingerprint({ ...artifact, file_count: 1 }),
  );
  assert.throws(() =>
    parseColdPgdataFingerprint({ ...artifact, byte_size: "01" }),
  );
  assert.throws(() =>
    parseColdPgdataFingerprint({ ...artifact, sha256: "not-hash" }),
  );
  assert.throws(() =>
    parseColdPgdataFingerprint({ ...artifact, kind: "logical-pg-dump" }),
  );
  assert.throws(() => parseColdPgdataFingerprint({ ...artifact, more: "x" }));
});

test("v2 exact snapshot fingerprint rejects replaced trusted public key and scope", () => {
  const otherKey = generateKeyPairSync("ed25519")
    .publicKey.export({ type: "spki", format: "pem" })
    .toString();
  const signed = signDatabaseBoundCheckpoint(
    manifest,
    artifact,
    {
      scope_id: scope,
      backup_id: backupId,
      generation: "20",
    },
    privateKey,
  );
  assert.throws(
    () =>
      verifyDatabaseBoundCheckpoint(
        manifest,
        artifact,
        signed.checkpoint,
        signed.signature,
        otherKey,
        policy,
      ),
    /SIGNATURE_INVALID/,
  );
  assert.throws(
    () =>
      verifyDatabaseBoundCheckpoint(
        manifest,
        artifact,
        signed.checkpoint,
        signed.signature,
        publicKey,
        { ...policy, scope_id: randomUUID() },
      ),
    /SCOPE_MISMATCH/,
  );
  assert.throws(
    () =>
      verifyDatabaseBoundCheckpoint(
        manifest,
        artifact,
        signed.checkpoint,
        signed.signature,
        publicKey,
        { ...policy, expected_backup_id: randomUUID() },
      ),
    /BACKUP_ID_MISMATCH/,
  );
});

test("physical PGDATA directory commitment covers exact files, bytes and fails on running marker", async () => {
  const temp = resolve(".local", "p1-db-backup-fingerprint-fixture");
  assert.equal(existsSync(temp), false, "never overwrite an existing fixture");
  await mkdir(join(temp, "global"), { recursive: true });
  try {
    await writeFile(join(temp, "PG_VERSION"), "17\n");
    await writeFile(join(temp, "global", "pg_control"), "fixture-control");
    let first = await fingerprintColdPgdata(temp);
    let second = await fingerprintColdPgdata(temp);
    assert.deepEqual(first, second);
    assert.equal(first.file_count, 2);
    assert.equal(
      first.byte_size,
      String(Buffer.byteLength("17\nfixture-control")),
    );
    assert.equal(first.kind, "postgres-pgdata-cold");
    await writeFile(join(temp, "global", "pg_control"), "fixture-contrOl");
    let tampered = await fingerprintColdPgdata(temp);
    assert.notEqual(first.sha256, tampered.sha256);
    await writeFile(join(temp, "postmaster.pid"), "running");
    await assert.rejects(() => fingerprintColdPgdata(temp), /RUNNING_MARKER/);
    await rm(join(temp, "postmaster.pid"));
    await rm(join(temp, "PG_VERSION"));
    await assert.rejects(
      () => fingerprintColdPgdata(temp),
      /REQUIRED_FILES_MISSING/,
    );
  } finally {
    await rm(temp, { recursive: true, force: false });
  }
});
