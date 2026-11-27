import { lstat, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pool } from "../services/api/src/db";
import { LocalMediaStore } from "../services/api/src/media-store";
import { verifyPrivateMedia } from "./media-integrity";
import { compareMediaManifest } from "./media-manifest";
import { verifyMediaManifestSignature } from "./media-manifest-signature";
import { verifyRecoveryCheckpoint } from "./backup-recovery-checkpoint";
import { fingerprintColdPgdata } from "./database-backup-fingerprint";
import { verifyDatabaseBoundCheckpoint } from "./database-bound-checkpoint";
import {
  fingerprintLogicalDump,
  verifyLogicalRecoveryCheckpoint,
} from "./logical-recovery-checkpoint";

/** Read only a plain file with bounded size, rejecting obvious links. */
async function readBoundedPrivateFile(file: string, maxBytes: number) {
  const stat = await lstat(file).catch(() => {
    throw new Error("MEDIA_VERIFY_INPUT_UNAVAILABLE");
  });
  if (
    !stat.isFile() ||
    stat.isSymbolicLink() ||
    stat.size < 1 ||
    stat.size > maxBytes
  )
    throw new Error("MEDIA_VERIFY_INPUT_UNSAFE_FILE");
  const bytes = await readFile(file);
  if (bytes.length > maxBytes) throw new Error("MEDIA_VERIFY_INPUT_TOO_LARGE");
  return bytes.toString("utf8");
}

