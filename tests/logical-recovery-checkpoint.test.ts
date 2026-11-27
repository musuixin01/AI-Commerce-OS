import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rm, writeFile, readFile, symlink } from "node:fs/promises";
import { resolve, join } from "node:path";
import { createMediaManifest } from "../scripts/media-manifest";
import {
  fingerprintLogicalDump,
  parseLogicalRecoveryCheckpoint,
  parseLogicalBackupFingerprint,
  signLogicalRecoveryCheckpoint,
  verifyLogicalRecoveryCheckpoint,
} from "../scripts/logical-recovery-checkpoint";

const scope = "11111111-1111-4111-8111-111111111111";
const backupId = "22222222-2222-4222-8222-222222222222";
const mediaId = "33333333-3333-4333-8333-333333333333";
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const manifest = createMediaManifest({
  records_checked: 1,
  files_verified: 2,
  issues: [],
  fingerprints: {
    [scope + "/" + mediaId + ".original"]: hash("original"),
    [scope + "/" + mediaId + ".webp"]: hash("preview"),
  },
});
const pair = generateKeyPairSync("ed25519");
const privateKey = pair.privateKey
  .export({ type: "pkcs8", format: "pem" })
  .toString();
const publicKey = pair.publicKey
  .export({ type: "spki", format: "pem" })
  .toString();
const artifact = {
  kind: "postgres-custom-pgdmp" as const,
  sha256: hash("real-dump"),
  byte_size: "900719925",
};
const policy = {
  schema_version: 1,
  scope_id: scope,
  minimum_generation: "20",
  expected_backup_id: backupId,
};
const sign = (generation: string) =>
  signLogicalRecoveryCheckpoint(
    manifest,
    artifact,
    {
      scope_id: scope,
      backup_id: backupId,
      generation,
    },
    privateKey,
  );

test("v3 independently signs exact pg_dump bytes, media manifest and scope", () => {
  const signed = sign("20");
  assert.deepEqual(
    verifyLogicalRecoveryCheckpoint(
      manifest,
      artifact,
      signed.checkpoint,
      signed.signature,
      publicKey,
      policy,
    ),
    signed.checkpoint,
  );
  assert.equal(signed.checkpoint.schema_version, 3);
  assert.throws(
    () =>
      verifyLogicalRecoveryCheckpoint(
        manifest,
        { ...artifact, sha256: hash("altered-dump") },
        signed.checkpoint,
        signed.signature,
        publicKey,
        policy,
      ),
    /ARTIFACT_MISMATCH/,
  );
  assert.throws(
    () =>
      verifyLogicalRecoveryCheckpoint(
        manifest,
        { ...artifact, byte_size: "2" },
        signed.checkpoint,
        signed.signature,
        publicKey,
        policy,
      ),
    /ARTIFACT_MISMATCH/,
  );
  const changed = JSON.parse(JSON.stringify(manifest));
  changed.files[0].sha256 = hash("forged-media");
  assert.throws(
    () =>
      verifyLogicalRecoveryCheckpoint(
        changed,
        artifact,
        signed.checkpoint,
        signed.signature,
        publicKey,
        policy,
      ),
    /MEDIA_MISMATCH/,
  );
});

test("v3 rejects a VALID old signed backup and wrong identity / external key", () => {
  const signed = sign("19");
  assert.throws(
    () =>
      verifyLogicalRecoveryCheckpoint(
        manifest,
        artifact,
        signed.checkpoint,
        signed.signature,
        publicKey,
        policy,
      ),
    /ROLLBACK_DETECTED/,
  );
  const current = sign("20");
  const imposterKey = generateKeyPairSync("ed25519")
    .publicKey.export({ type: "spki", format: "pem" })
    .toString();
  assert.throws(
    () =>
      verifyLogicalRecoveryCheckpoint(
        manifest,
        artifact,
        current.checkpoint,
        current.signature,
        imposterKey,
        policy,
      ),
    /SIGNATURE_INVALID/,
  );
  assert.throws(
    () =>
      verifyLogicalRecoveryCheckpoint(
        manifest,
        artifact,
        current.checkpoint,
        current.signature,
        publicKey,
        { ...policy, scope_id: randomUUID() },
      ),
    /SCOPE_MISMATCH/,
  );
  assert.throws(
    () =>
      verifyLogicalRecoveryCheckpoint(
        manifest,
        artifact,
        current.checkpoint,
        current.signature,
        publicKey,
        { ...policy, expected_backup_id: randomUUID() },
      ),
    /BACKUP_ID_MISMATCH/,
  );
  assert.throws(
    () =>
      verifyLogicalRecoveryCheckpoint(
        manifest,
        artifact,
        current.checkpoint,
        current.signature,
        publicKey,
        undefined,
      ),
    /INVALID_FORMAT/,
  );
});

