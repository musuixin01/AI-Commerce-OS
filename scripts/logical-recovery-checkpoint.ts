/**
 * P1 logical PostgreSQL -Fc backup authenticity, distinct from the v2 cold
 * PGDATA format. Does not sign a live DB or assert media snapshot consistency.
 *
 * Neither this module nor the verifier creates real keys or mutates backups.
 * The trusted public key and anti-rollback policy MUST be pinned separately.
 */
import {
  createPrivateKey,
  createPublicKey,
  sign as edSign,
  verify as edVerify,
} from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, open } from "node:fs/promises";
import {
  parseTrustedRecoveryPolicy,
  recoveryManifestDigest,
} from "./backup-recovery-checkpoint";
import {
  parseMediaManifestSignature,
  type MediaManifestSignature,
} from "./media-manifest-signature";
import { createHash } from "node:crypto";

export type LogicalBackupFingerprint = {
  kind: "postgres-custom-pgdmp";
  sha256: string;
  byte_size: string;
};

export type LogicalRecoveryCheckpoint = {
  schema_version: 3;
  scope_id: string;
  backup_id: string;
  generation: string;
  manifest_sha256: string;
  database_backup: LogicalBackupFingerprint;
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const generation = /^[1-9][0-9]{0,18}$/;
const positiveSize = /^[1-9][0-9]*$/;
const sha = /^[0-9a-f]{64}$/;
const maxDumpBytes = 100n * 1024n ** 3n;
const domain = Buffer.from(
  "AI-COMMERCE-OS/LOGICAL-RECOVERY-CHECKPOINT/3\n",
  "utf8",
);

function exact(raw: unknown, keys: string[]): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new Error("LOGICAL_CHECKPOINT_INVALID_FORMAT");
  const value = raw as Record<string, unknown>;
  if (
    Object.keys(value).length !== keys.length ||
    !keys.every((key) => Object.hasOwn(value, key))
  )
    throw new Error("LOGICAL_CHECKPOINT_INVALID_FORMAT");
  return value;
}

export function parseLogicalBackupFingerprint(
  raw: unknown,
): LogicalBackupFingerprint {
  const value = exact(raw, ["kind", "sha256", "byte_size"]);
  if (
    value.kind !== "postgres-custom-pgdmp" ||
    typeof value.sha256 !== "string" ||
    !sha.test(value.sha256) ||
    typeof value.byte_size !== "string" ||
    !positiveSize.test(value.byte_size) ||
    BigInt(value.byte_size) > maxDumpBytes
  )
    throw new Error("LOGICAL_CHECKPOINT_INVALID_FINGERPRINT");
  return {
    kind: "postgres-custom-pgdmp",
    sha256: value.sha256,
    byte_size: value.byte_size,
  };
}

export function parseLogicalRecoveryCheckpoint(
  raw: unknown,
): LogicalRecoveryCheckpoint {
  const value = exact(raw, [
    "schema_version",
    "scope_id",
    "backup_id",
    "generation",
    "manifest_sha256",
    "database_backup",
  ]);
  if (
    value.schema_version !== 3 ||
    typeof value.scope_id !== "string" ||
    !uuid.test(value.scope_id) ||
    typeof value.backup_id !== "string" ||
    !uuid.test(value.backup_id) ||
    typeof value.generation !== "string" ||
    !generation.test(value.generation) ||
    typeof value.manifest_sha256 !== "string" ||
    !sha.test(value.manifest_sha256)
  )
    throw new Error("LOGICAL_CHECKPOINT_INVALID_FORMAT");
  return {
    schema_version: 3,
    scope_id: value.scope_id,
    backup_id: value.backup_id,
    generation: value.generation,
    manifest_sha256: value.manifest_sha256,
    database_backup: parseLogicalBackupFingerprint(value.database_backup),
  };
}

