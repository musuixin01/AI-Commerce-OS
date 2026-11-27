import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  copyFile,
  mkdir,
  readFile,
  rm,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, resolve } from "node:path";
import sharp from "sharp";
import { createApp } from "../services/api/src/app";
import { CatalogImageWorker } from "../services/api/src/catalog-image.worker";
import { GeneratedMediaService } from "../services/api/src/generated-media.service";
import { LocalMediaStore } from "../services/api/src/media-store";
import { verifyPrivateMedia } from "../scripts/media-integrity";
import {
  compareMediaManifest,
  createMediaManifest,
} from "../scripts/media-manifest";
import { AgentTasks } from "../services/api/src/agent-tasks.service";
import { inspectScopedImageTasks } from "../scripts/image-reconciliation-snapshot";
import type {
  CatalogImageGenerationInput,
  CatalogImageProvider,
} from "../services/api/src/catalog-image.provider";
import { pool } from "../services/api/src/db";

type Client = { cookie: string; csrf: string };
let app: any;
let base = "";
let ops: Client;
let sourcePng: Buffer;
let mainPng: Buffer;
let detailPng: Buffer;

async function json(
  client: Client | undefined,
  path: string,
  method = "GET",
  body?: unknown,
  version?: number,
  key = randomUUID(),
) {
  const response = await fetch(base + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(client ? { Cookie: client.cookie, "X-CSRF-Token": client.csrf } : {}),
      "Idempotency-Key": key,
      ...(version !== undefined ? { "If-Match": String(version) } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return {
    status: response.status,
    body: await response.json(),
    headers: response.headers,
  };
}

async function login(tenant = "1") {
  const result = await json(undefined, "/auth/dev-login", "POST", {
    role: "ops",
    tenant,
  });
  assert.equal(result.status, 201);
  return {
    cookie: result.headers.get("set-cookie")!.split(";")[0],
    csrf: result.body.csrf,
  };
}

async function createCatalogWithImage() {
  const created = await json(ops, "/catalog-tasks", "POST", {
    fields: {
      title: "实拍农机配件",
      category: "农机配件",
      seller_sku: "MANUAL-IMAGE-SKU",
      price: "99.00",
      currency: "CNY",
      description: "仅允许保持实物结构进行背景与排版处理",
      source_refs: "线下实拍",
    },
  });
  assert.equal(created.status, 201);
  const form = new FormData();
  form.append(
    "file",
    new Blob([new Uint8Array(sourcePng)], { type: "image/png" }),
    "source.png",
  );
  const response = await fetch(
    base + `/catalog-tasks/${created.body.id}/assets`,
    {
      method: "POST",
      headers: {
        Cookie: ops.cookie,
        "X-CSRF-Token": ops.csrf,
        "Idempotency-Key": randomUUID(),
        "If-Match": String(created.body.version),
      },
      body: form,
    },
  );
  const body = await response.json();
  assert.equal(response.status, 201, JSON.stringify(body));
  return body;
}

class FakeImageProvider implements CatalogImageProvider {
  readonly provider = "fixture-image-provider";
  readonly model = "fixture-image-edit";
  calls = 0;
  seen?: CatalogImageGenerationInput;
  configured() {
    return true;
  }
  reserveCostMicros() {
    return 2_468;
  }
  async generate(input: CatalogImageGenerationInput) {
    this.calls++;
    this.seen = input;
    return {
      images: [
        {
          role: "MAIN_IMAGE" as const,
          bytes: mainPng,
          mime: "image/png" as const,
        },
        {
          role: "DETAIL_IMAGE" as const,
          bytes: detailPng,
          mime: "image/png" as const,
        },
      ],
    };
  }
}

before(async () => {
  app = await createApp();
  await app.listen(0, "127.0.0.1");
  base = (await app.getUrl()) + "/api/v1";
  ops = await login();
  sourcePng = await sharp({
    create: { width: 64, height: 48, channels: 3, background: "#735b43" },
  })
    .png()
    .toBuffer();
  mainPng = await sharp({
    create: { width: 1024, height: 1024, channels: 3, background: "#f4f0e9" },
  })
    .png()
    .toBuffer();
  detailPng = await sharp({
    create: { width: 1024, height: 1024, channels: 3, background: "#ded8cf" },
  })
    .png()
    .toBuffer();
});

after(async () => {
  await app?.close();
  await pool.end();
});

test("image worker persists versioned private media, exposes artifacts, and confirms exact version", async () => {
  const catalog = await createCatalogWithImage();
  const created = await json(
    ops,
    `/catalog-tasks/${catalog.id}/agent-tasks`,
    "POST",
    {
      intent: "CATALOG_IMAGE_GENERATION",
      budget: { currency: "USD", max_amount_micros: 50_000 },
      max_attempts: 2,
    },
    catalog.version,
  );
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.plan_version, "catalog-image-generate/v1");

  const provider = new FakeImageProvider();
  const worker = new CatalogImageWorker(
    provider,
    undefined,
    "fixture-image-worker",
  );
  const result = await worker.runOnce();
  assert.equal(result.status, "succeeded");
  assert.equal(provider.calls, 1);
  assert.equal(provider.seen?.input_version, catalog.version);
  assert.equal(provider.seen?.images[0].id, catalog.assets[0].id);
  assert.ok(provider.seen?.images[0].bytes.equals(sourcePng));

  let task = await json(ops, `/agent-tasks/${created.body.id}`);
  assert.equal(task.status, 200);
  assert.equal(task.body.state, "SUCCEEDED");
  assert.equal(task.body.budget.spent_amount_micros, 2_468);
  const main = task.body.artifacts.find((item: any) => item.kind === "IMAGE");
  const detail = task.body.artifacts.find(
    (item: any) => item.kind === "DETAIL_IMAGE",
  );
  assert.equal(main.content.media_version, 1);
  assert.equal(detail.content.media_version, 1);
  assert.equal(main.content.review_state, "NEEDS_CONFIRMATION");
  assert.ok(main.source_refs.includes(`media-asset:${catalog.assets[0].id}`));

  const preview = await fetch(
    base.replace(/\/api\/v1$/, "") + main.content.preview_url,
    {
      headers: { Cookie: ops.cookie },
    },
  );
  assert.equal(preview.status, 200);
  assert.match(preview.headers.get("content-type") || "", /image\/webp/);
  assert.ok((await preview.arrayBuffer()).byteLength > 0);

  const otherTenant = await login("2");
  const denied = await fetch(
    base.replace(/\/api\/v1$/, "") + main.content.preview_url,
    {
      headers: { Cookie: otherTenant.cookie },
    },
  );
  assert.equal(denied.status, 404);

  const confirmed = await json(
    ops,
    `/generated-media/${main.content.media_id}/confirm`,
    "POST",
    {},
    main.content.media_version,
  );
  assert.equal(confirmed.status, 201);
  assert.equal(confirmed.body.review_state, "CONFIRMED");
  task = await json(ops, `/agent-tasks/${created.body.id}`);
  const mainAfter = task.body.artifacts.find(
    (item: any) => item.kind === "IMAGE",
  );
  assert.equal(mainAfter.content.review_state, "CONFIRMED");
  assert.ok(mainAfter.content.confirmed_at);
});

test("new image task appends a new generated-media version instead of overwriting prior output", async () => {
  const catalog = await createCatalogWithImage();
  const provider = new FakeImageProvider();
  const worker = new CatalogImageWorker(
    provider,
    undefined,
    "version-image-worker",
  );
  const versions: number[] = [];
  for (let i = 0; i < 2; i++) {
    const created = await json(
      ops,
      `/catalog-tasks/${catalog.id}/agent-tasks`,
      "POST",
      {
        intent: "CATALOG_IMAGE_GENERATION",
        budget: { currency: "USD", max_amount_micros: 50_000 },
        max_attempts: 1,
      },
      catalog.version,
    );
    assert.equal(created.status, 201);
    assert.equal((await worker.runOnce()).status, "succeeded");
    const task = await json(ops, `/agent-tasks/${created.body.id}`);
    versions.push(
      task.body.artifacts.find((item: any) => item.kind === "IMAGE").content
        .media_version,
    );
  }
  assert.deepEqual(versions, [1, 2]);
});

test("image worker holds UNKNOWN and does not replay after ambiguous 429/503 external errors", async () => {
  for (const httpStatus of [429, 503]) {
    const catalog = await createCatalogWithImage();
    const created = await json(
      ops,
      `/catalog-tasks/${catalog.id}/agent-tasks`,
      "POST",
      {
        intent: "CATALOG_IMAGE_GENERATION",
        budget: { currency: "USD", max_amount_micros: 50_000 },
        max_attempts: 3,
      },
      catalog.version,
    );
    assert.equal(created.status, 201);

    const provider = new FakeImageProvider();
    provider.generate = async () => {
      provider.calls++;
      // Mimics an error returned for the second external image edit after
      // the first edit may have succeeded and incurred a charge.
      throw Object.assign(new Error("second image edit status"), {
        status: httpStatus,
      });
    };
    const worker = new CatalogImageWorker(
      provider,
      undefined,
      "ambiguous-image-" + httpStatus,
    );
    const result = await worker.runOnce();
    assert.equal(result.status, "unknown");
    const task = await json(ops, `/agent-tasks/${created.body.id}`);
    assert.equal(task.body.state, "UNKNOWN");
    assert.equal(task.body.last_error_code, "EXTERNAL_OUTCOME_UNKNOWN");
    assert.equal(task.body.budget.spent_amount_micros, 0);
    assert.equal(task.body.budget.reserved_amount_micros, 2_468);
    assert.equal(task.body.attempt_count, 1);
    assert.equal((await worker.runOnce()).status, "idle");
    assert.equal(
      provider.calls,
      1,
      "no automatic replay after partial external work",
    );
  }
});

test("image worker refuses incomplete role output after crossing external boundary", async () => {
  const catalog = await createCatalogWithImage();
  const created = await json(
    ops,
    `/catalog-tasks/${catalog.id}/agent-tasks`,
    "POST",
    {
      intent: "CATALOG_IMAGE_GENERATION",
      budget: { currency: "USD", max_amount_micros: 50_000 },
      max_attempts: 2,
    },
    catalog.version,
  );
  assert.equal(created.status, 201);
  const provider = new FakeImageProvider();
  provider.generate = async () => ({
    images: [{ role: "MAIN_IMAGE", bytes: mainPng, mime: "image/png" }],
  });
  const worker = new CatalogImageWorker(
    provider,
    undefined,
    "incomplete-image-worker",
  );
  assert.equal((await worker.runOnce()).status, "unknown");
  const task = await json(ops, `/agent-tasks/${created.body.id}`);
  assert.equal(task.body.state, "UNKNOWN");
  assert.equal(task.body.artifacts.length, 0);
  const pending = await pool.query(
    "SELECT count(*)::int AS n FROM generated_media_versions WHERE agent_task_id=$1",
    [created.body.id],
  );
  assert.equal(pending.rows[0].n, 0, "never persist a misleading half-result");
});

test("image task without saved original fails before provider call at zero cost", async () => {
  const catalog = await json(ops, "/catalog-tasks", "POST", {
    fields: { title: "无原图", category: "配件", seller_sku: "NO-IMAGE" },
  });
  assert.equal(catalog.status, 201);
  const created = await json(
    ops,
    `/catalog-tasks/${catalog.body.id}/agent-tasks`,
    "POST",
    {
      intent: "CATALOG_IMAGE_GENERATION",
      budget: { currency: "USD", max_amount_micros: 50_000 },
      max_attempts: 2,
    },
    catalog.body.version,
  );
  assert.equal(created.status, 201);
  const provider = new FakeImageProvider();
  const worker = new CatalogImageWorker(
    provider,
    undefined,
    "missing-original-image-worker",
  );
  assert.equal((await worker.runOnce()).status, "failed");
  assert.equal(provider.calls, 0);
  const task = await json(ops, `/agent-tasks/${created.body.id}`);
  assert.equal(task.body.state, "FAILED");
  assert.equal(task.body.last_error_code, "INPUT_IMAGES_REQUIRED");
  assert.equal(task.body.budget.spent_amount_micros, 0);
  assert.equal(task.body.budget.reserved_amount_micros, 0);
});
test("image API rejects concurrent keys and UNKNOWN until reconciled, retaining idempotent replay", async () => {
  const catalog = await createCatalogWithImage();
  const path = `/catalog-tasks/${catalog.id}/agent-tasks`;
  const body = {
    intent: "CATALOG_IMAGE_GENERATION",
    budget: { currency: "USD", max_amount_micros: 50_000 },
    max_attempts: 2,
  };
  const firstKey = randomUUID();
  const secondKey = randomUUID();
  const request = (key = randomUUID()) =>
    json(ops, path, "POST", body, catalog.version, key);
  const [left, right] = await Promise.all([
    request(firstKey),
    request(secondKey),
  ]);
  assert.deepEqual([left.status, right.status].sort(), [201, 409]);
  const created = left.status === 201 ? left : right;
  const winningKey = left.status === 201 ? firstKey : secondKey;
  const denied = left.status === 409 ? left : right;
  assert.equal(denied.body.code, "IMAGE_TASK_ALREADY_ACTIVE");
  assert.equal((await request()).body.code, "IMAGE_TASK_ALREADY_ACTIVE");

  // The database constraint must reject writes that bypass the API.
  await assert.rejects(
    pool.query(
      "INSERT INTO agent_tasks(organization_id,workspace_id,catalog_task_id,input_version," +
        "input_digest,created_by,intent,plan_version,budget_currency,budget_amount_micros,max_attempts) " +
        "SELECT organization_id,workspace_id,catalog_task_id,input_version,input_digest," +
        "created_by,intent,plan_version,budget_currency,budget_amount_micros,max_attempts " +
        "FROM agent_tasks WHERE id=$1",
      [created.body.id],
    ),
    (error: any) =>
      error?.code === "23505" &&
      error?.constraint === "agent_image_task_one_active_per_catalog",
  );

  const replay = await request(winningKey);
  assert.equal(replay.status, 201);
  assert.equal(replay.body.id, created.body.id);
  const otherTenant = await login("2");
  assert.equal(
    (await json(otherTenant, path, "POST", body, catalog.version)).status,
    404,
  );
  assert.equal(
    (await json(otherTenant, `/agent-tasks/${created.body.id}`)).status,
    404,
  );

  const runtime = new AgentTasks();
  const lease = await runtime.claimNext(
    "image-create-guard",
    30,
    "CATALOG_IMAGE_GENERATION",
  );
  assert.equal(lease?.task_id, created.body.id);
  assert.equal((await request()).body.code, "IMAGE_TASK_ALREADY_ACTIVE");
  await runtime.prepareExternalCall(created.body.id, lease!.lease_token, {
    provider: "fixture-image-provider",
    model: "fixture-image-edit",
    estimated_cost_micros: 100,
  });
  const unknown = await runtime.markUnknown(
    created.body.id,
    lease!.lease_token,
    {
      provider: "fixture-image-provider",
      model: "fixture-image-edit",
    },
  );
  assert.equal(unknown.state, "UNKNOWN");
  const whileUnknown = await request();
  assert.equal(whileUnknown.status, 409);
  assert.equal(whileUnknown.body.code, "IMAGE_TASK_ALREADY_ACTIVE");

  const reconciled = await runtime.reconcileUnknown(created.body.id, {
    state: "FAILED",
    error_code: "PROVIDER_CONFIRMED_NOT_CREATED",
    retryable: true,
    retry_delay_seconds: 0,
    cost_amount_micros: 100,
  });
  assert.equal(reconciled.state, "WAITING_RETRY");
  assert.equal((await request()).body.code, "IMAGE_TASK_ALREADY_ACTIVE");
  const second = await runtime.claimNext(
    "image-create-guard-after-reconcile",
    30,
    "CATALOG_IMAGE_GENERATION",
  );
  assert.equal(second?.task_id, created.body.id);
  const settled = await runtime.completeAttempt(
    created.body.id,
    second!.lease_token,
    {
      provider: "fixture-image-provider",
      model: "fixture-image-edit",
      cost_amount_micros: 0,
      artifacts: [],
    },
  );
  assert.equal(settled.state, "SUCCEEDED");
  const next = await request();
  assert.equal(next.status, 201, "terminal image tasks permit new versions");
  assert.notEqual(next.body.id, created.body.id);
});

test("migration 007 refuses pre-existing duplicate live image tasks without deleting them", async () => {
  const catalog = await createCatalogWithImage();
  const created = await json(
    ops,
    `/catalog-tasks/${catalog.id}/agent-tasks`,
    "POST",
    {
      intent: "CATALOG_IMAGE_GENERATION",
      budget: { currency: "USD", max_amount_micros: 50_000 },
      max_attempts: 2,
    },
    catalog.version,
  );
  assert.equal(created.status, 201);
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    // In the isolated test transaction only, model legacy rows before 007.
    await c.query("DROP INDEX agent_image_task_one_active_per_catalog");
    await c.query(
      "INSERT INTO agent_tasks(organization_id,workspace_id,catalog_task_id,input_version," +
        "input_digest,created_by,intent,plan_version,budget_currency,budget_amount_micros,max_attempts) " +
        "SELECT organization_id,workspace_id,catalog_task_id,input_version,input_digest," +
        "created_by,intent,plan_version,budget_currency,budget_amount_micros,max_attempts " +
        "FROM agent_tasks WHERE id=$1",
      [created.body.id],
    );
    await assert.rejects(
      () =>
        c.query(
          readFileSync(
            "database/007_agent_image_task_active_guard.sql",
            "utf8",
          ),
        ),
      (error: any) =>
        String(error?.message).includes(
          "Active image task duplicates require reconciliation before migration 007",
        ),
    );
  } finally {
    await c.query("ROLLBACK");
    c.release();
  }
  const index = await pool.query(
    "SELECT 1 FROM pg_indexes WHERE schemaname=current_schema() AND indexname=$1",
    ["agent_image_task_one_active_per_catalog"],
  );
  assert.equal(
    index.rowCount,
    1,
    "failed migration must preserve the original index",
  );
  const remaining = await pool.query(
    "SELECT count(*)::int AS n FROM agent_tasks WHERE organization_id=$1 AND workspace_id=$2 AND catalog_task_id=$3 AND intent='CATALOG_IMAGE_GENERATION'",
    [
      (await json(ops, "/me")).body.organization_id,
      (await json(ops, "/me")).body.workspace_id,
      catalog.id,
    ],
  );
  assert.equal(
    remaining.rows[0].n,
    1,
    "no duplicated task may escape rollback",
  );
  await pool.query(
    "UPDATE agent_tasks SET state='CANCELLED' WHERE id=$1 AND state='QUEUED'",
    [created.body.id],
  );
});

