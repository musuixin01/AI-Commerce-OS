import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { MediaIntegrityReport } from "../scripts/media-integrity";
import {
  compareMediaManifest,
  createMediaManifest,
  parseMediaManifest,
} from "../scripts/media-manifest";

const org = "11111111-1111-4111-8111-111111111111";
const asset = "22222222-2222-4222-8222-222222222222";
const key1 = org + "/" + asset + ".original";
const key2 = org + "/" + asset + ".webp";
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");

function validReport(): MediaIntegrityReport {
  return {
    records_checked: 1,
    files_verified: 2,
    issues: [],
    fingerprints: {
      [key2]: hash("preview"),
      [key1]: hash("original"),
    },
  };
}

test("media manifests are stable, strict and accurately compare restored content", () => {
  const original = validReport();
  const manifest = createMediaManifest(original);
  assert.deepEqual(
    manifest.files.map((file) => file.key),
    [key1, key2],
  );
  assert.deepEqual(
    parseMediaManifest(JSON.parse(JSON.stringify(manifest))),
    manifest,
  );
  assert.deepEqual(compareMediaManifest(validReport(), manifest), {
    matches: true,
    missing_files: 0,
    unexpected_files: 0,
    hash_mismatches: 0,
    record_count_mismatch: false,
  });

  const damagedPreview = validReport();
  damagedPreview.fingerprints[key2] = hash("preview changed same-length");
  const previewResult = compareMediaManifest(damagedPreview, manifest);
  assert.equal(previewResult.matches, false);
  assert.equal(previewResult.hash_mismatches, 1);

  const missing = validReport();
  delete missing.fingerprints[key1];
  missing.files_verified = 1;
  missing.issues.push({ media_id: asset, file: "original", reason: "MISSING" });
  const missingResult = compareMediaManifest(missing, manifest);
  assert.equal(missingResult.matches, false);
  assert.equal(missingResult.missing_files, 1);

  const unexpected = validReport();
  const extraId = "33333333-3333-4333-8333-333333333333";
  unexpected.fingerprints[org + "/" + extraId + ".original"] = hash("other");
  unexpected.files_verified = 3;
  const extraResult = compareMediaManifest(unexpected, manifest);
  assert.equal(extraResult.matches, false);
  assert.equal(extraResult.unexpected_files, 1);

  const differentDatabase = validReport();
  differentDatabase.records_checked = 2;
  assert.equal(
    compareMediaManifest(differentDatabase, manifest).record_count_mismatch,
    true,
  );

  assert.ok(
    !JSON.stringify(compareMediaManifest(damagedPreview, manifest)).includes(
      asset,
    ),
    "comparison summary must not disclose object IDs",
  );
});

test("media manifests fail closed on partial scans and tampered inventory metadata", () => {
  const source = validReport();
  const manifest = createMediaManifest(source);

  const brokenScan = validReport();
  brokenScan.files_verified = 1;
  assert.throws(() => createMediaManifest(brokenScan), /INCOMPLETE_SCAN/);
  brokenScan.files_verified = 2;
  brokenScan.issues.push({
    media_id: asset,
    file: "original",
    reason: "UNREADABLE",
  });
  assert.throws(() => createMediaManifest(brokenScan), /SCAN_HAS_ISSUES/);

  const invalidEntries = [
    { ...manifest, schema_version: 2 },
    { ...manifest, files: manifest.files.slice(0, 1) },
    { ...manifest, files: [manifest.files[0], manifest.files[0]] },
    {
      ...manifest,
      files: [{ ...manifest.files[0], key: "../escape" }, manifest.files[1]],
    },
    {
      ...manifest,
      files: [{ ...manifest.files[0], sha256: "short" }, manifest.files[1]],
    },
    { ...manifest, database_password: "should-not-be-here" },
  ];
  for (const invalid of invalidEntries)
    assert.throws(() => parseMediaManifest(invalid));

  assert.deepEqual(
    parseMediaManifest({
      schema_version: 1,
      records_checked: 0,
      files: [],
    }),
    { schema_version: 1, records_checked: 0, files: [] },
  );
});
