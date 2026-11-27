/**
 * Read-only SHA-256 commitment for a STOPPED PostgreSQL PGDATA backup copy.
 *
 * This verifies the exact byte inventory of a cold physical snapshot.
 * It does not establish that the source was stopped, copied atomically, or
 * that it can boot; those assertions belong to the backup/restore operator.
 * Never point it at a live PGDATA directory or mutable production backup.
 */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";

export type ColdPgdataFingerprint = {
  kind: "postgres-pgdata-cold";
  sha256: string;
  byte_size: string;
  file_count: number;
};

const domain = "AI-COMMERCE-OS/POSTGRES-PGDATA-COLD/1\n";
const maxFiles = 100_000;
const maxDirectories = 100_000;
const maxBytes = 100n * 1024n ** 3n;

export async function fingerprintColdPgdata(
  rootInput: string,
): Promise<ColdPgdataFingerprint> {
  const root = resolve(rootInput);
  const rootStat = await lstat(root);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink())
    throw new Error("PGDATA_BACKUP_UNSAFE_ROOT");
  // postmaster.pid must not exist in a normal, cleanly stopped cluster.
  const files: string[] = [];
  let totalBytes = 0n;
  let directoriesChecked = 0;
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop()!;
    directoriesChecked++;
    if (directoriesChecked > maxDirectories)
      throw new Error("PGDATA_BACKUP_TOO_MANY_DIRECTORIES");
    const items = await readdir(dir, { withFileTypes: true });
    for (const item of items) {
      const absolute = join(dir, item.name);
      const stat = await lstat(absolute);
      if (stat.isSymbolicLink())
        throw new Error("PGDATA_BACKUP_SYMLINK_REFUSED");
      if (stat.isDirectory()) stack.push(absolute);
      else if (stat.isFile()) {
        totalBytes += BigInt(stat.size);
        if (totalBytes > maxBytes) throw new Error("PGDATA_BACKUP_TOO_LARGE");
        files.push(absolute);
        if (files.length > maxFiles)
          throw new Error("PGDATA_BACKUP_TOO_MANY_FILES");
      } else throw new Error("PGDATA_BACKUP_NON_FILE_ENTRY");
    }
  }
  const names = files.map((file) => relative(root, file).split(sep).join("/"));
  if (!names.includes("PG_VERSION") || !names.includes("global/pg_control"))
    throw new Error("PGDATA_BACKUP_REQUIRED_FILES_MISSING");
  if (names.includes("postmaster.pid"))
    throw new Error("PGDATA_BACKUP_RUNNING_MARKER");
  const records = files.map((path, i) => ({ path, name: names[i] }));
  records.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const merkle = createHash("sha256").update(domain);
  for (const file of records) {
    const before = await lstat(file.path);
    if (!before.isFile() || before.isSymbolicLink())
      throw new Error("PGDATA_BACKUP_FILE_CHANGED");
    const content = createHash("sha256");
    for await (const chunk of createReadStream(file.path))
      content.update(chunk as Buffer);
    const after = await lstat(file.path);
    if (
      !after.isFile() ||
      after.isSymbolicLink() ||
      before.size !== after.size ||
      before.mtimeMs !== after.mtimeMs
    )
      throw new Error("PGDATA_BACKUP_FILE_CHANGED");
    // Explicit path, length, digest boundaries, no ambiguous concatenation.
    merkle.update(
      JSON.stringify({
        path: file.name,
        byte_size: String(before.size),
        sha256: content.digest("hex"),
      }) + "\n",
    );
  }
  return {
    kind: "postgres-pgdata-cold",
    sha256: merkle.digest("hex"),
    byte_size: totalBytes.toString(),
    file_count: files.length,
  };
}
