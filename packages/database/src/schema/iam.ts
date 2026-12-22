import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  pgSchema,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * IAM schema (mirrors packages/database/migrations/0001_iam_schema.sql,
 * 0002_iam_rls.sql, 0003_iam_credential.sql and 0004_iam_auth_functions.sql).
 *
 * Drizzle definitions are for typing/querying only. Reviewed SQL migrations are the
 * source of truth; RLS policies, helper functions and role privileges live in SQL.
 */
export const iam = pgSchema('iam');

const principalType = iam.enum('principal_type', ['OWNER', 'AGENT', 'INTEGRATION']);
const status = iam.enum('status', ['ACTIVE', 'DISABLED']);
const grantEffect = iam.enum('grant_effect', ['ALLOW', 'DENY']);
const action = iam.enum('action', ['READ', 'CREATE', 'UPDATE', 'DELETE', 'EXPORT']);

const instant = (name: string) => timestamp(name, { withTimezone: true });
const created = () => instant('created_at').notNull().defaultNow();
const id = () => uuid('id').primaryKey().defaultRandom();

export const principal = iam.table(
  'principal',
  {
    id: id(),
    principalType: principalType('principal_type').notNull(),
    displayName: text('display_name').notNull(),
    status: status('status').notNull(),
    createdAt: created(),
    updatedAt: instant('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('principal_display_name_present', sql`btrim(${t.displayName}) <> ''`),
    check('principal_updated_at_order', sql`${t.updatedAt} >= ${t.createdAt}`),
    uniqueIndex('principal_single_active_owner')
      .on(t.principalType)
      .where(sql`${t.principalType} = 'OWNER' AND ${t.status} = 'ACTIVE'`),
  ],
);

export const workspace = iam.table(
  'workspace',
  {
    id: id(),
    ownerPrincipalId: uuid('owner_principal_id').notNull(),
    name: text('name').notNull(),
    workspaceType: text('workspace_type').notNull(),
    status: status('status').notNull(),
    createdAt: created(),
  },
  (t) => [
    foreignKey({
      name: 'workspace_owner_fk',
      columns: [t.ownerPrincipalId],
      foreignColumns: [principal.id],
    }).onDelete('restrict'),
    check('workspace_name_present', sql`btrim(${t.name}) <> ''`),
    check('workspace_type_present', sql`btrim(${t.workspaceType}) <> ''`),
    index('workspace_owner_idx').on(t.ownerPrincipalId),
  ],
);

export const membership = iam.table(
  'membership',
  {
    workspaceId: uuid('workspace_id').notNull(),
    principalId: uuid('principal_id').notNull(),
    role: text('role').notNull(),
    status: status('status').notNull(),
    createdAt: created(),
    revokedAt: instant('revoked_at'),
  },
  (t) => [
    primaryKey({
      name: 'membership_pk',
      columns: [t.workspaceId, t.principalId],
    }),
    foreignKey({
      name: 'membership_workspace_fk',
      columns: [t.workspaceId],
      foreignColumns: [workspace.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'membership_principal_fk',
      columns: [t.principalId],
      foreignColumns: [principal.id],
    }).onDelete('restrict'),
    check('membership_role_present', sql`btrim(${t.role}) <> ''`),
    check(
      'membership_revocation_consistent',
      sql`(${t.status} = 'ACTIVE' AND ${t.revokedAt} IS NULL) OR (${t.status} = 'DISABLED' AND ${t.revokedAt} IS NOT NULL)`,
    ),
    check(
      'membership_revoked_after_created',
      sql`${t.revokedAt} IS NULL OR ${t.revokedAt} >= ${t.createdAt}`,
    ),
    index('membership_principal_idx').on(t.principalId),
  ],
);

export const resourceGrant = iam.table(
  'grant',
  {
    id: id(),
    workspaceId: uuid('workspace_id').notNull(),
    principalId: uuid('principal_id').notNull(),
    resourceType: text('resource_type').notNull(),
    resourceId: uuid('resource_id').notNull(),
    effect: grantEffect('effect').notNull(),
    actions: action('actions').array().notNull(),
    purpose: text('purpose').notNull(),
    maxSensitivity: smallint('max_sensitivity').notNull(),
    createdAt: created(),
    expiresAt: instant('expires_at').notNull(),
    revokedAt: instant('revoked_at'),
  },
  (t) => [
    foreignKey({
      name: 'grant_membership_fk',
      columns: [t.workspaceId, t.principalId],
      foreignColumns: [membership.workspaceId, membership.principalId],
    }).onDelete('restrict'),
    check('grant_resource_type_present', sql`btrim(${t.resourceType}) <> ''`),
    check('grant_actions_present', sql`cardinality(${t.actions}) > 0`),
    check('grant_purpose_present', sql`btrim(${t.purpose}) <> ''`),
    check('grant_max_sensitivity_range', sql`${t.maxSensitivity} BETWEEN 0 AND 3`),
    check('grant_expires_after_created', sql`${t.expiresAt} > ${t.createdAt}`),
    check(
      'grant_revoked_after_created',
      sql`${t.revokedAt} IS NULL OR ${t.revokedAt} >= ${t.createdAt}`,
    ),
    index('grant_lookup').on(t.workspaceId, t.principalId, t.resourceType, t.resourceId),
  ],
);

export const session = iam.table(
  'session',
  {
    id: id(),
    principalId: uuid('principal_id').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    createdAt: created(),
    expiresAt: instant('expires_at').notNull(),
    revokedAt: instant('revoked_at'),
    lastSeenAt: instant('last_seen_at'),
    ipHash: text('ip_hash'),
  },
  (t) => [
    foreignKey({
      name: 'session_principal_fk',
      columns: [t.principalId],
      foreignColumns: [principal.id],
    }).onDelete('restrict'),
    check('session_token_hash_present', sql`btrim(${t.tokenHash}) <> ''`),
    check('session_token_hash_length', sql`char_length(${t.tokenHash}) >= 32`),
    check('session_expires_after_created', sql`${t.expiresAt} > ${t.createdAt}`),
    check(
      'session_revoked_after_created',
      sql`${t.revokedAt} IS NULL OR ${t.revokedAt} >= ${t.createdAt}`,
    ),
    check(
      'session_last_seen_after_created',
      sql`${t.lastSeenAt} IS NULL OR ${t.lastSeenAt} >= ${t.createdAt}`,
    ),
    check('session_ip_hash_present', sql`${t.ipHash} IS NULL OR btrim(${t.ipHash}) <> ''`),
    index('session_principal_idx').on(t.principalId),
  ],
);

export const credential = iam.table(
  'credential',
  {
    principalId: uuid('principal_id').primaryKey(),
    loginName: text('login_name').notNull(),
    passwordHash: text('password_hash').notNull(),
    passwordUpdatedAt: instant('password_updated_at').notNull().defaultNow(),
    createdAt: created(),
    updatedAt: instant('updated_at').notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'credential_principal_fk',
      columns: [t.principalId],
      foreignColumns: [principal.id],
    }).onDelete('restrict'),
    check('credential_login_name_present', sql`btrim(${t.loginName}) <> ''`),
    check('credential_login_name_trimmed', sql`${t.loginName} = btrim(${t.loginName})`),
    check('credential_login_name_length', sql`char_length(${t.loginName}) BETWEEN 1 AND 100`),
    check(
      'credential_password_hash_format',
      sql`${t.passwordHash} ~ '^\\$argon2id\\$v=19\\$m=[0-9]{1,7},t=[0-9]{1,3},p=[0-9]{1,2}\\$[A-Za-z0-9+/]{16,64}\\$[A-Za-z0-9+/]{32,64}$'`,
    ),
    check('credential_created_order', sql`${t.passwordUpdatedAt} >= ${t.createdAt}`),
    check('credential_updated_at_order', sql`${t.updatedAt} >= ${t.createdAt}`),
    uniqueIndex('credential_login_name_lower_unique').on(sql`lower(${t.loginName})`),
  ],
);
