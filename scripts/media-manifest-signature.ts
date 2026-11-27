import {
  createPrivateKey,
  createPublicKey,
  sign as ed25519Sign,
  verify as ed25519Verify,
} from "node:crypto";
import {
  parseMediaManifest,
  type PrivateMediaManifest,
} from "./media-manifest";

/**
 * Ed25519 authenticator for a PRIVATE media inventory (no stored secrets).
 * The public key must be pinned via an independent, trusted channel.
 * A valid signature does NOT attest that the database snapshot is consistent,
 * current/fresh, or complete. Signed manifests can still be replayed.
 */
export type MediaManifestSignature = {
  schema_version: 1;
  algorithm: "Ed25519";
  signature: string; // canonical unpadded base64url, exactly 64 Ed25519 bytes
};

const domain = Buffer.from("AI-COMMERCE-OS/MEDIA-MANIFEST/1\n", "utf8");
const encodedSignature = /^[A-Za-z0-9_-]{86}$/;

function signedPayload(parsed: PrivateMediaManifest): Buffer {
  // Strict schemas and deterministic property order make input whitespace,
  // formatting, and field ordering irrelevant. File ordering is authenticated.
  const normalized = {
    schema_version: 1,
    records_checked: parsed.records_checked,
    files: parsed.files.map(({ key, sha256 }) => ({ key, sha256 })),
  };
  return Buffer.concat([
    domain,
    Buffer.from(JSON.stringify(normalized), "utf8"),
  ]);
}

export function parseMediaManifestSignature(
  raw: unknown,
): MediaManifestSignature {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new Error("MEDIA_SIGNATURE_INVALID_FORMAT");
  const record = raw as Record<string, unknown>;
  if (
    Object.keys(record).sort().join(",") !==
      "algorithm,schema_version,signature" ||
    record.schema_version !== 1 ||
    record.algorithm !== "Ed25519" ||
    typeof record.signature !== "string" ||
    !encodedSignature.test(record.signature) ||
    Buffer.from(record.signature, "base64url").length !== 64 ||
    Buffer.from(record.signature, "base64url").toString("base64url") !==
      record.signature
  )
    throw new Error("MEDIA_SIGNATURE_INVALID_FORMAT");
  return {
    schema_version: 1,
    algorithm: "Ed25519",
    signature: record.signature,
  };
}

/** Only invoke in a separately authorized, controlled backup signer. */
export function signMediaManifest(
  manifestRaw: unknown,
  privateKeyPem: string,
): MediaManifestSignature {
  const manifest = parseMediaManifest(manifestRaw);
  let key;
  try {
    key = createPrivateKey(privateKeyPem);
  } catch {
    throw new Error("MEDIA_SIGNATURE_INVALID_PRIVATE_KEY");
  }
  if (key.asymmetricKeyType !== "ed25519")
    throw new Error("MEDIA_SIGNATURE_UNSUPPORTED_PRIVATE_KEY");
  const signature = ed25519Sign(null, signedPayload(manifest), key).toString(
    "base64url",
  );
  return { schema_version: 1, algorithm: "Ed25519", signature };
}

/**
 * Fails closed: returns parsed inventory only after checking the supplied
 * signature against a PUBLIC key already trusted independently of the backup.
 * Do not accept a public key shipped only inside the same mutable backup.
 */
export function verifyMediaManifestSignature(
  manifestRaw: unknown,
  signatureRaw: unknown,
  trustedPublicKeyPem: string,
): PrivateMediaManifest {
  const manifest = parseMediaManifest(manifestRaw);
  const proof = parseMediaManifestSignature(signatureRaw);
  let key;
  try {
    key = createPublicKey(trustedPublicKeyPem);
  } catch {
    throw new Error("MEDIA_SIGNATURE_INVALID_PUBLIC_KEY");
  }
  if (key.asymmetricKeyType !== "ed25519")
    throw new Error("MEDIA_SIGNATURE_UNSUPPORTED_PUBLIC_KEY");
  const valid = ed25519Verify(
    null,
    signedPayload(manifest),
    key,
    Buffer.from(proof.signature, "base64url"),
  );
  if (!valid) throw new Error("MEDIA_SIGNATURE_VERIFICATION_FAILED");
  return manifest;
}
