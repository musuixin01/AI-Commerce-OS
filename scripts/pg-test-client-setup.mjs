/**
 * Test-only local provisioning of the official PostgreSQL 17.12 CLI clients.
 * No system installer, PATH changes, Docker, services, or non-D: paths.
 *
 * Official EDB ZIP and SHA-256 (2026-11-14):
 * https://get.enterprisedb.com/postgresql/postgresql-17.12-1-windows-x64-binaries.zip
 * https://get.enterprisedb.com/postgresql/postgresql-17.12-1-windows-x64-binaries.zip.sha256
 * Extract only pgsql/bin, keeping its required DLLs alongside the programs.
 */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  createWriteStream,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statfsSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { readFile, unlink } from "node:fs/promises";
import { get } from "node:https";
import { join, resolve } from "node:path";

const version = "17.12-1";
const filename = "postgresql-" + version + "-windows-x64-binaries.zip";
const host = "get.enterprisedb.com";
const rootUrl = "https://" + host + "/postgresql/" + filename;
const expectedSHA256 =
  "a2cd8a774389347b70be7748ac4a37ef43cb6ee539c5fc3e85ae264b15e4a04c";
const owner = "AI Commerce OS test-only PostgreSQL 17.12 CLI v1";
const maxArchiveSize = 440 * 1024 * 1024;

if (process.platform !== "win32" || !/^D:\\/i.test(process.cwd()))
  throw new Error("PG_CLIENT_TEST_SETUP_REQUIRES_WINDOWS_D");
if (process.env.NODE_ENV === "production")
  throw new Error("PG_CLIENT_TEST_SETUP_REFUSES_PRODUCTION");
const free = statfsSync(process.cwd());
if (free.bavail * free.bsize < 3 * 1024 ** 3)
  throw new Error("PG_CLIENT_TEST_SETUP_INSUFFICIENT_D_SPACE");
const folder = resolve(".local", "postgres-client-17.12-test");
const marker = join(folder, ".owned-by-ai-commerce-os-pg-client-test");
const outputBin = join(folder, "bin");
const staging = join(folder, "bin-staging");
const archive = join(folder, filename);
const part = archive + ".part";
if (existsSync(folder)) {
  if (
    lstatSync(folder).isSymbolicLink() ||
    !existsSync(marker) ||
    readFileSync(marker, "utf8") !== owner
  )
    throw new Error("PG_CLIENT_TEST_SETUP_UNTRUSTED_DIRECTORY");
} else {
  mkdirSync(folder, { recursive: false });
  writeFileSync(marker, owner, { flag: "wx" });
}
const env = {
  ...process.env,
  TEMP: resolve(".local", "embedded-postgres-17-test", "temp"),
  TMP: resolve(".local", "embedded-postgres-17-test", "temp"),
};
if (!existsSync(env.TEMP)) mkdirSync(env.TEMP, { recursive: true });
function testBinaries(directory) {
  for (const tool of ["pg_dump.exe", "pg_restore.exe"]) {
    const executable = join(directory, tool);
    if (!existsSync(executable))
      throw new Error("PG_CLIENT_TEST_SETUP_MISSING_" + tool);
    const result = spawnSync(executable, ["--version"], {
      cwd: directory,
      env,
      windowsHide: true,
      timeout: 10000,
      encoding: "utf8",
    });
    if (result.status !== 0 || !/PostgreSQL\) 17\.12\b/.test(result.stdout))
      throw new Error("PG_CLIENT_TEST_SETUP_INVALID_BINARY_VERSION_" + tool);
    console.log("VERIFIED", tool, result.stdout.trim());
  }
}
if (existsSync(outputBin)) {
  if (lstatSync(outputBin).isSymbolicLink())
    throw new Error("PG_CLIENT_BIN_SYMLINK_REFUSED");
  testBinaries(outputBin);
  console.log("PG_CLIENT_TEST_BIN_READY", outputBin);
  process.exit(0);
}
if (process.argv[2] !== "--download-verified")
  throw new Error(
    "PG_CLIENT_NOT_INSTALLED: run with --download-verified after reviewing trusted URL",
  );
function request(url, onResponse) {
  return new Promise((yes, no) => {
    const parsed = new URL(url);
    if (parsed.hostname !== host || parsed.protocol !== "https:")
      return no(new Error("PG_CLIENT_UNTRUSTED_DOWNLOAD_ORIGIN"));
    const req = get(url, { timeout: 15000 }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return no(new Error("PG_CLIENT_DOWNLOAD_HTTP_" + res.statusCode));
      }
      onResponse(res, yes, no);
    });
    req.on("error", no);
    req.on("timeout", () =>
      req.destroy(new Error("PG_CLIENT_DOWNLOAD_TIMEOUT")),
    );
  });
}
const sidecar = await request(rootUrl + ".sha256", (res, yes, no) => {
  let data = "";
  res.setEncoding("utf8");
  res.on("data", (d) => {
    data += d;
    if (data.length > 1000)
      res.destroy(new Error("PG_CLIENT_UNSAFE_CHECKSUM_SIZE"));
  });
  res.on("end", () => yes(data));
  res.on("error", no);
});
if (
  typeof sidecar !== "string" ||
  sidecar.trim().split(/\s+/)[0].toLowerCase() !== expectedSHA256
)
  throw new Error("PG_CLIENT_OFFICIAL_CHECKSUM_CHANGED");
