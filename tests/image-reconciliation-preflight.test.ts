import { test } from "node:test";
import assert from "node:assert/strict";
import {
  preflightImageTask,
  summarizeImagePreflight,
  type ImageTaskEvidence,
} from "../scripts/image-reconciliation-preflight";

const example: ImageTaskEvidence = {
  state: "UNKNOWN",
  attempt_count: 1,
  budget_currency: "USD",
  budget_amount_micros: "2000000",
  spent_amount_micros: "0",
  reserved_amount_micros: "2000000",
  attempts: [
    {
      attempt_no: 1,
      state: "UNKNOWN",
      cost_amount_micros: "0",
      has_request_key: true,
      has_provider: true,
      has_model: true,
      has_provider_operation_ref: false,
    },
  ],
};
test("UNKNOWN keeps reserve and requires human reconciliation; estimate is not a bill", () => {
  const result = preflightImageTask(example);
  assert.deepEqual(result.issues, []);
  assert.equal(result.requires_manual_reconciliation, true);
  assert.equal(result.auto_retry_permitted, false);
  assert.equal(result.supplier_invoice_verified, false);
  assert.equal(result.internal_reserved_micros, "2000000");
});
test("missing provider boundary or reserve is flagged, never auto-retried", () => {
  const x = preflightImageTask({
    ...example,
    reserved_amount_micros: "0",
    attempts: [
      { ...example.attempts[0], has_provider: false, has_request_key: false },
    ],
  });
  assert.ok(x.issues.includes("UNKNOWN_NO_RESERVE"));
  assert.ok(x.issues.includes("UNKNOWN_EXTERNAL_EVIDENCE_INCOMPLETE"));
  assert.ok(x.issues.includes("REQUEST_KEY_MISSING"));
  assert.equal(x.auto_retry_permitted, false);
});
test("attempt sequence and internal estimates must balance exactly", () => {
  const x = preflightImageTask({
    ...example,
    state: "SUCCEEDED",
    attempt_count: 2,
    spent_amount_micros: "700",
    reserved_amount_micros: "0",
    attempts: [
      {
        ...example.attempts[0],
        attempt_no: 1,
        state: "FAILED",
        cost_amount_micros: "100",
      },
      {
        ...example.attempts[0],
        attempt_no: 2,
        state: "SUCCEEDED",
        cost_amount_micros: "500",
      },
    ],
  });
  assert.ok(x.issues.includes("INTERNAL_SPENT_MISMATCH"));
  assert.equal(x.supplier_invoice_verified, false);
  assert.ok(
    preflightImageTask({ ...example, attempt_count: 2 }).issues.includes(
      "ATTEMPT_COUNT_MISMATCH",
    ),
  );
});
test("bigint precision, invalid float and redacted aggregate counts", () => {
  const x = preflightImageTask({
    ...example,
    budget_amount_micros: "90071992547409930",
    spent_amount_micros: "90071992547409929",
  });
  assert.ok(x.issues.includes("BUDGET_OVERCOMMITTED"));
  const y = preflightImageTask({
    ...example,
    budget_amount_micros: Number.MAX_SAFE_INTEGER + 1,
  });
  assert.ok(y.issues.includes("INVALID_LEDGER_INPUT"));
  const report = summarizeImagePreflight([x, y]);
  assert.equal(report.tasks_examined, 2);
  assert.equal(report.unknown_tasks_requiring_manual_reconciliation, 2);
  assert.equal(report.supplier_invoice_verified, false);
  assert.ok(!JSON.stringify(report).includes("request_key"));
});