test("v3 refuses changed signed fields, schema downgrade and nonlogical artifact", () => {
  const signed = sign("20");
  for (const changed of [
    { ...signed.checkpoint, generation: "21" },
    { ...signed.checkpoint, backup_id: randomUUID() },
    { ...signed.checkpoint, scope_id: randomUUID() },
    { ...signed.checkpoint, manifest_sha256: hash("new") },
    {
      ...signed.checkpoint,
      database_backup: { ...artifact, sha256: hash("new") },
    },
  ])
    assert.throws(
      () =>
        verifyLogicalRecoveryCheckpoint(
          manifest,
          artifact,
          changed,
          signed.signature,
          publicKey,
          policy,
        ),
      /SIGNATURE_INVALID/,
    );
  for (const bad of [
    { ...signed.checkpoint, schema_version: 2 },
    { ...signed.checkpoint, generation: "01" },
    { ...signed.checkpoint, extra: "injected" },
    {
      ...signed.checkpoint,
      database_backup: {
        kind: "postgres-pgdata-cold",
        sha256: artifact.sha256,
        byte_size: artifact.byte_size,
      },
    },
  ])
    assert.throws(() => parseLogicalRecoveryCheckpoint(bad));
  for (const bad of [
    { ...artifact, byte_size: "0" },
    { ...artifact, byte_size: "01" },
    { ...artifact, byte_size: "1e6" },
    { ...artifact, sha256: "invalid" },
    { ...artifact, extra: "x" },
  ])
    assert.throws(() => parseLogicalBackupFingerprint(bad));
});

test("v3 uses a domain distinct from v1/v2 and refuses invalid signature representation", () => {
  const signed = sign("20");
  assert.throws(() =>
    verifyLogicalRecoveryCheckpoint(
      manifest,
      artifact,
      signed.checkpoint,
      { ...signed.signature, algorithm: "none" },
      publicKey,
      policy,
    ),
  );
  assert.throws(() =>
    verifyLogicalRecoveryCheckpoint(
      manifest,
      artifact,
      signed.checkpoint,
      { ...signed.signature, signature: "BAD" },
      publicKey,
      policy,
    ),
  );
  const previous = { ...signed.checkpoint, schema_version: 2 };
  assert.throws(() =>
    verifyLogicalRecoveryCheckpoint(
      manifest,
      artifact,
      previous,
      signed.signature,
      publicKey,
      policy,
    ),
  );
});

test("v3 read-only dump fingerprint checks real PGDMP magic, bytes and changes", async () => {
  const root = resolve(".local", "p1-logical-backup-fingerprint-fixture");
  assert.equal(existsSync(root), false, "never overwrite preexisting fixture");
  await mkdir(root, { recursive: false });
  try {
    const dump = join(root, "fixture.pgdump");
    const original = Buffer.from("PGDMP" + "synthetic-fixture-contents");
    await writeFile(dump, original, { flag: "wx" });
    const before = await fingerprintLogicalDump(dump);
    assert.equal(before.kind, "postgres-custom-pgdmp");
    assert.equal(
      before.sha256,
      createHash("sha256").update(original).digest("hex"),
    );
    assert.equal(before.byte_size, String(original.length));
    assert.deepEqual(await fingerprintLogicalDump(dump), before);
    const altered = Buffer.from(original);
    altered[7] ^= 1;
    await writeFile(dump, altered);
    assert.notEqual((await fingerprintLogicalDump(dump)).sha256, before.sha256);
    await writeFile(dump, Buffer.from("INVALID" + original.subarray(7)));
    await assert.rejects(
      () => fingerprintLogicalDump(dump),
      /NOT_CUSTOM_FORMAT/,
    );
    const link = join(root, "symbolic.pgdump");
    try {
      await symlink(dump, link, "file");
      await assert.rejects(() => fingerprintLogicalDump(link), /UNSAFE_FILE/);
    } catch (error) {
      // Windows may deny symlinks without Developer Mode; file/type checks
      // remain covered on systems that allow creating them.
      if ((error as NodeJS.ErrnoException).code !== "EPERM") throw error;
    }
    await assert.rejects(
      () => fingerprintLogicalDump(join(root, "missing")),
      /UNAVAILABLE/,
    );
  } finally {
    await rm(root, { recursive: true, force: false });
  }
});
