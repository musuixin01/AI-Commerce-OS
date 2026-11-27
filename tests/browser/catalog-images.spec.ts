import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import sharp from "sharp";

// Browser/UI contract only: the image artifacts and confirmations below are
// deliberate fixtures. Real DB/permissions/media persistence are covered by
// tests/catalog-image-worker.test.ts; no model or provider is invoked here.
test("image preview, per-version confirmation and UNKNOWN retry block", async ({
  page,
}) => {
  const sourcePng = await sharp({
    create: { width: 120, height: 90, channels: 3, background: "#987c60" },
  })
    .png()
    .toBuffer();
  const preview = await sharp({
    create: { width: 256, height: 256, channels: 3, background: "#e4d7bd" },
  })
    .webp()
    .toBuffer();

  await page.route("**/api/v1/capabilities", async (route) => {
    const response = await route.fetch();
    const real = await response.json();
    await route.fulfill({
      response,
      json: {
        ...real,
        catalog_generation: {
          ...real.catalog_generation,
          image_generation: "available",
        },
      },
    });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "以运营身份进入" }).click();
  await page.getByRole("button", { name: "商品中心", exact: true }).click();
  await page
    .getByLabel("商品名称", { exact: true })
    .fill("UI 图片审核测试配件");
  await page.getByLabel("选择商品图片").setInputFiles({
    name: "结构原图.png",
    mimeType: "image/png",
    buffer: sourcePng,
  });
  await page
    .getByRole("button", { name: "保存素材与进度", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("素材与进度已保存");

  const catalogId = await page.getByLabel("恢复制作草稿").inputValue();
  expect(catalogId).toBeTruthy();
  const started = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      r.url().endsWith("/catalog-tasks/" + catalogId + "/agent-tasks"),
  );
  await page.getByRole("button", { name: "AI 生成主图与详情图" }).click();
  const taskResponse = await started;
  expect(taskResponse.status()).toBe(201);
  const created = await taskResponse.json();
  const taskId: string = created.id;
  expect(taskId).toBeTruthy();

  const mainId = randomUUID();
  const detailId = randomUUID();
  let mockState = "SUCCEEDED";
  let confirmedMain = false;
  let confirmedDetail = false;
  const artifact = (
    kind: "IMAGE" | "DETAIL_IMAGE",
    id: string,
    confirmed: boolean,
  ) => ({
    id: randomUUID(),
    kind,
    logical_key: kind === "IMAGE" ? "main-image" : "detail-image",
    version: 1,
    content: {
      media_id: id,
      preview_url: "/api/v1/generated-media/" + id + "/preview",
      role: kind === "IMAGE" ? "MAIN_IMAGE" : "DETAIL_IMAGE",
      media_version: 1,
      review_state: confirmed ? "CONFIRMED" : "NEEDS_CONFIRMATION",
    },
    source_refs: [],
  });

  await page.route("**/api/v1/agent-tasks/" + taskId, async (route) => {
    await route.fulfill({
      json: {
        id: taskId,
        intent: "CATALOG_IMAGE_GENERATION",
        state: mockState,
        input_version: created.input_version,
        budget: {
          currency: "USD",
          max_amount_micros: 5_000_000,
          spent_amount_micros: 0,
        },
        artifacts: [
          artifact("IMAGE", mainId, confirmedMain),
          artifact("DETAIL_IMAGE", detailId, confirmedDetail),
        ],
      },
    });
  });
  await page.route("**/api/v1/generated-media/*/preview", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "image/webp",
      body: preview,
    });
  });
  await page.route("**/api/v1/generated-media/*/confirm", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const id = path.split("/").at(-2);
    expect(route.request().method()).toBe("POST");
    expect(route.request().headers()["if-match"]).toBe("1");
    expect(route.request().headers()["idempotency-key"]).toBeTruthy();
    if (id === mainId) confirmedMain = true;
    else if (id === detailId) confirmedDetail = true;
    else throw new Error("Unexpected test media id");
    await route.fulfill({
      status: 201,
      json: { id, review_state: "CONFIRMED" },
    });
  });

  await page.getByRole("tab", { name: "商品主图", exact: true }).click();
  await expect(page.getByAltText("AI 商品主图")).toBeVisible();
  await expect
    .poll(() =>
      page
        .getByAltText("AI 商品主图")
        .evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBeGreaterThan(0);
  await expect(page.getByText("商品主图 · v1 · 待确认")).toBeVisible();
  await page.getByRole("button", { name: "确认此版本" }).click();
  await expect(
    page.getByRole("button", { name: "已确认此版本" }),
  ).toBeDisabled();
  expect(confirmedMain).toBe(true);

  await page.getByRole("tab", { name: "详情图片", exact: true }).click();
  await expect(page.getByAltText("AI 详情图片")).toBeVisible();
  await expect(page.getByText("详情图片 · v1 · 待确认")).toBeVisible();
  await page.getByRole("button", { name: "确认此版本" }).click();
  await expect(
    page.getByRole("button", { name: "已确认此版本" }),
  ).toBeDisabled();
  expect(confirmedDetail).toBe(true);

  // A browser refresh must not turn an UNKNOWN task into a new billable call.
  mockState = "UNKNOWN";
  await page.reload();
  await page.getByRole("button", { name: "商品中心", exact: true }).click();
  await page.getByLabel("恢复制作草稿").selectOption(catalogId);
  await expect(
    page.getByRole("button", { name: "图片任务待对账，暂不可再次生成" }),
  ).toBeDisabled();
  await expect(
    page.getByText("外部结果未确认，系统不会自动重复生成；需先完成对账。"),
  ).toBeVisible();
});
