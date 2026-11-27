import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import type { Subject } from "./scope.js";

// Disposable POC-only RLS proof. Production would use OS's authoritative
// Membership, durable link migration, explicit transactions and audit trail.
export async function verifyScopedInventoryBinding(
  url: string,
  actor: Subject,
  localCatalogId: string,
  variantId: string,
  inventoryId: string,
): Promise<void> {
  const pool = new Pool({ connectionString: url, max: 2 });
  async function scopedQuery(
    subject: Subject,
    sql: string,
    params: unknown[],
    writing = false,
  ) {
    if (!subject.active) throw new Error("MEMBERSHIP_REVOKED");
    if (!subject.organization_id || !subject.workspace_id) throw new Error("SCOPE_MISSING");
    if (writing && subject.role === "support") throw new Error("FORBIDDEN");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // The query role is NOT the Postgres superuser running the migrations.
      await client.query("SET LOCAL ROLE poc_scope_client");
      await client.query("SELECT set_config('app.organization_id',$1,true)", [subject.organization_id]);
      await client.query("SELECT set_config('app.workspace_id',$1,true)", [subject.workspace_id]);
      const proof = await client.query(
        "SELECT current_user AS role, row_security_active('poc_variant_inventory_bindings'::regclass) AS rls",
      );
      assert.equal(proof.rows[0].role, "poc_scope_client");
      assert.equal(proof.rows[0].rls, true);
      const result = await client.query(sql, params);
      await client.query("COMMIT");
      return result.rows;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  try {
    await pool.query("CREATE ROLE poc_scope_client NOLOGIN");
    await pool.query(
      "CREATE TABLE poc_variant_inventory_bindings (" +
      "organization_id text NOT NULL, workspace_id text NOT NULL," +
      "local_catalog_id uuid NOT NULL, product_variant_id text NOT NULL," +
      "inventory_item_id text NOT NULL," +
      "PRIMARY KEY (organization_id, workspace_id, local_catalog_id))",
    );
    await pool.query("ALTER TABLE poc_variant_inventory_bindings ENABLE ROW LEVEL SECURITY");
    await pool.query("ALTER TABLE poc_variant_inventory_bindings FORCE ROW LEVEL SECURITY");
    await pool.query(
      "CREATE POLICY poc_scope_policy ON poc_variant_inventory_bindings FOR ALL TO poc_scope_client " +
      "USING (organization_id = current_setting('app.organization_id',true) " +
      "AND workspace_id = current_setting('app.workspace_id',true)) " +
      "WITH CHECK (organization_id = current_setting('app.organization_id',true) " +
      "AND workspace_id = current_setting('app.workspace_id',true))",
    );
    await pool.query("GRANT USAGE ON SCHEMA public TO poc_scope_client");
    await pool.query("GRANT SELECT, INSERT ON poc_variant_inventory_bindings TO poc_scope_client");

    const insert = "INSERT INTO poc_variant_inventory_bindings " +
      "(organization_id,workspace_id,local_catalog_id,product_variant_id,inventory_item_id) " +
      "VALUES ($1,$2,$3,$4,$5)";
    const row = [actor.organization_id, actor.workspace_id, localCatalogId, variantId, inventoryId];
    await scopedQuery(actor, insert, row, true);
    const find = "SELECT product_variant_id,inventory_item_id FROM poc_variant_inventory_bindings WHERE local_catalog_id=$1";
    assert.deepEqual(
      await scopedQuery(actor, find, [localCatalogId]),
      [{ product_variant_id: variantId, inventory_item_id: inventoryId }],
    );
    const wrongOrg = { ...actor, organization_id: "different-organization" };
    const wrongWorkspace = { ...actor, workspace_id: "different-workspace" };
    assert.deepEqual(await scopedQuery(wrongOrg, find, [localCatalogId]), []);
    assert.deepEqual(await scopedQuery(wrongWorkspace, find, [localCatalogId]), []);
    await assert.rejects(scopedQuery({ ...actor, active: false }, find, [localCatalogId]), /MEMBERSHIP_REVOKED/);
    await assert.rejects(
      scopedQuery({ ...actor, role: "support" }, insert, [
        actor.organization_id, actor.workspace_id, randomUUID(), variantId, inventoryId,
      ], true),
      /FORBIDDEN/,
    );
    await assert.rejects(
      scopedQuery(wrongOrg, insert, [
        actor.organization_id, actor.workspace_id, randomUUID(), variantId, inventoryId,
      ], true),
      (error: any) => error?.code === "42501",
      "PostgreSQL RLS must reject cross-tenant insert",
    );
    console.log("[poc] PASS: real Postgres RLS scope filtering and cross-tenant insert rejection");
    console.log("[poc] Note: the RLS table is POC-only; there is no production Medusa Link or membership bridge.");
  } finally {
    await pool.end();
  }
}