test("P1 read-only integrity audit validates isolated media restore and corruption", async () => {
  const catalog = await createCatalogWithImage();
  const created = await json(
    ops,
    "/catalog-tasks/" + catalog.id + "/agent-tasks",
    "POST",
    {
      intent: "CATALOG_IMAGE_GENERATION",
      budget: { currency: "USD", max_amount_micros: 50_000 },
      max_attempts: 1,
    },
    catalog.version,
  );
  assert.equal(created.status, 201);
  const actor = (await json(ops, "/me")).body;
  const generated = await new GeneratedMediaService().persist({
    organization_id: actor.organization_id,
    workspace_id: actor.workspace_id,
    catalog_task_id: catalog.id,
    agent_task_id: created.body.id,
    attempt_no: 1,
    role: "MAIN_IMAGE",
    input_version: created.body.input_version,
    input_digest: created.body.input_digest,
    provider: "fixture-image-provider",
    model: "fixture-image-edit",
    source_asset_ids: [catalog.assets[0].id],
    bytes: mainPng,
    mime: "image/png",
  });
  assert.equal(generated.role, "MAIN_IMAGE");
  const root = new LocalMediaStore().root;
  const stage = resolve(root, "__p1-media-restore-drill");
  const reader = {
    query: (sql: string, params: unknown[]) => pool.query(sql, params),
  };
  const scope = { catalogTaskId: catalog.id };
  const original = await verifyPrivateMedia(reader, root, scope);
  assert.equal(original.records_checked, 2);
  assert.equal(original.files_verified, 4);
  assert.deepEqual(original.issues, []);
  const trustedManifest = createMediaManifest(original);
  await assert.rejects(
    () => verifyPrivateMedia(reader, root, { ...scope, maxRecords: 1 }),
    /MEDIA_AUDIT_LIMIT_EXCEEDED/,
  );

  const refs = await pool.query(
    "SELECT object_key,preview_key FROM media_assets WHERE task_id=$1 " +
      "UNION ALL SELECT object_key,preview_key FROM generated_media_versions WHERE catalog_task_id=$1",
    [catalog.id],
  );
  const keys = refs.rows.flatMap((row) => [
    row.object_key,
    row.preview_key,
  ]) as string[];
  // Stage is unique to the currently isolated test database, never a user root.
  await mkdir(stage);
  try {
    for (const key of keys) {
      const dest = resolve(stage, key);
      await mkdir(dirname(dest), { recursive: true });
      await copyFile(resolve(root, key), dest);
    }
    const restored = await verifyPrivateMedia(reader, stage, scope);
    assert.deepEqual(restored.issues, []);
    assert.deepEqual(restored.fingerprints, original.fingerprints);
    assert.equal(compareMediaManifest(restored, trustedManifest).matches, true);

    const originalKey = refs.rows[0].object_key as string;
    const originalPath = resolve(stage, originalKey);
    const originalBytes = await readFile(originalPath);
    const altered = Buffer.from(originalBytes);
    altered[0] ^= 1;
    await writeFile(originalPath, altered);
    const corrupt = await verifyPrivateMedia(reader, stage, scope);
    assert.ok(corrupt.issues.some((i) => i.reason === "HASH_MISMATCH"));
    await copyFile(resolve(root, originalKey), originalPath);

    // DB stores preview size but not preview hash: compare full-file manifest
    // from source with restored copy to detect same-size preview corruption.
    const previewKey = refs.rows[0].preview_key as string;
    const previewPath = resolve(stage, previewKey);
    const previewBytes = await readFile(previewPath);
    const alteredPreview = Buffer.from(previewBytes);
    alteredPreview[0] ^= 1;
    await writeFile(previewPath, alteredPreview);
    const previewCorrupt = await verifyPrivateMedia(reader, stage, scope);
    assert.deepEqual(previewCorrupt.issues, []);
    assert.notDeepEqual(previewCorrupt.fingerprints, original.fingerprints);
    assert.equal(
      compareMediaManifest(previewCorrupt, trustedManifest).hash_mismatches,
      1,
    );
    await copyFile(resolve(root, previewKey), previewPath);

    await unlink(previewPath);
    const missing = await verifyPrivateMedia(reader, stage, scope);
    assert.ok(missing.issues.some((i) => i.reason === "MISSING"));
  } finally {
    // Only this fresh staging folder, inside the current test namespace.
    await rm(stage, { recursive: true });
  }
});

