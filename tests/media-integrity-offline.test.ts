import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import {
  copyFile,
  mkdir,
  readFile,
  rm,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { verifyPrivateMedia } from "../scripts/media-integrity";
import {
  createMediaManifest,
  compareMediaManifest,
} from "../scripts/media-manifest";

test("offline media restore verifies both hashes and fails closed on invalid references", async () => {
  // A fixed, test-owned .local path; refuse to overwrite any pre-existing data.
  const root = resolve(".local", "p1-media-audit-offline");
  await mkdir(root);
  try {
    const org = randomUUID();
    const sourceId = randomUUID();
    const generatedId = randomUUID();
    const raw = Buffer.from("verified test-only private media bytes");
    const generated = Buffer.from("generated test-only media");
    const preview = Buffer.from("fixture-webp-bytes");
    const digest = (bytes: Buffer) =>
      createHash("sha256").update(bytes).digest("hex");
    const rows = [
      {
        kind: "ORIGINAL",
        id: sourceId,
        organization_id: org,
        object_key: org + "/" + sourceId + ".original",
        preview_key: org + "/" + sourceId + ".webp",
        sha256: digest(raw),
        byte_size: raw.length,
        preview_size: preview.length,
      },
      {
        kind: "GENERATED",
        id: generatedId,
        organization_id: org,
        object_key: org + "/" + generatedId + ".generated",
        preview_key: org + "/" + generatedId + ".generated.webp",
        sha256: digest(generated),
        byte_size: generated.length,
        preview_size: preview.length,
      },
    ];
    const reader = {
      query: async (_sql: string, params: unknown[]) => ({
        rows: rows.slice(0, Number(params[1])),
      }),
    };
    const keyFiles = [
      [rows[0].object_key, raw],
      [rows[0].preview_key, preview],
      [rows[1].object_key, generated],
      [rows[1].preview_key, preview],
    ] as const;
    for (const [key, contents] of keyFiles) {
      const filename = resolve(root, key);
      await mkdir(dirname(filename), { recursive: true });
      await writeFile(filename, contents, { flag: "wx" });
    }
    const original = await verifyPrivateMedia(reader, root);
    assert.equal(original.records_checked, 2);
    assert.equal(original.files_verified, 4);
    assert.deepEqual(original.issues, []);
    const trustedManifest = createMediaManifest(original);
    assert.equal(trustedManifest.files.length, 4);
    await assert.rejects(
      () => verifyPrivateMedia(reader, root, { maxRecords: 1 }),
      /MEDIA_AUDIT_LIMIT_EXCEEDED/,
    );

    const stage = resolve(root, "__restored_copy");
    await mkdir(stage);
    for (const [key] of keyFiles) {
      const dest = resolve(stage, key);
      await mkdir(dirname(dest), { recursive: true });
      await copyFile(resolve(root, key), dest);
    }
    const recovered = await verifyPrivateMedia(reader, stage);
    assert.deepEqual(recovered.issues, []);
    assert.deepEqual(recovered.fingerprints, original.fingerprints);
    assert.equal(
      compareMediaManifest(recovered, trustedManifest).matches,
      true,
    );

    const rawPath = resolve(stage, rows[0].object_key);
    const corrupt = Buffer.from(await readFile(rawPath));
    corrupt[0] ^= 1;
    await writeFile(rawPath, corrupt);
    assert.ok(
      (await verifyPrivateMedia(reader, stage)).issues.some(
        (issue) => issue.reason === "HASH_MISMATCH",
      ),
    );
    await copyFile(resolve(root, rows[0].object_key), rawPath);

    const previewPath = resolve(stage, rows[0].preview_key);
    const damagedPreview = Buffer.from(await readFile(previewPath));
    damagedPreview[0] ^= 1;
    await writeFile(previewPath, damagedPreview);
    const previewResult = await verifyPrivateMedia(reader, stage);
    assert.deepEqual(previewResult.issues, []);
    assert.notDeepEqual(previewResult.fingerprints, original.fingerprints);
    assert.equal(
      compareMediaManifest(previewResult, trustedManifest).matches,
      false,
    );
    assert.equal(
      compareMediaManifest(previewResult, trustedManifest).hash_mismatches,
      1,
    );
    await copyFile(resolve(root, rows[0].preview_key), previewPath);
    await unlink(previewPath);
    assert.ok(
      (await verifyPrivateMedia(reader, stage)).issues.some(
        (issue) => issue.reason === "MISSING",
      ),
    );

    const unsafe = {
      query: async (_sql: string, _params: unknown[]) => ({
        rows: [{ ...rows[0], object_key: "../outside" }],
      }),
    };
    const blocked = await verifyPrivateMedia(unsafe, root);
    assert.ok(blocked.issues.some((issue) => issue.reason === "INVALID_KEY"));
    const malformedScope = {
      query: async (_sql: string, _params: unknown[]) => ({
        rows: [
          {
            ...rows[0],
            organization_id: "../unsafe",
            object_key: "../unsafe/" + sourceId + ".original",
            preview_key: "../unsafe/" + sourceId + ".webp",
          },
        ],
      }),
    };
    const refused = await verifyPrivateMedia(malformedScope, root);
    assert.equal(refused.files_verified, 0);
    assert.ok(refused.issues.every((issue) => issue.reason === "INVALID_KEY"));
  } finally {
    // Delete only the exact folder that this test created successfully.
    await rm(root, { recursive: true });
  }
});
