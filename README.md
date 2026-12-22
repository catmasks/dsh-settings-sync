<div align="center">
  <b style="font-size: 1.15em;">Plugin-settings sync for DSH: back up and restore through your own private git repo, and a restore installs the plugins you are missing</b><br /><br />
  <a href="https://github.com/catmasks/dsh-settings-sync/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/catmasks/dsh-settings-sync" /></a>
  <a href="https://github.com/catmasks/dsh-settings-sync/blob/main/LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-yellow.svg" /></a>
  <a href="https://www.npmjs.com/package/@deepseek-ai/dsh?activeTab=versions"><img alt="Supported DSH version: 0.2.2-rc.1+" src="https://img.shields.io/badge/DSH-0.2.2--rc.1%2B-4d6bfe" /></a>
  <a href="https://www.npmjs.com/package/dsh-settings-sync"><img alt="npm version" src="https://img.shields.io/npm/v/dsh-settings-sync" /></a>
</div>
<div align="center">
  🌏 <a href="https://github.com/catmasks/dsh-settings-sync/blob/main/README.zh-CN.md">简体中文</a> · <a href="https://github.com/catmasks/dsh-settings-sync/blob/main/README.md"><b>English</b></a>
</div>

Settings Sync is a DeepSeek Harness plugin: back up and restore your profile's plugin settings, plugin enabled state and plugin package set through your own private git repository. On another machine, a restore installs the plugins you are missing — a fresh profile comes back with working plugins and settings, not just a list of package names.

What it syncs:

- Plugin settings
- Plugin inventory and enabled state
- MCP server definitions (credentials stripped)
- Prompt evidence
- Skills
- Agent presets
- Global instructions `AGENTS.md`
- UI preferences
- Plugin-private config (whitelisted)

> A restore only installs **reproducible** sources (exact versions / https URLs) and never upgrades or downgrades what is already installed;
> the plugin's own configuration (repository, workspace path, branch, schedules) is deliberately excluded from the payload — otherwise machine A's paths would be restored onto machine B.

```sh
dsh plugin --profile <profile> add dsh-settings-sync
```

The plugin never reads or stores credentials: authentication is left entirely to the git credential helper configured on your machine.

---

## What is this? 🤔

Your DSH carries your plugins, settings, MCP servers, skills… Moving to a new computer means configuring all of it again. **Settings Sync makes it follow you:**

```text
┌──────────────┐   ① backup (push)   ┌──────────────────┐   ② restore (pull)  ┌──────────────┐
│  Machine A   │ ─────────────────►  │  Your own        │ ─────────────────►  │  Machine B   │
│ plugins+conf │                     │  private git repo│                     │ plugins+conf │
└──────────────┘                     └──────────────────┘                     └──────────────┘
```

> ⚠️ **Safety first**: secrets, tokens, absolute paths and executable expressions (`!!js`) never enter the sync payload by default. See the "🔒 Security" section below.

---

## 🎯 Typical use cases

### Sync DSH settings across machines

Push and pull through a private git repository so several machines share the same plugin settings, enabled state and MCP definitions.

### Restore DSH on another computer

Back the current environment up to the repository, then pull and restore on a fresh Windows / macOS / Linux machine. A restore **installs the plugins you are missing** (only reproducible specs: exact versions and https URLs; never silently upgrades or downgrades what is already installed).

### Scheduled backup / scheduled receive

Backup and restore are two independent schedules: enable one, both, or neither (button-only mode). The scheduled-restore conflict policy (local-first / ask) only matters when the restore interval is above zero — with the interval off, scheduled restore never runs, and the panel says so.

### A way back without a network

Local snapshots need no repository and no network: generate one whenever you like, roll back whenever you like. Snapshots live only in the local `local/` directory, fully isolated from the remote repository.

---

## ✨ Core features

| Icon | Feature                           | One-line summary                                                                                                                                      |
| :--: | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
|  🚀  | **Backup / restore**              | Push and pull configuration through your own private git repository.                                                                                  |
|  🧩  | **Restore installs plugins**      | Missing plugins are installed automatically; only exact versions and https sources, and installed plugins are never version-changed.                  |
|  📦  | **Nine portable data categories** | Plugin settings, enabled state, MCP, prompts, skills, agent presets, global instructions, UI preferences and plugin-private config — each toggleable. |
|  👀  | **Preview before restore**        | A restore first shows a read-only plan (which files, which plugins, where conflicts are) and only applies it after you confirm.                       |
|  ⚔️  | **Conflict handling**             | Same data changed on both sides? Pick "keep local" or "use repository" per item; scheduled restores can default to local-first.                       |
|  ↩️  | **Automatic rollback on failure** | A restore that fails midway is rolled back from its journal, so your configuration never ends up half new and half old.                               |
|  📸  | **Local snapshots**               | No repository, no network — generate one and roll back to any of them at any time.                                                                    |
|  🕒  | **Scheduled sync**                | Backup and restore run on independent schedules without interfering.                                                                                  |
|  🔒  | **Security**                      | Secrets, tokens, absolute paths and `!!js` expressions never enter the sync payload.                                                                  |
|  📝  | **Error log**                     | Failures go to a bounded, redacted local log, so an unattended scheduled failure still leaves a trail.                                                |

