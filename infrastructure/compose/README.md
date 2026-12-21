# Compose Infrastructure

No Compose runtime file is created in the skeleton.

When the deployment phase is separately approved:
- create isolated project-specific networks and named volumes;
- never expose PostgreSQL publicly;
- do not mount Docker socket;
- pin image versions and digests;
- run containers as non-root where supported;
- keep database and vault data outside the source repository;
- use a separate deployment approval and rollback plan.
