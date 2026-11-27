import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { MedusaApp, MedusaAppMigrateUp } from "@medusajs/framework/modules-sdk";
import { ScopedCommerceGateway } from "./scope.js";
import { verifyScopedInventoryBinding } from "./rls.js";

const url = process.env.POC_DATABASE_URL;
if (!url || !/^postgresql:\/\/[^\s]+@127\.0\.0\.1:\d+\/postgres$/.test(url)) {
  throw new Error("POC_DATABASE_URL must refer to disposable loopback PostgreSQL");
}
const config = {
  modulesConfig: {
    product: { resolve: "@medusajs/product" },
    inventory: { resolve: "@medusajs/inventory" },
    stock_location: { resolve: "@medusajs/stock-location" },
  },
  sharedResourcesConfig: { database: { clientUrl: url } },
};
let app: Awaited<ReturnType<typeof MedusaApp>> | undefined;
let exitCode = 0;
try {
  console.log("[poc] applying migrations in disposable database...");
  await MedusaAppMigrateUp(config);
  app = await MedusaApp(config);
  const products = app.modules.product as any;
  const inventory = app.modules.inventory as any;
  const locations = app.modules.stock_location as any;
  assert.ok(products && inventory && locations, "Product, Inventory and Stock Location must load");

  const gateway = new ScopedCommerceGateway(products);
  const localCatalogId = randomUUID();
  const scope = {
    organization_id: "poc-organization",
    workspace_id: "poc-workspace",
    role: "ops" as const,
    active: true,
  };
  const title = "POC test product " + randomUUID();
  const created = await gateway.createDraft(scope, localCatalogId, title);
  assert.equal((await gateway.readDraft(scope, localCatalogId)).title, title);
  await assert.rejects(
    gateway.readDraft({ ...scope, organization_id: "other-organization" }, localCatalogId),
    /NOT_FOUND/,
  );
  await assert.rejects(
    gateway.readDraft({ ...scope, workspace_id: "other-workspace" }, localCatalogId),
    /NOT_FOUND/,
  );
  await assert.rejects(
    gateway.readDraft({ ...scope, active: false }, localCatalogId),
    /MEMBERSHIP_REVOKED/,
  );

  // Confirm the real Product module persists a variant and its seller SKU.
  const sellerSku = "POC-V-" + randomUUID().slice(0, 8);
  const variantProduct = await products.createProducts({
    title: "Agricultural part " + randomUUID(),
    status: "draft",
    options: [{ title: "Specification", values: ["A", "B"] }],
    variants: [{ title: "Specification A", sku: sellerSku, options: { Specification: "A" } }],
  });
  const variants = await products.listProductVariants({ product_id: variantProduct.id });
  const variant = variants.find((entry: any) => entry.sku === sellerSku);
  assert.ok(variant, "Product variant and SKU must persist");

  const sku = "POC-" + randomUUID().slice(0, 8);
  const item = await inventory.createInventoryItems({
    title: "POC test inventory",
    sku,
    requires_shipping: true,
  });
  assert.equal((await inventory.retrieveInventoryItem(item.id)).sku, sku);
  const location = await locations.createStockLocations({ name: "POC warehouse" });
  const level = await inventory.createInventoryLevels({
    inventory_item_id: item.id,
    location_id: location.id,
    stocked_quantity: 12,
  });
  const levels = await inventory.listInventoryLevels({
    inventory_item_id: item.id,
    location_id: location.id,
  });
  assert.ok(levels.some((entry: any) => entry.id === level.id && Number(entry.stocked_quantity) === 12));
  await verifyScopedInventoryBinding(url, scope, localCatalogId, variant.id, item.id);
  console.log("[poc] PASS: real variant/SKU, inventory item, stock location and quantity");

  console.log("[poc] PASS: real Product create/read and Inventory create/read");
  console.log("[poc] PASS: cross-organization, cross-workspace, revoked-membership denials");
  console.log("[poc] Note: Medusa Product↔Inventory native module link and production tenant adapter remain separate work.");
} catch (error) {
  exitCode = 1;
  console.error("[poc] FAILED", error);
} finally {
  if (app) {
    const closed = await Promise.race([
      app.onApplicationShutdown().then(() => true).catch((error) => {
        console.error("[poc] module shutdown error", error);
        return false;
      }),
      sleep(5000).then(() => false),
    ]);
    if (!closed) console.warn("[poc] module shutdown exceeded 5s; disposable child process will exit");
  }
}
// Medusa's isolated module container can retain handles after the operations pass.
// This process is dedicated to a throwaway database; the parent always removes it.
process.exit(exitCode);
