import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import type { MediaIntegrityReport } from "../scripts/media-integrity";
import { createMediaManifest } from "../scripts/media-manifest";
import {
  parseRecoveryCheckpoint,
  parseTrustedRecoveryPolicy,
  recoveryManifestDigest,
  signRecoveryCheckpoint,
  verifyRecoveryCheckpoint,
} from "../scripts/backup-recovery-checkpoint";

const scope = "11111111-1111-4111-8111-111111111111";
const oldId = "22222222-2222-4222-8222-222222222222";
const latestId = "33333333-3333-4333-8333-333333333333";
const media = "44444444-4444-4444-8444-444444444444";
const sum = (value: string) => createHash("sha256").update(value).digest("hex");

function inventory() {
  const report: MediaIntegrityReport = {
    records_checked: 1,
    files_verified: 2,
    issues: [],
    fingerprints: {
      [scope + "/" + media + ".original"]: sum("image"),
      [scope + "/" + media + ".webp"]: sum("preview"),
    },
  };
  return createMediaManifest(report);
}
function keys() {
  const pair = generateKeyPairSync("ed25519");
  return {
    privatePem: pair.privateKey
      .export({ type: "pkcs8", format: "pem" })
      .toString(),
    publicPem: pair.publicKey
      .export({ type: "spki", format: "pem" })
      .toString(),
  };
}

test("independently pinned minimum generation rejects an old VALID signed checkpoint", () => {
  const key = keys(),
    manifest = inventory();
  const old = signRecoveryCheckpoint(
    manifest,
    {
      scope_id: scope,
      backup_id: oldId,
      generation: "41",
    },
    key.privatePem,
  );
  const current = signRecoveryCheckpoint(
    manifest,
    {
      scope_id: scope,
      backup_id: latestId,
      generation: "42",
    },
    key.privatePem,
  );
  const policy = {
    schema_version: 1,
    scope_id: scope,
    minimum_generation: "42",
    expected_backup_id: latestId,
  };
  assert.equal(
    verifyRecoveryCheckpoint(
      manifest,
      current.checkpoint,
      current.signature,
      key.publicPem,
      policy,
    ).backup_id,
    latestId,
  );
  assert.throws(
    () =>
      verifyRecoveryCheckpoint(
        manifest,
        old.checkpoint,
        old.signature,
        key.publicPem,
        policy,
      ),
    /RECOVERY_CHECKPOINT_BACKUP_MISMATCH/,
  );
  assert.throws(
    () =>
      verifyRecoveryCheckpoint(
        manifest,
        old.checkpoint,
        old.signature,
        key.publicPem,
        { schema_version: 1, scope_id: scope, minimum_generation: "42" },
      ),
    /RECOVERY_CHECKPOINT_ROLLBACK_DETECTED/,
  );
});

test("checkpoint signature authenticates generation, scope, backup ID and manifest digest", () => {
  const key = keys(),
    manifest = inventory();
  const signed = signRecoveryCheckpoint(
    manifest,
    {
      scope_id: scope,
      backup_id: latestId,
      generation: "100",
    },
    key.privatePem,
  );
  const policy = {
    schema_version: 1,
    scope_id: scope,
    minimum_generation: "100",
  };
  for (const modified of [
    { ...signed.checkpoint, generation: "101" },
    { ...signed.checkpoint, backup_id: randomUUID() },
    { ...signed.checkpoint, scope_id: randomUUID() },
    { ...signed.checkpoint, manifest_sha256: sum("another-manifest") },
  ]) {
    assert.throws(
      () =>
        verifyRecoveryCheckpoint(
          manifest,
          modified,
          signed.signature,
          key.publicPem,
          policy,
        ),
      /SIGNATURE_INVALID/,
    );
  }
  const replacement = inventory();
  replacement.files[0].sha256 = sum("tampered-original");
  assert.throws(
    () =>
      verifyRecoveryCheckpoint(
        replacement,
        signed.checkpoint,
        signed.signature,
        key.publicPem,
        policy,
      ),
    /MANIFEST_MISMATCH/,
  );
});

