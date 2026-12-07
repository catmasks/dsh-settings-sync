# Settings Sync

Back up and restore DSH plugin settings, enabled state and installed packages through your own git repository. A restore installs missing plugins automatically; credentials stay with your git helper.

## Home

Review recent backups, restores, rollbacks and snapshots in reverse chronological order.

![Home: recent backup and restore activity](../assets/home.png)

## Remote

Write this machine's settings to the git repository, or restore them from it. Any version in the repository history can be rolled back, and a restore installs missing plugins automatically.

![Remote: backup, restore and repository history](../assets/remote.png)

## Snapshots

Snapshots stay on this machine, preserving a copy of your settings before an overwrite. Roll back to any snapshot at any time.

![Snapshots: local snapshot list](../assets/snapshot.png)
