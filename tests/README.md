# Test Strategy

Initial test categories:
- unit: pure domain functions and value objects;
- integration: disposable PostgreSQL, transaction boundaries, outbox and file adapter;
- security: cross-workspace isolation, object-level access, prompt injection and file handling;
- e2e: inbox, event, timeline, search and export flows;
- recovery: restore to a clean isolated target and verify checksums.

Only synthetic data may be used in automated tests.
