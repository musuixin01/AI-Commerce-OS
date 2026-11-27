import { test } from "node:test";
import assert from "node:assert/strict";
import { inspectScopedImageTasks } from "../scripts/image-reconciliation-snapshot";
const org = "11111111-1111-4111-8111-111111111111";
const ws = "22222222-2222-4222-8222-222222222222";
const id = "33333333-3333-4333-8333-333333333333";

test("repeatable-read transaction is scoped and returns redacted counts only", async () => {
  const queries: { sql: string; params?: unknown[] }[] = [];
  let released = false;
  const pool = {
    connect: async () => ({
      query: async (sql: string, params?: unknown[]) => {
        queries.push({ sql, params });
        if (sql.includes("FROM agent_tasks "))
          return {
            rows: [
              {
                id,
                state: "UNKNOWN",
                attempt_count: 1,
                budget_currency: "USD",
                budget_amount_micros: "2000000",
                spent_amount_micros: "0",
                reserved_amount_micros: "2000000",
              },
            ],
          };
        if (sql.includes("FROM agent_task_attempts "))
          return {
            rows: [
              {
                task_id: id,
                attempt_no: 1,
                state: "UNKNOWN",
                cost_amount_micros: "0",
                has_provider: true,
                has_model: true,
                has_request_key: true,
                has_provider_operation_ref: false,
              },
            ],
          };
        return { rows: [] };
      },
      release: () => {
        released = true;
      },
    }),
  };
  const result = await inspectScopedImageTasks(pool, {
    organization_id: org,
    workspace_id: ws,
  });
  assert.equal(result.tasks_examined, 1);
  assert.equal(result.unknown_tasks_requiring_manual_reconciliation, 1);
  assert.equal(result.supplier_invoice_verified, false);
  assert.equal(result.partial_scan, false);
  assert.equal(result.limited_to_one_authorized_scope, true);
  assert.ok(released);
  assert.match(queries[0].sql, /REPEATABLE READ READ ONLY/);
  assert.match(queries.at(-1)!.sql, /ROLLBACK/);
  assert.deepEqual(queries[1].params, [org, ws, 101]);
  assert.deepEqual(queries[2].params, [org, ws, [id]]);
  assert.ok(!JSON.stringify(result).includes(id));
  assert.ok(!JSON.stringify(result).includes(org));
});
test("invalid scope and excessive scan limits fail before opening DB", async () => {
  const pool = {
    connect: async () => {
      throw new Error("SHOULD_NOT_CONNECT");
    },
  };
  await assert.rejects(
    () =>
      inspectScopedImageTasks(pool, {
        organization_id: "../invalid",
        workspace_id: ws,
      }),
    /INVALID_SCOPE/,
  );
  await assert.rejects(
    () =>
      inspectScopedImageTasks(pool, {
        organization_id: org,
        workspace_id: ws,
        max_tasks: 501,
      }),
    /INVALID_LIMIT/,
  );
});
test("query failure rolls back read-only transaction and releases connection", async () => {
  const commands: string[] = [];
  let released = false;
  const pool = {
    connect: async () => ({
      query: async (sql: string) => {
        commands.push(sql);
        if (sql.includes("FROM agent_tasks"))
          throw new Error("FIXTURE_QUERY_FAIL");
        return { rows: [] };
      },
      release: () => {
        released = true;
      },
    }),
  };
  await assert.rejects(
    () =>
      inspectScopedImageTasks(pool, {
        organization_id: org,
        workspace_id: ws,
      }),
    /FIXTURE_QUERY_FAIL/,
  );
  assert.equal(
    commands[0],
    "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
  );
  assert.equal(commands.at(-1), "ROLLBACK");
  assert.equal(released, true);
});
