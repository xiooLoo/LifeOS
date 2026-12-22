/**
 * Database schema entry point.
 *
 * Authoritative SQL migrations will live in ./migrations.
 * Do not apply migrations to any NAS or production database from this package
 * without a separately approved task.
 */
export const databaseSchemaVersion = '0.1.0-skeleton';
export * from './iam.js';