---

## 📸 Screenshots

|                                                           Home                                                           |                                                                  Remote                                                                   |                                                     Snapshots                                                      |
| :----------------------------------------------------------------------------------------------------------------------: | :---------------------------------------------------------------------------------------------------------------------------------------: | :----------------------------------------------------------------------------------------------------------------: |
| ![Home: recent backup and restore activity](https://github.com/catmasks/dsh-settings-sync/blob/main/src/assets/home.png) | ![Remote: back up now, restore now and repository history](https://github.com/catmasks/dsh-settings-sync/blob/main/src/assets/remote.png) | ![Snapshots: local snapshot list](https://github.com/catmasks/dsh-settings-sync/blob/main/src/assets/snapshot.png) |

---

## 🔄 How it works

**Two independent routes.** The workspace holds two sibling directories: `remote/` (the git work tree) and `local/` (snapshots). The remote route handles backup and restore; the local route only copies files and never touches the network.

### Backup

```text
read the enabled data categories → strip secrets / absolute paths / !!js → write into remote/
    → compute each file's sha256 → write manifest.json last → git commit and push
```

`manifest.json` records every file's size and sha256 and is written **last** — a half-pushed revision is never mistaken for a complete one.

### Restore

Every step confirms first and leaves a way back, **never writing your configuration directly**:

```text
fetch and verify the remote → show a read-only plan (files / plugins / conflicts) → confirm
    → record the current state (journal) → install missing plugins → write settings → done
                   │
                   └─ failed midway? → roll back from the journal
```

Under local-first, a scheduled restore decides **conflicts only** (keep the local side); remote changes the local machine never touched are still applied. Manual restores always confirm item by item.

### Local snapshots

```text
create: copy the current configuration into local/snapshots/ (no network, no repository)
roll back: pick one → confirm again → revert the whole configuration (reinstallable plugins installed after that snapshot are uninstalled)
```

### Authentication

The plugin uses fixed git arguments with `GIT_TERMINAL_PROMPT=0`; only the git credential helper authenticates. With no helper configured, it fails fast with a hint instead of showing a login popup.

> The plugin's own configuration (repository, workspace path, branch, schedules) is deliberately excluded from the payload — otherwise machine A's workspace path would be restored onto machine B.

---

## 🔒 Security

| Case                | Behavior                                                                                                                                                              |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Outbound collection | Sensitive keys (token / password / private key), absolute paths, `!!js` executable expressions and PEM private-key blocks are stripped or the whole file is rejected. |
| Inbound restore     | The repository is untrusted input: path traversal checks, a second secret scrub, and a hard cap on total payload size (4 MB by default).                              |
| Authentication      | No shell, no credential values read; only whether a git credential helper is configured is detected.                                                                  |
| Logging             | Failure messages are redacted before being written locally and never enter the sync payload.                                                                          |

Stripped keys are recorded in `settings/excluded.json`, so "a token was skipped" is visible instead of looking like everything was backed up.

---

## 🛠️ Installation

The plugin is a DSH Cordis bundle published on npm. It ships the built `client.js`, so it works right after install with no local build step.

### Install from npm (recommended)

In the **Plugins** page, choose **Add plugin**, enter the package name below and confirm the source:

```text
dsh-settings-sync
```

**Add plugin** accepts exactly what follows `dsh plugin add` in a README, so the same name works from the command line:

```sh
dsh plugin --profile <profile> add dsh-settings-sync
```

After installing, confirm the `dsh-settings-sync` bundle is enabled on the **Plugins** page (the `add` command appends it to the profile's bundle list automatically); a "Settings Sync" entry then appears under **Settings**.

### Pin a version (optional)

```sh
dsh plugin --profile <profile> add dsh-settings-sync@0.1.0
```

### Install from GitHub (alternative)

For development builds or an unreleased commit, install from the repository instead:

```text
github:catmasks/dsh-settings-sync
```

```sh
dsh plugin --profile <profile> add github:catmasks/dsh-settings-sync
```

A git install tracks the branch, so later pushes to the repository change the code you actually run. To pin a commit, append its SHA:

```sh
dsh plugin --profile <profile> add github:catmasks/dsh-settings-sync#<commit-sha>
```

### Install from a local directory (development)

While changing code, link a local checkout, then rebuild `client.js` and refresh the page:

```sh
dsh plugin --profile <profile> add /path/to/dsh-settings-sync
```

### Why a git install needs no build approval

The DSH docs flag one hurdle: a git install pulls **source, not build output**, so a package that needs building must provide a `prepare` script — and pnpm ≥10 refuses to run it until the user adds the package to the profile's `allowBuilds`.

This plugin has no `prepare` script: the Host code in `src/host/` is plain ESM and the client `client.js` is a build artifact committed to the repository. A `github:` install therefore receives a directly loadable package, triggers no build script and needs no approval.

### Requirements

| Requirement | Detail                                                                                           |
| ----------- | ------------------------------------------------------------------------------------------------ |
| DSH         | `>=0.2.2-rc.1 <0.4.0-0` (`0.2.2-alpha.2` / `rc.1` / `rc.5` / `0.3.0-rc.1` are marked compatible) |
| Node        | `>=22.12.0`, satisfied by DSH's bundled runtime                                                  |
| Git         | Not needed to install, but the sync features need it on your `PATH`                              |

### Uninstall

Remove the bundle on the **Plugins** page, or from the command line:

```sh
dsh plugin --profile <profile> remove dsh-settings-sync
```

Uninstalling removes only the plugin. The workspace directory (default `~/.dsh-settings-sync`, holding your snapshots and error log) stays on disk; delete it yourself if you no longer want it.

---

## 📥 Configuration

Prerequisites:

1. Git on `PATH` (or point Settings at an absolute path to the git executable);
2. a private git repository you own, with a credential helper configured for its host;
3. a workspace directory outside the DSH profile, `node_modules` and `$DSH_HOME` (default `~/.dsh-settings-sync`).

Fill in repository, branch and workspace in **Settings → Settings Sync**, then press **Back up now** or **Restore now**. You can also configure it through your profile patch:

```yaml
- id: settings-sync
  config:
    workspacePath: D:/dsh-sync-workspace
    repo: https://github.com/owner/repo.git
    branch: main
    autoBackupInterval: 0 # minutes; 0 = off, one of 2 / 60 / 180 / 360 / 720 / 1440
    autoRestoreInterval: 0 # minutes; independent of backup
    enabledStateConflictPolicy: local # local = keep local, prompt = ask in a dialog
```

> 💡 Repository URLs may be `https://host/path.git`, `ssh://git@host/path.git` or `git@host:path.git`. Credentials stay with your git; the plugin never touches them.

---

## 🚀 Quick start (3 minutes)

```text
Machine A (back up)
  1. Open DSH → Settings → Settings Sync → Settings tab
  2. Fill in the local workspace, sync repository and branch → "Save settings"
  3. Check that "Environment" reports git available and a credential helper configured
  4. Go to the "Remote" tab → "Back up now" → confirm → settings are written to the repository

Tell machine B the repository URL (restore)
  1. Fill in the same workspace and repository → save
  2. Go to the "Remote" tab → "Restore now"
  3. Review the read-only restore plan (files, plugins, conflicts)
  4. Resolve any conflict per item → confirm → missing plugins install and settings are written
  5. ✅ Settings / plugins / MCP / skills / presets / global instructions are back
```

---

## 🧩 Feature details

### 📦 Nine portable data categories

All enabled by default; turn any of them off and the next backup genuinely leaves it out.

| Category                  | What it contains                                                                                                                                    |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Settings**              | Other plugins' configuration in `settings.yaml` (namespace sections).                                                                               |
| **Plugin inventory**      | The installed plugin list and enabled state; a restore uses it to install what is missing.                                                          |
| **MCP servers**           | Server URLs, commands, arguments and env keys; credentials stripped.                                                                                |
| **Prompts**               | System Prompt / Plan Mode sections recorded as evidence (not written back into the patch wholesale, which would clobber other local configuration). |
| **Skills**                | Skill files under `~/.dsh/skills` (including companion scripts, not just `SKILL.md`).                                                               |
| **Agent presets**         | Presets and their resource files under `~/.dsh/.agent-presets`.                                                                                     |
| **Global instructions**   | `~/.dsh/AGENTS.md`.                                                                                                                                 |
| **UI preferences**        | UI-class settings namespaces (`localStorage` is not migrated; only a migration note is kept).                                                       |
| **Plugin-private config** | Whitelisted plugins' own configuration files (e.g. `dsh-pet/main-config.jsonc`).                                                                    |

### 🗺️ Plugin-private config whitelist

Plugin-private configuration is not part of the settings override rows, so it can only be read from `$DSH_HOME` by whitelist. In Settings, "Plugin-private config whitelist" takes one path per line, relative to `$DSH_HOME`; leave it empty to use the built-in default (`dsh-pet/main-config.jsonc`).

- On collection, sensitive keys are scrubbed before storage; tokens, absolute paths and the like are dropped silently.
- On restore it uses a **deep merge** instead of overwriting the whole file — keys the repository does not carry (especially local tokens and paths) stay as they are, so a round trip never loses a secret.

### 🕒 Scheduled sync and conflict policy

- **Scheduled backup / scheduled restore**: two independent schedules, each set to off, 2 minutes (debug), or 1 / 3 / 6 / 12 / 24 hours.
- **Scheduled backup stays inactive before the first sync**: on a fresh install (or after uninstall/reinstall), the machine has never established a sync relationship with the repository, and the direction of the first backup (local or repository wins) must be decided by a person once. Until then every scheduled round is skipped with a reason on the status line; run "Back up now" or "Restore" manually once and scheduled backup starts automatically. The settings tab shows a persistent hint while this state lasts.
- **Conflict policy** (scheduled restore only): `local` = local-first (the default — conflicting items keep the local side, everything else restores normally); `prompt` = ask in a dialog (skip this round when there are conflicts and leave them for the panel).
- Manual restores **always** confirm item by item and are unaffected by this policy.
- The two schedules never overlap: when one is busy the current round is skipped, so nothing writes the baseline or pushes a commit at the same time.

### ↩️ Local snapshots and rollback

- Snapshots live in `local/snapshots/` and need neither repository nor network; an empty list still renders a card explaining why.
- A manual backup does not create a snapshot; only **scheduled backups** and the manual "Create snapshot" action take a retention slot (10 by default).
- Rollback is the only path that reverts the whole configuration to a moment in time and does not go through the repository, hence the second confirmation; reinstallable plugin packages installed after that snapshot are uninstalled, and an item-by-item report is shown (which settings were written, which toggles flipped, which packages removed, what could not be done).

### 🕘 Remote history rollback

The Remote tab reads `git log` directly: with a repository configured and fetch working, you see revisions other machines pushed. Each row's "Restore this revision" only restores that revision locally — **the repository is untouched**; commits are never rewritten or deleted.

### 📝 Error log

Failures are also written to `<workspace>/local/logs/settings-sync.log` (on by default, capped at 5 MB per file, 3 files kept — the current one plus `.1` and `.2`, so at most 15 MB total). Each line records the action, local time (`YYYY-MM-DD HH:mm:ss`), message, DSH version and plugin version. "Open log" in Settings hands the folder to your file manager.

---

## 🧭 The panel

Four tabs at the top of the settings section, sharing one draft:

| Tab           | Content                                                                                                                                                            |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Home**      | A timeline of recent activity: backups, restores, rollbacks and snapshots, newest first.                                                                           |
| **Remote**    | Back up now / restore now, repository history and rollback, baseline choice, connection state.                                                                     |
| **Snapshots** | The local snapshot list and the rollback entry point.                                                                                                              |
| **Settings**  | Workspace, repository / branch, schedules, retention limits, the nine category toggles, the plugin-private whitelist, the error log and the git environment check. |

---

## ⚠️ Boundaries and caveats

- **The plugin's own configuration is not synced**: repository, workspace path, branch and schedules are machine-specific, so machine A's paths are never restored onto machine B.
- **`localStorage` is not migrated**: only settings namespaces move; browser-local storage must be set again on a new machine.
- **Prompts are not written back into the patch wholesale**: only evidence is kept, so other configuration in the target patch is not overwritten.
- **Install sources must be reproducible**: only exact versions and https sources are installed automatically; anything else is skipped with a stated reason.
- **The workspace must not overlap DSH's protected directories** (profile, `node_modules`, `$DSH_HOME`); changing it migrates the existing contents.
- **Total data size is a hard cap**: a backup exceeding "Sync data size limit" (4 MB by default) fails as a whole rather than stopping when full — half a backup is more dangerous than none.
