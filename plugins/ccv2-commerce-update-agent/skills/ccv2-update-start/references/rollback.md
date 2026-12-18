# Rollback Procedures

If the update fails, the user has two rollback options:

## Option A — Filesystem backup (always available)

```bash
cp -R update-artifacts/update-backups/backup-<RUN_ID>/custom core-customize/hybris/bin/custom
cp -R update-artifacts/update-backups/backup-<RUN_ID>/config core-customize/hybris/config
```

## Option B — Git revert (if git was enabled)

```bash
git checkout <original-branch>
git branch -D commerceupdate/<RUN_ID>
```

Both paths are documented in `update-artifacts/UPDATE_RUN.md` (written by the pre-flight script during Step 1 `[8/8]`).

## Notes

- The backup is always created before any code changes, even when `--force` is used.
- The git branch is created at the start of Step 1 `[6/8]`. If branch creation failed, only the filesystem backup is available.
- `<RUN_ID>` has the format `MM-DD-HH-MM` and is stored in `.claude/RUN_ID`.
