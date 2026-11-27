import type { MediaIntegrityReport } from "./media-integrity";

/**
 * Deterministic, private backup inventory. The manifest must be protected by
 * the backup system and authenticated independently: a hash inside a mutable
 * manifest cannot prove its own authenticity.
 */
export type PrivateMediaManifest = {
  schema_version: 1;
  records_checked: number;
  files: { key: string; sha256: string }[];
};

export type MediaManifestComparison = {
  matches: boolean;
  missing_files: number;
  unexpected_files: number;
  hash_mismatches: number;
  record_count_mismatch: boolean;
};

const keyPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:original|webp|generated|generated\.webp)$/;
const hashPattern = /^[a-f0-9]{64}$/;

export function createMediaManifest(
  report: MediaIntegrityReport,
): PrivateMediaManifest {
  if (report.issues.length) throw new Error("MEDIA_MANIFEST_SCAN_HAS_ISSUES");
  if (
    !Number.isSafeInteger(report.records_checked) ||
    report.records_checked < 0
  )
    throw new Error("MEDIA_MANIFEST_INVALID_RECORD_COUNT");

  const files = Object.entries(report.fingerprints)
    .map(([key, sha256]) => ({ key, sha256 }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  if (
    files.length !== report.files_verified ||
    files.length !== report.records_checked * 2
  )
    throw new Error("MEDIA_MANIFEST_INCOMPLETE_SCAN");
  if (
    files.some(
      ({ key, sha256 }) => !keyPattern.test(key) || !hashPattern.test(sha256),
    )
  )
    throw new Error("MEDIA_MANIFEST_INVALID_ENTRY");
  return { schema_version: 1, records_checked: report.records_checked, files };
}

/** Reject malformed or incomplete manifests, including duplicate file keys. */
export function parseMediaManifest(raw: unknown): PrivateMediaManifest {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    throw new Error("MEDIA_MANIFEST_INVALID_FORMAT");
  const record = raw as Record<string, unknown>;
  if (
    Object.keys(record).sort().join(",") !==
      "files,records_checked,schema_version" ||
    record.schema_version !== 1 ||
    !Number.isSafeInteger(record.records_checked) ||
    (record.records_checked as number) < 0 ||
    !Array.isArray(record.files)
  )
    throw new Error("MEDIA_MANIFEST_INVALID_FORMAT");
  const n = record.records_checked as number;
  if (record.files.length !== n * 2 || n > 100_000)
    throw new Error("MEDIA_MANIFEST_INCOMPLETE_SCAN");

  const files: PrivateMediaManifest["files"] = [];
  const seen = new Set<string>();
  for (const entry of record.files) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry))
      throw new Error("MEDIA_MANIFEST_INVALID_ENTRY");
    const value = entry as Record<string, unknown>;
    if (
      Object.keys(value).sort().join(",") !== "key,sha256" ||
      typeof value.key !== "string" ||
      typeof value.sha256 !== "string" ||
      !keyPattern.test(value.key) ||
      !hashPattern.test(value.sha256) ||
      seen.has(value.key)
    )
      throw new Error("MEDIA_MANIFEST_INVALID_ENTRY");
    seen.add(value.key);
    files.push({ key: value.key, sha256: value.sha256 });
  }
  return { schema_version: 1, records_checked: n, files };
}

/**
 * Compare a trusted backup manifest to a freshly scanned restore.
 * Return counts only, never tenant names, object keys, or file contents.
 */
export function compareMediaManifest(
  restored: MediaIntegrityReport,
  trusted: unknown,
): MediaManifestComparison {
  const manifest = parseMediaManifest(trusted);
  // A missing/corrupt restored file is an explicit mismatch, not success.
  const reference = new Map(
    manifest.files.map((file) => [file.key, file.sha256]),
  );
  const current = new Map(Object.entries(restored.fingerprints));
  let missing = 0;
  let unexpected = 0;
  let changed = 0;
  for (const [key, hash] of reference) {
    const actual = current.get(key);
    if (actual === undefined) missing++;
    else if (actual !== hash) changed++;
  }
  for (const key of current.keys()) if (!reference.has(key)) unexpected++;
  const recordMismatch = restored.records_checked !== manifest.records_checked;
  return {
    matches:
      !restored.issues.length &&
      !missing &&
      !unexpected &&
      !changed &&
      !recordMismatch &&
      restored.files_verified === manifest.files.length,
    missing_files: missing,
    unexpected_files: unexpected,
    hash_mismatches: changed,
    record_count_mismatch: recordMismatch,
  };
}