console.log("Official EDB SHA-256 sidecar matches pinned value");
let downloaded = false;
if (existsSync(archive)) {
  if (statSync(archive).size > maxArchiveSize)
    throw new Error("PG_CLIENT_ARCHIVE_TOO_LARGE");
  const data = await readFile(archive);
  if (createHash("sha256").update(data).digest("hex") !== expectedSHA256)
    throw new Error("PG_CLIENT_EXISTING_ARCHIVE_CHECKSUM_MISMATCH");
  console.log("Existing test-only ZIP checksum verified and reused");
} else {
  if (existsSync(part))
    throw new Error("PG_CLIENT_INCOMPLETE_PART_EXISTS_REFUSE_OVERWRITE");
  console.log("Downloading official EDB binary ZIP to project D: .local only");
  let hasher = createHash("sha256");
  let bytes = 0;
  try {
    await request(rootUrl, (res, yes, no) => {
      const announced = Number(res.headers["content-length"] || 0);
      if (announced > maxArchiveSize || announced < 1000000) {
        res.resume();
        return no(new Error("PG_CLIENT_UNEXPECTED_ARCHIVE_LENGTH"));
      }
      const out = createWriteStream(part, { flags: "wx" });
      let interrupted = false;
      res.on("data", (d) => {
        bytes += d.length;
        if (bytes > maxArchiveSize) {
          interrupted = true;
          res.destroy(new Error("PG_CLIENT_ARCHIVE_LIMIT_EXCEEDED"));
        } else hasher.update(d);
      });
      res.on("error", (e) => {
        out.destroy();
        no(e);
      });
      out.on("error", (e) => {
        res.destroy();
        no(e);
      });
      out.on("finish", () => {
        if (interrupted) return;
        yes(undefined);
      });
      res.pipe(out);
    });
    if (bytes < 1000000 || hasher.digest("hex") !== expectedSHA256)
      throw new Error("PG_CLIENT_DOWNLOADED_ZIP_HASH_MISMATCH");
    renameSync(part, archive);
    downloaded = true;
    console.log("Official EDB ZIP verified:", bytes, "bytes; checksum matches");
  } catch (error) {
    await unlink(part).catch(() => undefined);
    throw error;
  }
}
if (existsSync(staging))
  throw new Error("PG_CLIENT_EXISTING_STAGING_REFUSE_OVERWRITE");
mkdirSync(staging, { recursive: false });
const powershell = [
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -AssemblyName System.IO.Compression.FileSystem",
  "$archive = [System.IO.Compression.ZipFile]::OpenRead(" +
    JSON.stringify(archive) +
    ")",
  "$outDir = " + JSON.stringify(staging),
  "$seen = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)",
  "$total = [long]0",
  "$count = 0",
  "try {",
  " foreach($entry in $archive.Entries) {",
  "   $name = $entry.FullName",
  "   if($name -notmatch '^pgsql/bin/[^/\\\\]+$') { continue }",
  "   $leaf = $name.Substring(10)",
  "   if($leaf -notmatch '^[a-zA-Z0-9._+-]+$') { throw 'PG_CLIENT_UNSAFE_ZIP_ENTRY' }",
  "   if(-not $seen.Add($leaf)) { throw 'PG_CLIENT_DUPLICATE_ZIP_ENTRY' }",
  "   $total += [long]$entry.Length",
  "   $count++",
  "   if($total -gt 750000000 -or $count -gt 1000) { throw 'PG_CLIENT_EXTRACT_LIMIT' }",
  "   $target = [System.IO.Path]::Combine($outDir,$leaf)",
  "   [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry,$target,$false)",
  " }",
  " if($count -lt 10) { throw 'PG_CLIENT_TOO_FEW_BIN_ENTRIES' }",
  " Write-Output ('EXTRACTED_CLIENT_BIN_FILES='+$count+' BYTES='+$total)",
  "} finally { $archive.Dispose() }",
].join("\n");
const result = spawnSync(
  "powershell.exe",
  [
    "-NoLogo",
    "-NoProfile",
    "-NonInteractive",
    "-EncodedCommand",
    Buffer.from(powershell, "utf16le").toString("base64"),
  ],
  {
    cwd: process.cwd(),
    env,
    encoding: "utf8",
    timeout: 120000,
    maxBuffer: 1024 * 1024,
    windowsHide: true,
  },
);
if (result.status !== 0) {
  console.error(
    String(result.stdout || "").slice(-500),
    String(result.stderr || "").slice(-800),
  );
  throw new Error("PG_CLIENT_SAFE_ZIP_EXTRACTION_FAILED");
}
console.log(String(result.stdout || "").trim());
testBinaries(staging);
renameSync(staging, outputBin);
if (downloaded && existsSync(archive)) {
  const released = statSync(archive).size;
  // Archive is freshly downloaded and already hash-verified. Keep only the
  // reusable tool directory, not another 368MiB build-artifact duplicate.
  await unlink(archive);
  console.log("REMOVED_VERIFIED_ARCHIVE_AFTER_EXTRACTION_BYTES", released);
}
console.log("PG_CLIENT_TEST_BIN_READY", outputBin);
