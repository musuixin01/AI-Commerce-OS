import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { ScopedCommerceGateway, type Subject } from "./scope.js";

function harness() {
  let reads = 0;
  let writes = 0;
  const store = new Map<string, { id: string; title: string }>();
  const gateway = new ScopedCommerceGateway({
    async createProducts(input) {
      writes++;
      const product = { id: randomUUID(), title: input.title };
      store.set(product.id, product);
      return product;
    },
    async retrieveProduct(id) {
      reads++;
      const product = store.get(id);
      if (!product) throw new Error("NOT_FOUND");
      return product;
    },
  });
  return { gateway, counts: () => ({ reads, writes }) };
}

const subject = (org: string, workspace: string, role: Subject["role"] = "ops", active = true): Subject => ({
  organization_id: org, workspace_id: workspace, role, active,
});

test("organization and workspace boundaries fail closed", async () => {
  const { gateway, counts } = harness();
  const localId = randomUUID();
  await gateway.createDraft(subject("org-a", "ws-1"), localId, "Test product");
  assert.equal((await gateway.readDraft(subject("org-a", "ws-1"), localId)).title, "Test product");
  await assert.rejects(gateway.readDraft(subject("org-b", "ws-1"), localId), /NOT_FOUND/);
  await assert.rejects(gateway.readDraft(subject("org-a", "ws-2"), localId), /NOT_FOUND/);
  assert.deepEqual(counts(), { reads: 1, writes: 1 });
});

test("revoked membership and support role cannot write", async () => {
  const { gateway, counts } = harness();
  const localId = randomUUID();
  await gateway.createDraft(subject("org-a", "ws-1"), localId, "Test product");
  await assert.rejects(gateway.readDraft(subject("org-a", "ws-1", "ops", false), localId), /MEMBERSHIP_REVOKED/);
  await assert.rejects(gateway.createDraft(subject("org-a", "ws-1", "ops", false), randomUUID(), "Denied"), /MEMBERSHIP_REVOKED/);
  await assert.rejects(gateway.createDraft(subject("org-a", "ws-1", "support"), randomUUID(), "Denied"), /FORBIDDEN/);
  assert.deepEqual(counts(), { reads: 0, writes: 1 });
});

test("a local catalog id cannot be rebound or replaced with arbitrary input", async () => {
  const { gateway, counts } = harness();
  const localId = randomUUID();
  await gateway.createDraft(subject("org-a", "ws-1"), localId, "Original");
  await assert.rejects(gateway.createDraft(subject("org-a", "ws-1"), localId, "Tampered"), /ALREADY_LINKED/);
  await assert.rejects(gateway.readDraft(subject("org-a", "ws-1"), "medusa_product_123"), /INVALID_LOCAL_ID/);
  assert.deepEqual(counts(), { reads: 0, writes: 1 });
});