test("wrong scope, wrong backup, different trusted key and missing policy all reject", () => {
  const key = keys(),
    otherKey = keys(),
    manifest = inventory();
  const signed = signRecoveryCheckpoint(
    manifest,
    {
      scope_id: scope,
      backup_id: latestId,
      generation: "9",
    },
    key.privatePem,
  );
  const policy = {
    schema_version: 1,
    scope_id: scope,
    minimum_generation: "9",
  };
  assert.throws(
    () =>
      verifyRecoveryCheckpoint(
        manifest,
        signed.checkpoint,
        signed.signature,
        otherKey.publicPem,
        policy,
      ),
    /SIGNATURE_INVALID/,
  );
  assert.throws(
    () =>
      verifyRecoveryCheckpoint(
        manifest,
        signed.checkpoint,
        signed.signature,
        key.publicPem,
        { ...policy, scope_id: randomUUID() },
      ),
    /SCOPE_MISMATCH/,
  );
  assert.throws(
    () =>
      verifyRecoveryCheckpoint(
        manifest,
        signed.checkpoint,
        signed.signature,
        key.publicPem,
        { ...policy, expected_backup_id: randomUUID() },
      ),
    /BACKUP_MISMATCH/,
  );
  assert.throws(
    () =>
      verifyRecoveryCheckpoint(
        manifest,
        signed.checkpoint,
        signed.signature,
        key.publicPem,
        undefined,
      ),
    /INVALID_FORMAT/,
  );
});

test("schema and counters reject downgrade, injection, unsafe generations and mixed types", () => {
  const key = keys(),
    manifest = inventory();
  const original = signRecoveryCheckpoint(
    manifest,
    {
      scope_id: scope,
      backup_id: latestId,
      generation: "90071992547409920",
    },
    key.privatePem,
  );
  const high = {
    schema_version: 1,
    scope_id: scope,
    minimum_generation: "90071992547409919",
  };
  assert.equal(
    verifyRecoveryCheckpoint(
      manifest,
      original.checkpoint,
      original.signature,
      key.publicPem,
      high,
    ).generation,
    "90071992547409920",
  );
  const forged = [
    { ...original.checkpoint, generation: "01" },
    { ...original.checkpoint, generation: 0 },
    { ...original.checkpoint, extra: "x" },
    { ...original.checkpoint, schema_version: 2 },
    { ...original.checkpoint, scope_id: "../escape" },
  ];
  for (const item of forged) assert.throws(() => parseRecoveryCheckpoint(item));
  for (const policy of [
    { ...high, minimum_generation: 0 },
    { ...high, minimum_generation: "00" },
    { ...high, backup_key: "untrusted" },
    { ...high, expected_backup_id: "../bad" },
    { ...high, schema_version: 2 },
  ])
    assert.throws(() => parseTrustedRecoveryPolicy(policy));
});

test("manifest digest is deterministic and valid signatures alone have no freshness authority", () => {
  const m = inventory(),
    shuffled = JSON.parse(JSON.stringify(m));
  assert.equal(
    recoveryManifestDigest(m),
    recoveryManifestDigest(JSON.parse(JSON.stringify(m))),
  );
  shuffled.files.reverse();
  assert.notEqual(recoveryManifestDigest(m), recoveryManifestDigest(shuffled));
  const key = keys(),
    old = signRecoveryCheckpoint(
      m,
      {
        scope_id: scope,
        backup_id: oldId,
        generation: "3",
      },
      key.privatePem,
    );
  // The policy is a required EXTERNAL input. A stale policy is not an
  // effective anti-replay anchor; never infer freshness from the signature.
  assert.equal(
    verifyRecoveryCheckpoint(m, old.checkpoint, old.signature, key.publicPem, {
      schema_version: 1,
      scope_id: scope,
      minimum_generation: "1",
    }).generation,
    "3",
  );
});
