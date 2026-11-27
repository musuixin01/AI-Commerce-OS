import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import sharp from "sharp";

// This test exercises the actual React image review UI. Every API response is
// a fixture, never a real catalog write, worker execution or media permission check.
test("main/detail previews require confirmation and UNKNOWN blocks new image task", async ({
  page,
}) => {
  const catalogId = randomUUID();
  const sourceId = randomUUID();
  const taskId = randomUUID();
  const mainId = randomUUID();
  const detailId = randomUUID();
  const png = await sharp({
    create: {
      width: 120,
      height: 100,
      channels: 3,
      background: "#a48b6c",
    },
  })
    .png()
    .toBuffer();
  const webp = await sharp({
    create: {
      width: 256,
      height: 256,
      channels: 3,
      background: "#dfd4bc",
    },
  })
    .webp()
    .toBuffer();
  let draft: any = null;
  let taskCreated = false;
  let taskState = "SUCCEEDED";
  let mainConfirmed = false;
  let detailConfirmed = false;
  let imageTaskCreates = 0;
  const unexpected: string[] = [];

  const task = () => ({
    id: taskId,
    intent: "CATALOG_IMAGE_GENERATION",
    state: taskState,
    input_version: draft.version,
    budget: {
      currency: "USD",
      max_amount_micros: 5_000_000,
      spent_amount_micros: 0,
    },
    artifacts: [
      {
        id: "main-artifact",
        kind: "IMAGE",
        logical_key: "main-image",
        version: 1,
        source_refs: [],
        content: {
          media_id: mainId,
          preview_url: "/api/v1/generated-media/" + mainId + "/preview",
          media_version: 1,
          review_state: mainConfirmed ? "CONFIRMED" : "NEEDS_CONFIRMATION",
        },
      },
      {
        id: "detail-artifact",
        kind: "DETAIL_IMAGE",
        logical_key: "detail-image",
        version: 1,
        source_refs: [],
        content: {
          media_id: detailId,
          preview_url: "/api/v1/generated-media/" + detailId + "/preview",
          media_version: 1,
          review_state: detailConfirmed ? "CONFIRMED" : "NEEDS_CONFIRMATION",
        },
      },
    ],
  });

  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, "");
    const method = request.method();
    if (path === "/capabilities" && method === "GET") {
      return route.fulfill({
        json: {
          ai_configured: false,
          catalog_generation: {
            field_draft: "needs_model_configuration",
            image_generation: "available",
            cost_basis: "fixture_only",
          },
        },
      });
    }
    if (path === "/catalog-tasks" && method === "GET") {
      return route.fulfill({
        json: draft
          ? [
              {
                id: draft.id,
                title: draft.fields.title,
                version: draft.version,
                asset_count: draft.assets.length,
              },
            ]
          : [],
      });
    }
    if (path === "/catalog-tasks" && method === "POST") {
      draft = {
        id: catalogId,
        state: "NEEDS_INPUT",
        version: 1,
        fields: request.postDataJSON().fields,
        assets: [],
      };
      return route.fulfill({ status: 201, json: draft });
    }
    if (path === "/catalog-tasks/" + catalogId && method === "GET") {
      return route.fulfill({ json: draft });
    }
    if (path === "/catalog-tasks/" + catalogId && method === "PATCH") {
      draft = {
        ...draft,
        ...request.postDataJSON(),
        version: draft.version + 1,
      };
      return route.fulfill({ json: draft });
    }
    if (
      path === "/catalog-tasks/" + catalogId + "/assets" &&
      method === "POST"
    ) {
      expect(request.headers()["if-match"]).toBe(String(draft.version));
      draft = {
        ...draft,
        version: draft.version + 1,
        assets: [
          ...draft.assets,
          {
            id: sourceId,
            name: "实拍样品.png",
            preview_url:
              "/api/v1/catalog-tasks/" +
              catalogId +
              "/assets/" +
              sourceId +
              "/preview",
          },
        ],
      };
      return route.fulfill({ status: 201, json: draft });
    }
    if (path.endsWith("/preview") && method === "GET") {
      return route.fulfill({
        status: 200,
        contentType: "image/webp",
        body: webp,
      });
    }
    if (
      path === "/catalog-tasks/" + catalogId + "/agent-tasks" &&
      method === "GET"
    ) {
      return route.fulfill({
        json: taskCreated
          ? [{ id: taskId, intent: "CATALOG_IMAGE_GENERATION" }]
          : [],
      });
    }
    if (
      path === "/catalog-tasks/" + catalogId + "/agent-tasks" &&
      method === "POST"
    ) {
      expect(request.postDataJSON().intent).toBe("CATALOG_IMAGE_GENERATION");
      expect(request.headers()["if-match"]).toBe(String(draft.version));
      imageTaskCreates++;
      taskCreated = true;
      return route.fulfill({
        status: 201,
        json: {
          ...task(),
          state: "QUEUED",
          artifacts: [],
        },
      });
    }
    if (path === "/agent-tasks/" + taskId && method === "GET") {
      return route.fulfill({ json: task() });
    }
    for (const id of [mainId, detailId]) {
      if (path === "/generated-media/" + id + "/confirm" && method === "POST") {
        expect(request.headers()["if-match"]).toBe("1");
        expect(request.headers()["idempotency-key"]).toBeTruthy();
        if (id === mainId) mainConfirmed = true;
        if (id === detailId) detailConfirmed = true;
        return route.fulfill({
          status: 201,
          json: { id, review_state: "CONFIRMED" },
        });
      }
    }
    unexpected.push(method + " " + path);
    return route.fulfill({
      status: 500,
      json: { message: "Unmocked UI fixture endpoint" },
    });
  });

  await page.goto("/test/catalog-studio-harness.html");
  await page.getByLabel("商品名称", { exact: true }).fill("真实配件 UI 审核");
  await page.getByLabel("选择商品图片").setInputFiles({
    name: "实拍样品.png",
    mimeType: "image/png",
    buffer: png,
  });
  await expect(
    page.getByRole("button", { name: "AI 生成主图与详情图" }),
  ).toBeDisabled();
  await page
    .getByRole("button", { name: "保存素材与进度", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("素材与进度已保存");
  await expect(page.getByText("版本 v2", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "AI 生成主图与详情图" }).click();
  await expect(page.getByRole("status")).toContainText("图片生成任务已建立");

  await page.getByRole("tab", { name: "商品主图", exact: true }).click();
  await expect(page.getByAltText("AI 商品主图")).toBeVisible();
  await expect
    .poll(() =>
      page
        .getByAltText("AI 商品主图")
        .evaluate((e: HTMLImageElement) => e.naturalWidth),
    )
    .toBeGreaterThan(0);
  await expect(
    page.getByRole("region", { name: "图片预览" }).locator(".canvas-label"),
  ).toContainText("商品主图");
  await expect(
    page.getByRole("region", { name: "图片预览" }).locator(".canvas-label"),
  ).toContainText("待确认");
  await page.getByRole("button", { name: "确认此版本" }).click();
  await expect(
    page.getByRole("button", { name: "已确认此版本" }),
  ).toBeDisabled();
  expect(mainConfirmed).toBe(true);

  await page.getByRole("tab", { name: "详情图片", exact: true }).click();
  await expect(page.getByAltText("AI 详情图片")).toBeVisible();
  await expect(
    page.getByRole("region", { name: "图片预览" }).locator(".canvas-label"),
  ).toContainText("详情图片");
  await expect(
    page.getByRole("region", { name: "图片预览" }).locator(".canvas-label"),
  ).toContainText("待确认");
  await page.getByRole("button", { name: "确认此版本" }).click();
  await expect(
    page.getByRole("button", { name: "已确认此版本" }),
  ).toBeDisabled();
  expect(detailConfirmed).toBe(true);

  taskState = "UNKNOWN";
  await page.reload();
  await page.getByLabel("恢复制作草稿").selectOption(catalogId);
  await expect(
    page.getByRole("button", {
      name: "图片任务待对账，暂不可再次生成",
    }),
  ).toBeDisabled();
  await expect(
    page.getByText("外部结果未确认，系统不会自动重复生成；需先完成对账。"),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByRole("button", { name: "图片任务待对账，暂不可再次生成" }),
  ).toBeDisabled();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(imageTaskCreates).toBe(1);
  expect(unexpected).toEqual([]);
});
