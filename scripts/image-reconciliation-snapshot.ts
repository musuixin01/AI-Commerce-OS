import {
  preflightImageTask,
  summarizeImagePreflight,
  type AttemptEvidence,
  type ImageTaskEvidence,
} from "./image-reconciliation-preflight";

type QueryResult = { rows: Record<string, any>[] };
export type ScopedReadClient = {
  query(sql: string, params?: unknown[]): Promise<QueryResult>;
  release(): void;
};
export type ScopedReadPool = { connect(): Promise<ScopedReadClient> };

export type ReadonlyImageScope = {
  organization_id: string;
  workspace_id: string;
  max_tasks?: number;
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Admin-only building block. Callers MUST authorize organization + workspace
 * before passing scope. This is not a public HTTP endpoint.
 * Uses a consistent PostgreSQL repeatable-read READ ONLY transaction.
 */
export async function inspectScopedImageTasks(
  pool: ScopedReadPool,
  scope: ReadonlyImageScope,
) {
  if (!uuid.test(scope.organization_id) || !uuid.test(scope.workspace_id))
    throw new Error("IMAGE_PREFLIGHT_INVALID_SCOPE");
  const max = scope.max_tasks ?? 100;
  if (!Number.isInteger(max) || max < 1 || max > 500)
    throw new Error("IMAGE_PREFLIGHT_INVALID_LIMIT");
  const client = await pool.connect();
  let begun = false;
  try {
    await client.query(
      "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
    );
    begun = true;
    const tasks = await client.query(
      "SELECT id,state,attempt_count,budget_currency,budget_amount_micros," +
        "spent_amount_micros,reserved_amount_micros FROM agent_tasks " +
        "WHERE organization_id=$1 AND workspace_id=$2 " +
        "AND intent='CATALOG_IMAGE_GENERATION' " +
        "ORDER BY created_at DESC,id DESC LIMIT $3",
      [scope.organization_id, scope.workspace_id, max + 1],
    );
    const selected = tasks.rows.slice(0, max);
    let attempts: Record<string, any>[] = [];
    if (selected.length) {
      const found = await client.query(
        "SELECT task_id,attempt_no,state,cost_amount_micros," +
          "(request_key IS NOT NULL) AS has_request_key," +
          "(provider IS NOT NULL) AS has_provider," +
          "(model IS NOT NULL) AS has_model," +
          "(provider_operation_ref IS NOT NULL) AS has_provider_operation_ref " +
          "FROM agent_task_attempts WHERE organization_id=$1 AND workspace_id=$2 " +
          "AND task_id=ANY($3::uuid[]) ORDER BY task_id,attempt_no",
        [
          scope.organization_id,
          scope.workspace_id,
          selected.map((row) => row.id),
        ],
      );
      attempts = found.rows;
    }
    const byTask = new Map<string, AttemptEvidence[]>();
    for (const attempt of attempts) {
      const list = byTask.get(attempt.task_id) ?? [];
      list.push({
        attempt_no: attempt.attempt_no,
        state: attempt.state,
        cost_amount_micros: attempt.cost_amount_micros,
        has_request_key: attempt.has_request_key === true,
        has_provider: attempt.has_provider === true,
        has_model: attempt.has_model === true,
        has_provider_operation_ref: attempt.has_provider_operation_ref === true,
      });
      byTask.set(attempt.task_id, list);
    }
    const results = selected.map((row) =>
      preflightImageTask({
        state: row.state,
        attempt_count: row.attempt_count,
        budget_currency: row.budget_currency,
        budget_amount_micros: row.budget_amount_micros,
        spent_amount_micros: row.spent_amount_micros,
        reserved_amount_micros: row.reserved_amount_micros,
        attempts: byTask.get(row.id) ?? [],
      } as ImageTaskEvidence),
    );
    await client.query("ROLLBACK");
    begun = false;
    return {
      ...summarizeImagePreflight(results),
      limited_to_one_authorized_scope: true as const,
      partial_scan: tasks.rows.length > max,
      scan_limit: max,
    };
  } catch (error) {
    if (begun) await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
