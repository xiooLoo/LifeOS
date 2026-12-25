-- WB-R2B-0009 RLS: RLS and least-privilege grants for ops tables.
-- PREREQUISITE: role `lifeos_worker` (NOLOGIN, non-owner, non-superuser, no
-- BYPASSRLS) must be provisioned outside migrations (see init-db scripts) and
-- granted to `lifeos_app`, so the Worker reuses the `lifeos_app` connection
-- while satisfying TO lifeos_worker policies without an extra DB credential.
BEGIN;

ALTER TABLE ops.outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops.job ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops.worker_heartbeat ENABLE ROW LEVEL SECURITY;

-- Application role: may enqueue outbox/jobs only inside its workspace context
-- (owner writes are performed in the business transaction). No DELETE.
CREATE POLICY outbox_app_select ON ops.outbox FOR SELECT TO lifeos_app
  USING (workspace_id = iam.current_workspace_id() AND iam.has_active_context());
CREATE POLICY outbox_app_insert ON ops.outbox FOR INSERT TO lifeos_app
  WITH CHECK (
    workspace_id = iam.current_workspace_id()
    AND iam.has_active_context()
    AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id())
  );
CREATE POLICY job_app_select ON ops.job FOR SELECT TO lifeos_app
  USING (workspace_id = iam.current_workspace_id() AND iam.has_active_context());
CREATE POLICY job_app_insert ON ops.job FOR INSERT TO lifeos_app
  WITH CHECK (
    workspace_id = iam.current_workspace_id()
    AND iam.has_active_context()
    AND iam.is_workspace_owner(iam.current_workspace_id(), iam.current_principal_id())
  );

-- Worker role: may read/dispatch unpublished outbox and claim/update job leases
-- across workspaces (system tasks have workspace_id NULL), but cannot read
-- business content tables because they have no access to core.* policies.
CREATE POLICY outbox_worker_select ON ops.outbox FOR SELECT TO lifeos_worker USING (true);
CREATE POLICY outbox_worker_update ON ops.outbox FOR UPDATE TO lifeos_worker
  USING (published_at IS NULL) WITH CHECK (published_at IS NOT NULL);
CREATE POLICY job_worker_select ON ops.job FOR SELECT TO lifeos_worker USING (true);
CREATE POLICY job_worker_insert ON ops.job FOR INSERT TO lifeos_worker WITH CHECK (true);
CREATE POLICY job_worker_update ON ops.job FOR UPDATE TO lifeos_worker USING (true) WITH CHECK (true);
CREATE POLICY heartbeat_worker_all ON ops.worker_heartbeat FOR ALL TO lifeos_worker
  USING (true) WITH CHECK (true);

REVOKE ALL ON SCHEMA ops FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA ops FROM PUBLIC;
GRANT USAGE ON SCHEMA ops TO lifeos_app, lifeos_worker;
GRANT SELECT, INSERT ON TABLE ops.outbox, ops.job TO lifeos_app;
GRANT SELECT, INSERT, UPDATE ON TABLE ops.outbox, ops.job TO lifeos_worker;
GRANT SELECT, INSERT, UPDATE ON TABLE ops.worker_heartbeat TO lifeos_worker;
-- Sequences: bigserial on ops.outbox.id
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ops TO lifeos_app, lifeos_worker;

COMMIT;
