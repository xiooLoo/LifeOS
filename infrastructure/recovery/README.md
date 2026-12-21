# Recovery

Recovery must be tested against an isolated blank target. Do not restore over an existing NAS database or overwrite an existing vault. The first recovery implementation must verify the export manifest, blob hashes, schema version, permissions and deletion tombstones.