/** Hash the exact bytes of an existing, regular PostgreSQL custom dump. */
export async function fingerprintLogicalDump(
  file: string,
): Promise<LogicalBackupFingerprint> {
  const before = await lstat(file).catch(() => {
    throw new Error("LOGICAL_DUMP_UNAVAILABLE");
  });
  if (
    !before.isFile() ||
    before.isSymbolicLink() ||
    before.size < 6 ||
    BigInt(before.size) > maxDumpBytes
  )
    throw new Error("LOGICAL_DUMP_UNSAFE_FILE");
  // Only recognize PostgreSQL -Fc, never silently accept another artifact.
  const handle = await open(file, "r");
  try {
    const first = Buffer.alloc(5);
    const { bytesRead } = await handle.read(first, 0, 5, 0);
    if (bytesRead !== 5 || first.toString("ascii") !== "PGDMP")
      throw new Error("LOGICAL_DUMP_NOT_CUSTOM_FORMAT");
  } finally {
    await handle.close();
  }
  const hash = createHash("sha256");
  let length = 0n;
  for await (const chunk of createReadStream(file)) {
    length += BigInt((chunk as Buffer).length);
    if (length > maxDumpBytes) throw new Error("LOGICAL_DUMP_TOO_LARGE");
    hash.update(chunk as Buffer);
  }
  const after = await lstat(file);
  if (
    !after.isFile() ||
    after.isSymbolicLink() ||
    before.size !== after.size ||
    before.mtimeMs !== after.mtimeMs ||
    length !== BigInt(after.size)
  )
    throw new Error("LOGICAL_DUMP_FILE_CHANGED");
  return {
    kind: "postgres-custom-pgdmp",
    sha256: hash.digest("hex"),
    byte_size: length.toString(),
  };
}

function payload(checkpoint: LogicalRecoveryCheckpoint): Buffer {
  return Buffer.concat([
    domain,
    Buffer.from(JSON.stringify(checkpoint), "utf8"),
  ]);
}

/** Must be called by an authorized signer; never persist secrets in backup. */
export function signLogicalRecoveryCheckpoint(
  manifest: unknown,
  fingerprintRaw: unknown,
  identity: { scope_id: string; backup_id: string; generation: string },
  privateKeyPem: string,
): {
  checkpoint: LogicalRecoveryCheckpoint;
  signature: MediaManifestSignature;
} {
  const checkpoint = parseLogicalRecoveryCheckpoint({
    schema_version: 3,
    ...identity,
    manifest_sha256: recoveryManifestDigest(manifest),
    database_backup: parseLogicalBackupFingerprint(fingerprintRaw),
  });
  let key;
  try {
    key = createPrivateKey(privateKeyPem);
  } catch {
    throw new Error("LOGICAL_CHECKPOINT_INVALID_PRIVATE_KEY");
  }
  if (key.asymmetricKeyType !== "ed25519")
    throw new Error("LOGICAL_CHECKPOINT_UNSUPPORTED_PRIVATE_KEY");
  return {
    checkpoint,
    signature: {
      schema_version: 1,
      algorithm: "Ed25519",
      signature: edSign(null, payload(checkpoint), key).toString("base64url"),
    },
  };
}

/** Verifies artifact, signer, media, backup ID and trusted external high-water. */
export function verifyLogicalRecoveryCheckpoint(
  manifest: unknown,
  fingerprintRaw: unknown,
  checkpointRaw: unknown,
  signatureRaw: unknown,
  publicKeyPem: string,
  policyRaw: unknown,
): LogicalRecoveryCheckpoint {
  const checkpoint = parseLogicalRecoveryCheckpoint(checkpointRaw);
  const fingerprint = parseLogicalBackupFingerprint(fingerprintRaw);
  const proof = parseMediaManifestSignature(signatureRaw);
  const policy = parseTrustedRecoveryPolicy(policyRaw);
  let key;
  try {
    key = createPublicKey(publicKeyPem);
  } catch {
    throw new Error("LOGICAL_CHECKPOINT_INVALID_PUBLIC_KEY");
  }
  if (key.asymmetricKeyType !== "ed25519")
    throw new Error("LOGICAL_CHECKPOINT_UNSUPPORTED_PUBLIC_KEY");
  if (
    !edVerify(
      null,
      payload(checkpoint),
      key,
      Buffer.from(proof.signature, "base64url"),
    )
  )
    throw new Error("LOGICAL_CHECKPOINT_SIGNATURE_INVALID");
  if (checkpoint.manifest_sha256 !== recoveryManifestDigest(manifest))
    throw new Error("LOGICAL_CHECKPOINT_MEDIA_MISMATCH");
  if (
    checkpoint.database_backup.sha256 !== fingerprint.sha256 ||
    checkpoint.database_backup.byte_size !== fingerprint.byte_size
  )
    throw new Error("LOGICAL_CHECKPOINT_ARTIFACT_MISMATCH");
  if (checkpoint.scope_id !== policy.scope_id)
    throw new Error("LOGICAL_CHECKPOINT_SCOPE_MISMATCH");
  if (
    policy.expected_backup_id !== undefined &&
    checkpoint.backup_id !== policy.expected_backup_id
  )
    throw new Error("LOGICAL_CHECKPOINT_BACKUP_ID_MISMATCH");
  if (BigInt(checkpoint.generation) < BigInt(policy.minimum_generation))
    throw new Error("LOGICAL_CHECKPOINT_ROLLBACK_DETECTED");
  return checkpoint;
}
