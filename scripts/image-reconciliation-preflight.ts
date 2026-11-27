/**
 * P1 image cost/UNKNOWN reconciliation preflight: pure read-only analysis.
 * Backend amounts are internal estimates, NOT verified provider invoices.
 * No database access, secrets, task mutations, retries or provider calls.
 */
export type MicroAmount = bigint | string | number;
export type TaskState =
  | "QUEUED"
  | "RUNNING"
  | "WAITING_RETRY"
  | "WAITING_CONFIRMATION"
  | "SUCCEEDED"
  | "PARTIAL"
  | "FAILED"
  | "UNKNOWN"
  | "CANCELLED";
export type AttemptState =
  "RUNNING" | "SUCCEEDED" | "PARTIAL" | "FAILED" | "UNKNOWN";
export type AttemptEvidence = {
  attempt_no: number;
  state: AttemptState;
  cost_amount_micros: MicroAmount;
  /** Presence flags ONLY, never expose request keys or provider operation IDs. */
  has_request_key: boolean;
  has_provider: boolean;
  has_model: boolean;
  has_provider_operation_ref: boolean;
};
export type ImageTaskEvidence = {
  state: TaskState;
  attempt_count: number;
  budget_currency: "USD" | "CNY" | "EUR";
  budget_amount_micros: MicroAmount;
  spent_amount_micros: MicroAmount;
  reserved_amount_micros: MicroAmount;
  attempts: AttemptEvidence[];
};
export type ImagePreflightIssue =
  | "INVALID_LEDGER_INPUT"
  | "ATTEMPT_COUNT_MISMATCH"
  | "ATTEMPT_SEQUENCE_MISMATCH"
  | "INTERNAL_SPENT_MISMATCH"
  | "BUDGET_OVERCOMMITTED"
  | "UNKNOWN_ATTEMPT_MISSING"
  | "UNKNOWN_EXTERNAL_EVIDENCE_INCOMPLETE"
  | "UNKNOWN_NO_RESERVE"
  | "REQUEST_KEY_MISSING";
export type ImagePreflightResult = {
  state: TaskState;
  currency: "USD" | "CNY" | "EUR";
  internal_spent_micros: string;
  internal_reserved_micros: string;
  requires_manual_reconciliation: boolean;
  auto_retry_permitted: false;
  supplier_invoice_verified: false;
  issues: ImagePreflightIssue[];
};
function micros(value: MicroAmount): bigint {
  if (typeof value === "bigint" && value >= 0n) return value;
  if (typeof value === "string" && /^(0|[1-9][0-9]*)$/.test(value))
    return BigInt(value);
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0)
    return BigInt(value);
  throw new Error("INVALID_MICROS");
}

/** Inspect a caller-authorized, internally consistent snapshot. Never auto-reconcile. */
export function preflightImageTask(
  task: ImageTaskEvidence,
): ImagePreflightResult {
  const issues = new Set<ImagePreflightIssue>();
  let budget = 0n,
    spent = 0n,
    reserve = 0n,
    knownAttemptCost = 0n;
  let validAmount = true;
  try {
    budget = micros(task.budget_amount_micros);
    spent = micros(task.spent_amount_micros);
    reserve = micros(task.reserved_amount_micros);
    if (budget === 0n) throw new Error("ZERO_BUDGET");
    for (const attempt of task.attempts) {
      const amount = micros(attempt.cost_amount_micros);
      if (attempt.state !== "UNKNOWN" && attempt.state !== "RUNNING")
        knownAttemptCost += amount;
    }
  } catch {
    validAmount = false;
    issues.add("INVALID_LEDGER_INPUT");
  }
  if (
    !Number.isSafeInteger(task.attempt_count) ||
    task.attempt_count < 0 ||
    task.attempt_count !== task.attempts.length
  )
    issues.add("ATTEMPT_COUNT_MISMATCH");
  const numbers = task.attempts.map((attempt) => attempt.attempt_no);
  if (
    new Set(numbers).size !== numbers.length ||
    numbers.some((n, index) => !Number.isSafeInteger(n) || n !== index + 1)
  )
    issues.add("ATTEMPT_SEQUENCE_MISMATCH");
  if (task.attempts.some((attempt) => !attempt.has_request_key))
    issues.add("REQUEST_KEY_MISSING");
  if (validAmount && spent !== knownAttemptCost)
    issues.add("INTERNAL_SPENT_MISMATCH");
  if (validAmount && spent + reserve > budget)
    issues.add("BUDGET_OVERCOMMITTED");

  if (task.state === "UNKNOWN") {
    const last = task.attempts.find(
      (attempt) => attempt.attempt_no === task.attempt_count,
    );
    if (!last || last.state !== "UNKNOWN")
      issues.add("UNKNOWN_ATTEMPT_MISSING");
    if (!last?.has_provider || !last?.has_model || !last?.has_request_key)
      issues.add("UNKNOWN_EXTERNAL_EVIDENCE_INCOMPLETE");
    if (validAmount && reserve === 0n) issues.add("UNKNOWN_NO_RESERVE");
  }
  return {
    state: task.state,
    currency: task.budget_currency,
    internal_spent_micros: validAmount ? spent.toString() : "UNVERIFIED",
    internal_reserved_micros: validAmount ? reserve.toString() : "UNVERIFIED",
    requires_manual_reconciliation: task.state === "UNKNOWN",
    auto_retry_permitted: false,
    supplier_invoice_verified: false,
    issues: [...issues].sort(),
  };
}

/** Counts only: no tenant, task, provider or credential identifiers. */
export function summarizeImagePreflight(items: ImagePreflightResult[]) {
  const issues_by_code: Record<string, number> = {};
  for (const item of items)
    for (const code of item.issues)
      issues_by_code[code] = (issues_by_code[code] ?? 0) + 1;
  return {
    tasks_examined: items.length,
    unknown_tasks_requiring_manual_reconciliation: items.filter(
      (item) => item.requires_manual_reconciliation,
    ).length,
    tasks_with_ledger_anomalies: items.filter((item) => item.issues.length > 0)
      .length,
    issues_by_code,
    supplier_invoice_verified: false as const,
    any_automatic_reconciliation_or_retry: false as const,
  };
}
