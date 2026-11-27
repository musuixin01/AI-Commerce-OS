-- E2-01b: fail closed if existing data violates the invariant.
-- Never delete/reassign live tasks automatically; reconcile duplicates first.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM agent_tasks
    WHERE intent = 'CATALOG_IMAGE_GENERATION'
      AND state IN ('QUEUED','RUNNING','WAITING_RETRY','WAITING_CONFIRMATION','UNKNOWN')
    GROUP BY organization_id,workspace_id,catalog_task_id
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Active image task duplicates require reconciliation before migration 007';
  END IF;
END $$;

-- Guard even non-API inserts; completed/failed/cancelled tasks remain as history.
CREATE UNIQUE INDEX agent_image_task_one_active_per_catalog
  ON agent_tasks(organization_id,workspace_id,catalog_task_id)
  WHERE intent = 'CATALOG_IMAGE_GENERATION'
    AND state IN ('QUEUED','RUNNING','WAITING_RETRY','WAITING_CONFIRMATION','UNKNOWN');