// Explicit opt-in: this command only SELECTs database records and reads files.
// The normal project .local/runtime.json may target a non-test database.
async function main() {
  const args = process.argv.slice(2);
  const usage =
    "Usage: npm run media:verify -- --read-only [--media-root DIRECTORY] [--trusted-manifest JSON --manifest-signature JSON --trusted-public-key PEM] [(--recovery-checkpoint JSON --checkpoint-signature JSON | --database-checkpoint JSON --database-checkpoint-signature JSON --cold-pgdata DIRECTORY | --logical-checkpoint JSON --logical-checkpoint-signature JSON --logical-dump FILE) --trusted-recovery-policy EXTERNAL_JSON]";
  if (args[0] !== "--read-only") throw new Error(usage);
  let mediaRoot: string | undefined;
  let manifestFile: string | undefined;
  let signatureFile: string | undefined;
  let publicKeyFile: string | undefined;
  let checkpointFile: string | undefined;
  let checkpointSignatureFile: string | undefined;
  let recoveryPolicyFile: string | undefined;
  let databaseCheckpointFile: string | undefined;
  let databaseCheckpointSignatureFile: string | undefined;
  let coldPgdataDir: string | undefined;
  let logicalCheckpointFile: string | undefined;
  let logicalCheckpointSignatureFile: string | undefined;
  let logicalDumpFile: string | undefined;
  for (let i = 1; i < args.length; i += 2) {
    const flag = args[i],
      value = args[i + 1];
    if (!value || value.startsWith("--")) throw new Error(usage);
    if (flag === "--media-root" && !mediaRoot) mediaRoot = resolve(value);
    else if (flag === "--trusted-manifest" && !manifestFile)
      manifestFile = resolve(value);
    else if (flag === "--manifest-signature" && !signatureFile)
      signatureFile = resolve(value);
    else if (flag === "--trusted-public-key" && !publicKeyFile)
      publicKeyFile = resolve(value);
    else if (flag === "--recovery-checkpoint" && !checkpointFile)
      checkpointFile = resolve(value);
    else if (flag === "--checkpoint-signature" && !checkpointSignatureFile)
      checkpointSignatureFile = resolve(value);
    else if (flag === "--trusted-recovery-policy" && !recoveryPolicyFile)
      recoveryPolicyFile = resolve(value);
    else if (flag === "--database-checkpoint" && !databaseCheckpointFile)
      databaseCheckpointFile = resolve(value);
    else if (
      flag === "--database-checkpoint-signature" &&
      !databaseCheckpointSignatureFile
    )
      databaseCheckpointSignatureFile = resolve(value);
    else if (flag === "--cold-pgdata" && !coldPgdataDir)
      coldPgdataDir = resolve(value);
    else if (flag === "--logical-checkpoint" && !logicalCheckpointFile)
      logicalCheckpointFile = resolve(value);
    else if (
      flag === "--logical-checkpoint-signature" &&
      !logicalCheckpointSignatureFile
    )
      logicalCheckpointSignatureFile = resolve(value);
    else if (flag === "--logical-dump" && !logicalDumpFile)
      logicalDumpFile = resolve(value);
    else throw new Error(usage);
  }
  // A backup cannot declare its own key trusted. All three files must be
  // supplied explicitly, with the public key pinned out-of-band.
  if (
    Boolean(manifestFile) !== Boolean(signatureFile) ||
    Boolean(manifestFile) !== Boolean(publicKeyFile)
  )
    throw new Error("MEDIA_MANIFEST_SIGNATURE_REQUIRED");
  const hasLegacyCheckpoint = Boolean(
    checkpointFile || checkpointSignatureFile,
  );
  const hasDatabaseCheckpoint = Boolean(
    databaseCheckpointFile || databaseCheckpointSignatureFile || coldPgdataDir,
  );
  const hasLogicalCheckpoint = Boolean(
    logicalCheckpointFile || logicalCheckpointSignatureFile || logicalDumpFile,
  );
  const hasCheckpoint = Boolean(
    hasLegacyCheckpoint ||
    hasDatabaseCheckpoint ||
    hasLogicalCheckpoint ||
    recoveryPolicyFile,
  );
  if (
    Number(hasLegacyCheckpoint) +
      Number(hasDatabaseCheckpoint) +
      Number(hasLogicalCheckpoint) >
      1 ||
    (hasCheckpoint &&
      (!manifestFile ||
        !signatureFile ||
        !publicKeyFile ||
        !recoveryPolicyFile ||
        (hasLegacyCheckpoint &&
          (!checkpointFile || !checkpointSignatureFile)) ||
        (hasDatabaseCheckpoint &&
          (!databaseCheckpointFile ||
            !databaseCheckpointSignatureFile ||
            !coldPgdataDir)) ||
        (hasLogicalCheckpoint &&
          (!logicalCheckpointFile ||
            !logicalCheckpointSignatureFile ||
            !logicalDumpFile)) ||
        (!hasLegacyCheckpoint &&
          !hasDatabaseCheckpoint &&
          !hasLogicalCheckpoint)))
  )
    throw new Error("RECOVERY_CHECKPOINT_ALL_INPUTS_REQUIRED");
  try {
    let trusted: unknown;
    let checkpointVerified = false;
    let databaseArtifactVerified = false;
    let logicalArtifactVerified = false;
    if (manifestFile && signatureFile && publicKeyFile) {
      const manifestText = await readBoundedPrivateFile(
        manifestFile,
        64 * 1024 * 1024,
      );
      const signatureText = await readBoundedPrivateFile(signatureFile, 8192);
      const publicKeyPem = await readBoundedPrivateFile(publicKeyFile, 16384);
      let manifestRaw: unknown, signatureRaw: unknown;
      try {
        manifestRaw = JSON.parse(manifestText);
        signatureRaw = JSON.parse(signatureText);
      } catch {
        throw new Error("MEDIA_SIGNATURE_INVALID_JSON");
      }
      trusted = verifyMediaManifestSignature(
        manifestRaw,
        signatureRaw,
        publicKeyPem,
      );
      if (hasLegacyCheckpoint) {
        const [checkpointText, proofText, policyText] = await Promise.all([
          readBoundedPrivateFile(checkpointFile!, 8192),
          readBoundedPrivateFile(checkpointSignatureFile!, 8192),
          readBoundedPrivateFile(recoveryPolicyFile!, 8192),
        ]);
        let checkpointRaw: unknown, proofRaw: unknown, policyRaw: unknown;
        try {
          checkpointRaw = JSON.parse(checkpointText);
          proofRaw = JSON.parse(proofText);
          policyRaw = JSON.parse(policyText);
        } catch {
          throw new Error("RECOVERY_CHECKPOINT_INVALID_JSON");
        }
        verifyRecoveryCheckpoint(
          trusted,
          checkpointRaw,
          proofRaw,
          publicKeyPem,
          policyRaw,
        );
        checkpointVerified = true;
      }
      if (hasDatabaseCheckpoint) {
        const [checkpointText, proofText, policyText] = await Promise.all([
          readBoundedPrivateFile(databaseCheckpointFile!, 8192),
          readBoundedPrivateFile(databaseCheckpointSignatureFile!, 8192),
          readBoundedPrivateFile(recoveryPolicyFile!, 8192),
        ]);
        let checkpointRaw: unknown, proofRaw: unknown, policyRaw: unknown;
        try {
          checkpointRaw = JSON.parse(checkpointText);
          proofRaw = JSON.parse(proofText);
          policyRaw = JSON.parse(policyText);
        } catch {
          throw new Error("DATABASE_CHECKPOINT_INVALID_JSON");
        }
        // The directory must be a stopped, independently held backup copy.
        // This does NOT attest to a consistent live DB snapshot.
        let backupFingerprint;
        try {
          backupFingerprint = await fingerprintColdPgdata(coldPgdataDir!);
        } catch (error) {
          // Do not echo private backup paths embedded in raw fs errors.
          const code = error instanceof Error ? error.message : "";
          throw new Error(
            code.startsWith("PGDATA_BACKUP_")
              ? code
              : "PGDATA_BACKUP_SCAN_FAILED",
          );
        }
        verifyDatabaseBoundCheckpoint(
          trusted,
          backupFingerprint,
          checkpointRaw,
          proofRaw,
          publicKeyPem,
          policyRaw,
        );
        databaseArtifactVerified = true;
      }
      if (hasLogicalCheckpoint) {
        const [checkpointText, proofText, policyText] = await Promise.all([
          readBoundedPrivateFile(logicalCheckpointFile!, 8192),
          readBoundedPrivateFile(logicalCheckpointSignatureFile!, 8192),
          readBoundedPrivateFile(recoveryPolicyFile!, 8192),
        ]);
        let checkpointRaw: unknown, proofRaw: unknown, policyRaw: unknown;
        try {
          checkpointRaw = JSON.parse(checkpointText);
          proofRaw = JSON.parse(proofText);
          policyRaw = JSON.parse(policyText);
        } catch {
          throw new Error("LOGICAL_CHECKPOINT_INVALID_JSON");
        }
        let fingerprint;
        try {
          fingerprint = await fingerprintLogicalDump(logicalDumpFile!);
        } catch (error) {
          const code = error instanceof Error ? error.message : "";
          throw new Error(
            code.startsWith("LOGICAL_DUMP_")
              ? code
              : "LOGICAL_DUMP_SCAN_FAILED",
          );
        }
        verifyLogicalRecoveryCheckpoint(
          trusted,
          fingerprint,
          checkpointRaw,
          proofRaw,
          publicKeyPem,
          policyRaw,
        );
        logicalArtifactVerified = true;
      }
    }
    const root = mediaRoot ?? new LocalMediaStore().root;
    const report = await verifyPrivateMedia(
      { query: (sql, params) => pool.query(sql, params) },
      root,
    );
    const manifestComparison = trusted
      ? compareMediaManifest(report, trusted)
      : undefined;
    // Never print private paths, tenant IDs, object keys or image bytes.
    console.log(
      JSON.stringify({
        records_checked: report.records_checked,
        files_verified: report.files_verified,
        issues_by_reason: report.issues.reduce(
          (acc, issue) => {
            acc[issue.reason] = (acc[issue.reason] ?? 0) + 1;
            return acc;
          },
          {} as Record<string, number>,
        ),
        outcome:
          report.issues.length ||
          (manifestComparison && !manifestComparison.matches)
            ? "ISSUES_FOUND"
            : report.records_checked === 0
              ? "NO_MEDIA_RECORDS"
              : manifestComparison
                ? logicalArtifactVerified
                  ? "SIGNED_MEDIA_AND_LOGICAL_DUMP_MATCHED"
                  : databaseArtifactVerified
                    ? "SIGNED_MEDIA_AND_COLD_PGDATA_MATCHED"
                    : checkpointVerified
                      ? "SIGNED_RECOVERY_CHECKPOINT_MATCHED"
                      : "SIGNED_MANIFEST_MATCHED"
                : "NO_DISCREPANCY_DETECTED",
        manifest_comparison: manifestComparison ?? "NOT_REQUESTED",
        manifest_authentication: trusted ? "ED25519_VERIFIED" : "NOT_REQUESTED",
        recovery_checkpoint: logicalArtifactVerified
          ? "SIGNED_MEDIA_AND_LOGICAL_ARTIFACT_VERIFIED"
          : databaseArtifactVerified
            ? "SIGNED_MEDIA_AND_DATABASE_ARTIFACT_VERIFIED"
            : checkpointVerified
              ? "SIGNED_AND_MINIMUM_GENERATION_VERIFIED"
              : "NOT_REQUESTED",
        database_backup_artifact: logicalArtifactVerified
          ? "PG_DUMP_CUSTOM_FILE_FINGERPRINT_VERIFIED"
          : databaseArtifactVerified
            ? "STOPPED_PGDATA_FINGERPRINT_VERIFIED"
            : "NOT_REQUESTED",
        coverage: {
          originals_sha256: true,
          previews_size_and_computed_hash_only: true,
          preview_hash_not_stored_in_database: true,
          point_in_time_snapshot_not_proven: true,
        },
      }),
    );
    if (
      report.issues.length ||
      (manifestComparison && !manifestComparison.matches)
    )
      process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
main().catch((error: any) => {
  console.error(
    "Media audit did not complete:",
    error?.message || "unknown error",
  );
  process.exitCode = 1;
});
