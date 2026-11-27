import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign as ed25519Sign,
  verify as ed25519Verify,
} from "node:crypto";
import { parseMediaManifest } from "./media-manifest";
import { parseMediaManifestSignature } from "./media-manifest-signature";

/**
 * A separate, versioned signature over backup identity + the exact private
 * media inventory. A valid signature alone does NOT prevent replay.
 * The minimum generation and scope must be trusted OUTSIDE the backup set.
 */
export type RecoveryCheckpoint = {
  schema_version: 1;
  scope_id: string;
  backup_id: string;
  generation: string;
  manifest_sha256: string;
};

export type TrustedRecoveryPolicy = {
  schema_version: 1;
  scope_id: string;
  minimum_generation: string;
  expected_backup_id?: string;
};

type RecoveryCheckpointSignature = {
  schema_version: 1;
  algorithm: "Ed25519";
  signature: string;
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const generationPattern = /^[1-9][0-9]{0,18}$/;
const digest = /^[a-f0-9]{64}$/;
const domain = Buffer.from("AI-COMMERCE-OS/RECOVERY-CHECKPOINT/1\n", "utf8");
const manifestDomain = Buffer.from(
  "AI-COMMERCE-OS/RECOVERY-MANIFEST-DIGEST/1\n",
  "utf8",
);

function strictKeys(
  raw: unknown,
  keys: string[],
  optional: string[] = [],
): Record<string, unknown> {
  if (raw === null || Array.isArray(raw) || typeof raw !== "object")
    throw new Error("RECOVERY_CHECKPOINT_INVALID_FORMAT");
  const record = raw as Record<string, unknown>;
  if (
    !Object.keys(record).every((key) => [...keys, ...optional].includes(key)) ||
    !keys.every((key) => Object.hasOwn(record, key))
  )
    throw new Error("RECOVERY_CHECKPOINT_INVALID_FORMAT");
  return record;
}

function validUuid(value: unknown): value is string {
  return typeof value === "string" && uuid.test(value);
}
function validGeneration(value: unknown): value is string {
  return typeof value === "string" && generationPattern.test(value);
}

export function parseRecoveryCheckpoint(raw: unknown): RecoveryCheckpoint {
  const rec = strictKeys(raw, [
    "schema_version",
    "scope_id",
    "backup_id",
    "generation",
    "manifest_sha256",
  ]);
  if (
    rec.schema_version !== 1 ||
    !validUuid(rec.scope_id) ||
    !validUuid(rec.backup_id) ||
    !validGeneration(rec.generation) ||
    typeof rec.manifest_sha256 !== "string" ||
    !digest.test(rec.manifest_sha256)
  )
    throw new Error("RECOVERY_CHECKPOINT_INVALID_FORMAT");
  return {
    schema_version: 1,
    scope_id: rec.scope_id,
    backup_id: rec.backup_id,
    generation: rec.generation,
    manifest_sha256: rec.manifest_sha256,
  };
}

export function parseTrustedRecoveryPolicy(
  raw: unknown,
): TrustedRecoveryPolicy {
  const rec = strictKeys(
    raw,
    ["schema_version", "scope_id", "minimum_generation"],
    ["expected_backup_id"],
  );
  if (
    rec.schema_version !== 1 ||
    !validUuid(rec.scope_id) ||
    !validGeneration(rec.minimum_generation) ||
    (rec.expected_backup_id !== undefined && !validUuid(rec.expected_backup_id))
  )
    throw new Error("RECOVERY_POLICY_INVALID_FORMAT");
  return {
    schema_version: 1,
    scope_id: rec.scope_id,
    minimum_generation: rec.minimum_generation,
    ...(rec.expected_backup_id === undefined
      ? {}
      : { expected_backup_id: rec.expected_backup_id }),
  };
}

export function recoveryManifestDigest(raw: unknown): string {
  const manifest = parseMediaManifest(raw);
  const bytes = Buffer.from(
    JSON.stringify({
      schema_version: manifest.schema_version,
      records_checked: manifest.records_checked,
      files: manifest.files.map((file) => ({
        key: file.key,
        sha256: file.sha256,
      })),
    }),
    "utf8",
  );
  return createHash("sha256")
    .update(manifestDomain)
    .update(bytes)
    .digest("hex");
}

function payload(checkpoint: RecoveryCheckpoint): Buffer {
  return Buffer.concat([
    domain,
    Buffer.from(JSON.stringify(checkpoint), "utf8"),
  ]);
}

/** Used only by an explicitly authorized backup signing service (or test). */
export function signRecoveryCheckpoint(
  manifestRaw: unknown,
  identity: { scope_id: string; backup_id: string; generation: string },
  privateKeyPem: string,
): { checkpoint: RecoveryCheckpoint; signature: RecoveryCheckpointSignature } {
  const checkpoint = parseRecoveryCheckpoint({
    schema_version: 1,
    ...identity,
    manifest_sha256: recoveryManifestDigest(manifestRaw),
  });
  let key;
  try {
    key = createPrivateKey(privateKeyPem);
  } catch {
    throw new Error("RECOVERY_CHECKPOINT_INVALID_PRIVATE_KEY");
  }
  if (key.asymmetricKeyType !== "ed25519")
    throw new Error("RECOVERY_CHECKPOINT_UNSUPPORTED_KEY");
  const signature = ed25519Sign(null, payload(checkpoint), key).toString(
    "base64url",
  );
  return {
    checkpoint,
    signature: { schema_version: 1, algorithm: "Ed25519", signature },
  };
}

/**
 * Returns only after authenticity, manifest content, scope and external
 * anti-rollback minimum have all passed. Does not alter trusted policy state.
 * Caller must maintain a protected monotonic high-water anchor independently.
 */
export function verifyRecoveryCheckpoint(
  manifestRaw: unknown,
  checkpointRaw: unknown,
  signatureRaw: unknown,
  publicKeyPem: string,
  policyRaw: unknown,
): RecoveryCheckpoint {
  const checkpoint = parseRecoveryCheckpoint(checkpointRaw);
  const signature = parseMediaManifestSignature(signatureRaw);
  const policy = parseTrustedRecoveryPolicy(policyRaw);
  let key;
  try {
    key = createPublicKey(publicKeyPem);
  } catch {
    throw new Error("RECOVERY_CHECKPOINT_INVALID_PUBLIC_KEY");
  }
  if (key.asymmetricKeyType !== "ed25519")
    throw new Error("RECOVERY_CHECKPOINT_UNSUPPORTED_KEY");
  if (
    !ed25519Verify(
      null,
      payload(checkpoint),
      key,
      Buffer.from(signature.signature, "base64url"),
    )
  )
    throw new Error("RECOVERY_CHECKPOINT_SIGNATURE_INVALID");
  if (checkpoint.manifest_sha256 !== recoveryManifestDigest(manifestRaw))
    throw new Error("RECOVERY_CHECKPOINT_MANIFEST_MISMATCH");
  if (checkpoint.scope_id !== policy.scope_id)
    throw new Error("RECOVERY_CHECKPOINT_SCOPE_MISMATCH");
  if (
    policy.expected_backup_id !== undefined &&
    checkpoint.backup_id !== policy.expected_backup_id
  )
    throw new Error("RECOVERY_CHECKPOINT_BACKUP_MISMATCH");
  if (BigInt(checkpoint.generation) < BigInt(policy.minimum_generation))
    throw new Error("RECOVERY_CHECKPOINT_ROLLBACK_DETECTED");
  return checkpoint;
}
