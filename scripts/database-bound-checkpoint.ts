/**
 * V2 signed recovery checkpoint: a private media manifest AND the exact bytes
 * of a stopped PostgreSQL physical backup are committed under one signature.
 * Unlike the v1 media-only checkpoint, v2 never accepts a missing DB artifact.
 *
 * A separately pinned public key and monotonic policy remain mandatory.
 * This proves input integrity, NOT snapshot atomicity or production readiness.
 */
import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import {
  parseTrustedRecoveryPolicy,
  recoveryManifestDigest,
} from "./backup-recovery-checkpoint";
import {
  parseMediaManifestSignature,
  type MediaManifestSignature,
} from "./media-manifest-signature";
import type { ColdPgdataFingerprint } from "./database-backup-fingerprint";

export type DatabaseBoundCheckpoint = {
  schema_version: 2;
  scope_id: string;
  backup_id: string;
  generation: string;
  manifest_sha256: string;
  database_backup: ColdPgdataFingerprint;
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const decimal = /^[1-9][0-9]{0,18}$/;
const zeroOrPositive = /^(0|[1-9][0-9]*)$/;
const sha256 = /^[0-9a-f]{64}$/;
const domain = Buffer.from("AI-COMMERCE-OS/DB-BOUND-RECOVERY-CHECKPOINT/2\n");

function exactFields(
  raw: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw))
    throw new Error("DATABASE_CHECKPOINT_INVALID_FORMAT");
  const record = raw as Record<string, unknown>;
  if (
    Object.keys(record).length !== keys.length ||
    !keys.every((key) => Object.hasOwn(record, key))
  )
    throw new Error("DATABASE_CHECKPOINT_INVALID_FORMAT");
  return record;
}

export function parseColdPgdataFingerprint(
  raw: unknown,
): ColdPgdataFingerprint {
  const record = exactFields(raw, [
    "kind",
    "sha256",
    "byte_size",
    "file_count",
  ]);
  if (
    record.kind !== "postgres-pgdata-cold" ||
    typeof record.sha256 !== "string" ||
    !sha256.test(record.sha256) ||
    typeof record.byte_size !== "string" ||
    !zeroOrPositive.test(record.byte_size) ||
    !Number.isSafeInteger(record.file_count) ||
    (record.file_count as number) < 2 ||
    (record.file_count as number) > 100_000
  )
    throw new Error("DATABASE_CHECKPOINT_INVALID_FINGERPRINT");
  return {
    kind: "postgres-pgdata-cold",
    sha256: record.sha256,
    byte_size: record.byte_size,
    file_count: record.file_count as number,
  };
}

export function parseDatabaseBoundCheckpoint(
  raw: unknown,
): DatabaseBoundCheckpoint {
  const record = exactFields(raw, [
    "schema_version",
    "scope_id",
    "backup_id",
    "generation",
    "manifest_sha256",
    "database_backup",
  ]);
  if (
    record.schema_version !== 2 ||
    typeof record.scope_id !== "string" ||
    !uuid.test(record.scope_id) ||
    typeof record.backup_id !== "string" ||
    !uuid.test(record.backup_id) ||
    typeof record.generation !== "string" ||
    !decimal.test(record.generation) ||
    typeof record.manifest_sha256 !== "string" ||
    !sha256.test(record.manifest_sha256)
  )
    throw new Error("DATABASE_CHECKPOINT_INVALID_FORMAT");
  return {
    schema_version: 2,
    scope_id: record.scope_id,
    backup_id: record.backup_id,
    generation: record.generation,
    manifest_sha256: record.manifest_sha256,
    database_backup: parseColdPgdataFingerprint(record.database_backup),
  };
}

function dataToSign(checkpoint: DatabaseBoundCheckpoint): Buffer {
  return Buffer.concat([
    domain,
    Buffer.from(JSON.stringify(checkpoint), "utf8"),
  ]);
}

/** Backup service only; never persist keys in the repository or backup bundle. */
export function signDatabaseBoundCheckpoint(
  mediaManifestRaw: unknown,
  databaseBackup: ColdPgdataFingerprint,
  identity: { scope_id: string; backup_id: string; generation: string },
  privateKeyPem: string,
): { checkpoint: DatabaseBoundCheckpoint; signature: MediaManifestSignature } {
  const checkpoint = parseDatabaseBoundCheckpoint({
    schema_version: 2,
    scope_id: identity.scope_id,
    backup_id: identity.backup_id,
    generation: identity.generation,
    manifest_sha256: recoveryManifestDigest(mediaManifestRaw),
    database_backup: databaseBackup,
  });
  let privateKey;
  try {
    privateKey = createPrivateKey(privateKeyPem);
  } catch {
    throw new Error("DATABASE_CHECKPOINT_INVALID_PRIVATE_KEY");
  }
  if (privateKey.asymmetricKeyType !== "ed25519")
    throw new Error("DATABASE_CHECKPOINT_UNSUPPORTED_PRIVATE_KEY");
  return {
    checkpoint,
    signature: {
      schema_version: 1,
      algorithm: "Ed25519",
      signature: sign(null, dataToSign(checkpoint), privateKey).toString(
        "base64url",
      ),
    },
  };
}

/** A valid result is only as fresh as independently supplied policy. */
export function verifyDatabaseBoundCheckpoint(
  mediaManifestRaw: unknown,
  dbBackup: ColdPgdataFingerprint,
  checkpointRaw: unknown,
  signatureRaw: unknown,
  trustedPublicKeyPem: string,
  trustedPolicyRaw: unknown,
): DatabaseBoundCheckpoint {
  const checkpoint = parseDatabaseBoundCheckpoint(checkpointRaw);
  const proof = parseMediaManifestSignature(signatureRaw);
  const policy = parseTrustedRecoveryPolicy(trustedPolicyRaw);
  let publicKey;
  try {
    publicKey = createPublicKey(trustedPublicKeyPem);
  } catch {
    throw new Error("DATABASE_CHECKPOINT_INVALID_PUBLIC_KEY");
  }
  if (publicKey.asymmetricKeyType !== "ed25519")
    throw new Error("DATABASE_CHECKPOINT_UNSUPPORTED_PUBLIC_KEY");
  if (
    !verify(
      null,
      dataToSign(checkpoint),
      publicKey,
      Buffer.from(proof.signature, "base64url"),
    )
  )
    throw new Error("DATABASE_CHECKPOINT_SIGNATURE_INVALID");
  if (checkpoint.manifest_sha256 !== recoveryManifestDigest(mediaManifestRaw))
    throw new Error("DATABASE_CHECKPOINT_MEDIA_MISMATCH");
  const fingerprint = parseColdPgdataFingerprint(dbBackup);
  if (
    JSON.stringify(checkpoint.database_backup) !== JSON.stringify(fingerprint)
  )
    throw new Error("DATABASE_CHECKPOINT_ARTIFACT_MISMATCH");
  if (checkpoint.scope_id !== policy.scope_id)
    throw new Error("DATABASE_CHECKPOINT_SCOPE_MISMATCH");
  if (
    policy.expected_backup_id !== undefined &&
    checkpoint.backup_id !== policy.expected_backup_id
  )
    throw new Error("DATABASE_CHECKPOINT_BACKUP_ID_MISMATCH");
  if (BigInt(checkpoint.generation) < BigInt(policy.minimum_generation))
    throw new Error("DATABASE_CHECKPOINT_ROLLBACK_DETECTED");
  return checkpoint;
}