test("P1 scoped reconciliation snapshot reads real PostgreSQL UNKNOWN evidence without mutating tasks", async () => {
  const actor = (await json(ops, "/me")).body;
  const otherTenant = await login("2");
  const otherActor = (await json(otherTenant, "/me")).body;
  const otherBefore = await inspectScopedImageTasks(pool, {
    organization_id: otherActor.organization_id,
    workspace_id: otherActor.workspace_id,
  });

  const firstCatalog = await createCatalogWithImage();
  const secondCatalog = await createCatalogWithImage();
  const body = {
    intent: "CATALOG_IMAGE_GENERATION",
    budget: { currency: "USD", max_amount_micros: 50_000 },
    max_attempts: 2,
  };
  const first = await json(
    ops,
    `/catalog-tasks/${firstCatalog.id}/agent-tasks`,
    "POST",
    body,
    firstCatalog.version,
  );
  const second = await json(
    ops,
    `/catalog-tasks/${secondCatalog.id}/agent-tasks`,
    "POST",
    body,
    secondCatalog.version,
  );
  assert.equal(first.status, 201);
  assert.equal(second.status, 201);

  // Only in the runner's fresh commerce_test_* DB: create a controlled,
  // internally valid UNKNOWN ledger snapshot without any provider call.
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const changed = await c.query(
      "UPDATE agent_tasks SET state='UNKNOWN',attempt_count=1," +
        "reserved_amount_micros=2468,last_error_code='EXTERNAL_OUTCOME_UNKNOWN' " +
        "WHERE id=$1 AND organization_id=$2 AND workspace_id=$3 AND state='QUEUED' RETURNING id",
      [first.body.id, actor.organization_id, actor.workspace_id],
    );
    assert.equal(changed.rowCount, 1);
    await c.query(
      "INSERT INTO agent_task_attempts(organization_id,workspace_id,task_id," +
        "attempt_no,state,worker_id,lease_token,request_key,provider,model," +
        "cost_amount_micros,error_code,retryable,finished_at) " +
        "VALUES($1,$2,$3,1,'UNKNOWN','fixture-reconciliation', $4,$5," +
        "'fixture-provider','fixture-model',0,'EXTERNAL_OUTCOME_UNKNOWN',false,now())",
      [
        actor.organization_id,
        actor.workspace_id,
        first.body.id,
        randomUUID(),
        randomUUID(),
      ],
    );
    await c.query("COMMIT");
  } catch (error) {
    await c.query("ROLLBACK");
    throw error;
  } finally {
    c.release();
  }

  const report = await inspectScopedImageTasks(pool, {
    organization_id: actor.organization_id,
    workspace_id: actor.workspace_id,
    max_tasks: 500,
  });
  assert.equal(report.supplier_invoice_verified, false);
  assert.equal(report.any_automatic_reconciliation_or_retry, false);
  assert.ok(report.unknown_tasks_requiring_manual_reconciliation >= 1);
  assert.ok(report.tasks_examined >= 2);
  assert.equal(report.limited_to_one_authorized_scope, true);
  assert.ok(!JSON.stringify(report).includes(first.body.id));
  assert.ok(!JSON.stringify(report).includes(actor.organization_id));
  const limited = await inspectScopedImageTasks(pool, {
    organization_id: actor.organization_id,
    workspace_id: actor.workspace_id,
    max_tasks: 1,
  });
  assert.equal(limited.tasks_examined, 1);
  assert.equal(limited.partial_scan, true);
  const otherAfter = await inspectScopedImageTasks(pool, {
    organization_id: otherActor.organization_id,
    workspace_id: otherActor.workspace_id,
  });
  assert.deepEqual(otherAfter, otherBefore);

  const unchanged = await pool.query(
    "SELECT state,attempt_count,spent_amount_micros,reserved_amount_micros " +
      "FROM agent_tasks WHERE id=$1 AND organization_id=$2 AND workspace_id=$3",
    [first.body.id, actor.organization_id, actor.workspace_id],
  );
  assert.equal(unchanged.rows[0].state, "UNKNOWN");
  assert.equal(unchanged.rows[0].attempt_count, 1);
  assert.equal(Number(unchanged.rows[0].spent_amount_micros), 0);
  assert.equal(Number(unchanged.rows[0].reserved_amount_micros), 2468);
});
