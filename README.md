# Settings Sync

**English** | [简体中文](README.zh-CN.md)

A DeepSeek Harness (DSH) plugin that backs up and restores your profile's plugin settings, plugin enabled state and plugin package set through your own private git repository. On another machine, a restore installs the plugins you are missing — a fresh profile comes back with working plugins and settings, not just a list of package names.

The plugin never reads or stores credentials. Git itself handles authentication through the credential helper configured on your machine.

## Features

- **Backup / restore** through your own private git repository.
- **Plugin package set** — a restore installs missing plugins (only reproducible specs: exact versions and https URLs; never silently upgrades or downgrades what is already installed).
- **Nine portable data categories** — other plugins' settings, plugin enabled state, MCP server definitions, system prompts, skills, agent presets, global instructions (`AGENTS.md`), UI preferences and plugin-private config. Each can be toggled.
- **Local snapshots** — no repository or network needed; generate one and roll back to it at any time.
- **Scheduled sync** — backup and restore schedules are independent; use either, both, or neither (button-only mode). The scheduled-restore conflict policy (local-first / ask) only matters when the restore interval is above zero: with the interval off, scheduled restore never runs, and the panel says so.
- **Safe by default** — secrets, tokens, absolute paths and `!!js` expressions never enter the sync payload.
- **Error log** — failures are also written to `<workspace>/local/logs/settings-sync.log` (on by default, capped at 5 MB per file, 3 files kept — the current one plus `.1` and `.2`, oldest dropped, so at most 15 MB total). Each line records the action, time, message, DSH version and plugin version, so a scheduled failure on an unattended machine leaves a trail. Time is written as local `YYYY-MM-DD HH:mm:ss`. The log never enters the sync payload, and **Open log** in Settings hands the folder to your file manager.

## How it works

**Two independent routes.** The workspace holds two sibling directories: `remote/` (the git work tree) and `local/` (snapshots). The remote route does backup/restore over git; the local route just copies files and never touches the network.

- **Backup** collects the enabled data layers, writes them into `remote/`, then commits and pushes. The repository carries a `manifest.json` with every file's size and sha256, written **last** — a half-pushed revision is never mistaken for a complete one.
- **Restore** fetches and verifies the remote, shows a read-only plan (files to write, packages to install, conflicts), and only after confirmation records the current state, installs missing packages and writes settings. Any failure midway is rolled back from that journal. Under the local-first policy, a scheduled restore decides **conflicts only** (keep the local side); remote changes the local machine never touched are still applied. Manual restores always ask per conflict.
- **Authentication** uses fixed git arguments with `GIT_TERMINAL_PROMPT=0`; only your git credential helper authenticates. With no helper configured, the sync fails fast with a hint instead of showing a login popup.

The plugin's own configuration (repository, workspace path, branch, schedules) is deliberately excluded from the payload — otherwise machine A's workspace path would be restored onto machine B.

## Getting started

Prerequisites: Git on `PATH`; a private git repository you own, with a credential helper configured for its host; a workspace directory outside the DSH profile, `node_modules` and `$DSH_HOME`.

Configure the repository, branch and workspace in **Settings → Settings Sync**, then press **Back up now** or **Restore now**. You can also use your profile patch:

```yaml
- id: settings-sync
  config:
    workspacePath: D:/dsh-sync-workspace
    repo: https://github.com/owner/repo.git
    branch: main
```
