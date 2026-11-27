import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createHash } from "node:crypto";
import { createMediaManifest } from "../scripts/media-manifest";
import {
  signMediaManifest,
  parseMediaManifestSignature,
  verifyMediaManifestSignature,
} from "../scripts/media-manifest-signature";
import type { MediaIntegrityReport } from "../scripts/media-integrity";

const org = "11111111-1111-4111-8111-111111111111";
const media = "22222222-2222-4222-8222-222222222222";
const key = org + "/" + media + ".original";
const preview = org + "/" + media + ".webp";
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
function inventory() {
  const source: MediaIntegrityReport = {
    records_checked: 1,
    files_verified: 2,
    issues: [],
    fingerprints: { [preview]: hash("preview"), [key]: hash("original") },
  };
  return createMediaManifest(source);
}
function ephemeralKeypair() {
  const pair = generateKeyPairSync("ed25519");
  return {
    privateKeyPem: pair.privateKey
      .export({ format: "pem", type: "pkcs8" })
      .toString(),
    publicKeyPem: pair.publicKey
      .export({ format: "pem", type: "spki" })
      .toString(),
  };
}

test("Ed25519 signature verifies strict inventory with independently trusted public key", () => {
  const keys = ephemeralKeypair();
  const manifest = inventory();
  const proof = signMediaManifest(manifest, keys.privateKeyPem);
  assert.equal(proof.algorithm, "Ed25519");
  assert.equal(proof.signature.length, 86);
  assert.deepEqual(
    parseMediaManifestSignature(JSON.parse(JSON.stringify(proof))),
    proof,
  );
  assert.deepEqual(
    verifyMediaManifestSignature(manifest, proof, keys.publicKeyPem),
    manifest,
  );
  assert.deepEqual(
    verifyMediaManifestSignature(
      JSON.parse(JSON.stringify(manifest)),
      proof,
      keys.publicKeyPem,
    ),
    manifest,
  );
  assert.equal(JSON.stringify(proof).includes("PRIVATE KEY"), false);
});

test("synchronous forgery of media bytes plus unsigned inventory cannot pass trusted signature", () => {
  const keys = ephemeralKeypair();
  const manifest = inventory();
  const proof = signMediaManifest(manifest, keys.privateKeyPem);
  const altered = JSON.parse(JSON.stringify(manifest));
  altered.files[0].sha256 = hash("forged-media-with-same-size");
  assert.throws(
    () => verifyMediaManifestSignature(altered, proof, keys.publicKeyPem),
    /MEDIA_SIGNATURE_VERIFICATION_FAILED/,
  );
  // Reordering entries also changes the authenticated payload.
  const reordered = JSON.parse(JSON.stringify(manifest));
  reordered.files.reverse();
  assert.throws(
    () => verifyMediaManifestSignature(reordered, proof, keys.publicKeyPem),
    /MEDIA_SIGNATURE_VERIFICATION_FAILED/,
  );
  const injected = { ...manifest, new_field: "attacker" };
  assert.throws(() =>
    verifyMediaManifestSignature(injected, proof, keys.publicKeyPem),
  );
});

test("wrong key and forged signature fail closed", () => {
  const original = ephemeralKeypair();
  const impostor = ephemeralKeypair();
  const manifest = inventory();
  const proof = signMediaManifest(manifest, original.privateKeyPem);
  assert.throws(
    () => verifyMediaManifestSignature(manifest, proof, impostor.publicKeyPem),
    /MEDIA_SIGNATURE_VERIFICATION_FAILED/,
  );
  assert.throws(
    () =>
      verifyMediaManifestSignature(
        manifest,
        { ...proof, signature: "INVALID" },
        original.publicKeyPem,
      ),
    /MEDIA_SIGNATURE_INVALID_FORMAT/,
  );
  assert.throws(() =>
    verifyMediaManifestSignature(manifest, undefined, original.publicKeyPem),
  );
  assert.throws(
    () => verifyMediaManifestSignature(manifest, proof, "not PEM"),
    /INVALID_PUBLIC_KEY/,
  );
});

test("algorithm downgrade, injected fields and non-Ed25519 keys are rejected", () => {
  const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const rsaPublic = pair.publicKey
    .export({ type: "spki", format: "pem" })
    .toString();
  const rsaPrivate = pair.privateKey
    .export({ type: "pkcs8", format: "pem" })
    .toString();
  const keys = ephemeralKeypair();
  const manifest = inventory();
  const proof = signMediaManifest(manifest, keys.privateKeyPem);
  for (const invalid of [
    { ...proof, algorithm: "none" },
    { ...proof, algorithm: "RSA" },
    { ...proof, key_id: "untrusted" },
    { ...proof, schema_version: 2 },
    { ...proof, signature: proof.signature + "=" },
  ]) {
    assert.throws(() =>
      verifyMediaManifestSignature(manifest, invalid, keys.publicKeyPem),
    );
  }
  assert.throws(
    () => signMediaManifest(manifest, rsaPrivate),
    /UNSUPPORTED_PRIVATE_KEY/,
  );
  assert.throws(
    () => verifyMediaManifestSignature(manifest, proof, rsaPublic),
    /UNSUPPORTED_PUBLIC_KEY/,
  );
});
