import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat } from "node:fs/promises";
import { resolve } from "node:path";

type QueryRows = {
  query(sql: string, params: unknown[]): Promise<{ rows: any[] }>;
};

export type MediaIntegrityIssue = {
  media_id: string;
  file: "original" | "preview";
  reason:
    | "INVALID_KEY"
    | "MISSING"
    | "UNSAFE_PATH"
    | "WRONG_SIZE"
    | "HASH_MISMATCH"
    | "UNREADABLE";
};

export type MediaIntegrityReport = {
  records_checked: number;
  files_verified: number;
  issues: MediaIntegrityIssue[];
  /** Computed hashes for BOTH files. Keep this private; it is not a public API. */
  fingerprints: Record<string, string>;
};

/**
 * Read-only consistency check for DB media references versus private files.
 * A successful result is valid only for a quiescent snapshot of DB + filesystem.
 * It is NOT a backup, a substitute for pg_dump, or proof of point-in-time
 * consistency while uploads/workers are running.
 */
export async function verifyPrivateMedia(
  db: QueryRows,
  root: string,
  options: { catalogTaskId?: string; maxRecords?: number } = {},
): Promise<MediaIntegrityReport> {
  const max = options.maxRecords ?? 10_000;
  if (!Number.isInteger(max) || max < 1 || max > 100_000)
    throw new Error("MEDIA_AUDIT_INVALID_LIMIT");
  if (
    options.catalogTaskId &&
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      options.catalogTaskId,
    )
  )
    throw new Error("MEDIA_AUDIT_INVALID_TASK");

  const rows = await db.query(
    `SELECT 'ORIGINAL' AS kind,id,organization_id,object_key,preview_key,sha256,byte_size,preview_size
       FROM media_assets WHERE ($1::uuid IS NULL OR task_id=$1::uuid)
     UNION ALL
     SELECT 'GENERATED' AS kind,id,organization_id,object_key,preview_key,sha256,byte_size,preview_size
       FROM generated_media_versions WHERE ($1::uuid IS NULL OR catalog_task_id=$1::uuid)
     ORDER BY kind,id LIMIT $2`,
    [options.catalogTaskId ?? null, max + 1],
  );
  if (rows.rows.length > max) throw new Error("MEDIA_AUDIT_LIMIT_EXCEEDED");
  const report: MediaIntegrityReport = {
    records_checked: rows.rows.length,
    files_verified: 0,
    issues: [],
    fingerprints: {},
  };
  const baseRoot = resolve(root);
  // UUID columns are enforced by PostgreSQL today, but this audit also accepts
  // mock/snapshot readers. Validate their values before resolving ANY path.
  const uuidPattern =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

  async function verifyFile(
    row: any,
    part: "original" | "preview",
    expectedKey: string,
    key: string,
    expectedSize: number,
    expectedHash?: string,
  ) {
    const issue = (reason: MediaIntegrityIssue["reason"]) =>
      report.issues.push({ media_id: row.id, file: part, reason });

    // Never resolve arbitrary DB-supplied relative paths or follow junctions.
    if (key !== expectedKey) return issue("INVALID_KEY");
    const org = resolve(baseRoot, row.organization_id);
    const filename = resolve(org, key.slice(row.organization_id.length + 1));
    try {
      const rootStat = await lstat(baseRoot);
      const orgStat = await lstat(org);
      if (
        !rootStat.isDirectory() ||
        rootStat.isSymbolicLink() ||
        !orgStat.isDirectory() ||
        orgStat.isSymbolicLink()
      )
        return issue("UNSAFE_PATH");
      const fileStat = await lstat(filename);
      if (!fileStat.isFile() || fileStat.isSymbolicLink())
        return issue("UNSAFE_PATH");
      if (fileStat.size !== expectedSize) return issue("WRONG_SIZE");
      const digest = createHash("sha256");
      for await (const chunk of createReadStream(filename))
        digest.update(chunk);
      const actual = digest.digest("hex");
      if (expectedHash && actual !== expectedHash)
        return issue("HASH_MISMATCH");
      report.fingerprints[key] = actual;
      report.files_verified++;
    } catch (error: any) {
      issue(error?.code === "ENOENT" ? "MISSING" : "UNREADABLE");
    }
  }

  for (const row of rows.rows) {
    if (
      typeof row.organization_id !== "string" ||
      typeof row.id !== "string" ||
      !uuidPattern.test(row.organization_id) ||
      !uuidPattern.test(row.id)
    ) {
      report.issues.push(
        { media_id: String(row.id), file: "original", reason: "INVALID_KEY" },
        { media_id: String(row.id), file: "preview", reason: "INVALID_KEY" },
      );
      continue;
    }
    const stem = `${row.organization_id}/${row.id}`;
    const generated = row.kind === "GENERATED";
    if (!generated && row.kind !== "ORIGINAL")
      throw new Error("MEDIA_AUDIT_UNEXPECTED_KIND");
    await verifyFile(
      row,
      "original",
      stem + (generated ? ".generated" : ".original"),
      row.object_key,
      Number(row.byte_size),
      row.sha256,
    );
    await verifyFile(
      row,
      "preview",
      stem + (generated ? ".generated.webp" : ".webp"),
      row.preview_key,
      Number(row.preview_size),
    );
  }
  return report;
}
