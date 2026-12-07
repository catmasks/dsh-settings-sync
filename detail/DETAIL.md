# Settings Sync

Back up and restore DSH plugin settings, enabled state and installed packages through your own private git repository. A restore on another machine installs the plugins you are missing automatically — you get working plugins and settings back, not just a list of package names. Credentials stay with your local git helper.

## How it works

```text
[ Machine A: plugins + settings ]
          |
          | 1. backup: collect -> strip secrets -> record sha256 -> git commit & push
          v
[ Your private git repository ]
          |
          | 2. restore: verify -> preview -> journal -> install plugins -> apply settings
          v
[ Machine B: plugins + settings installed automatically ]

Side path: local snapshots live in a separate local/ directory — no network,
no repository needed; create and roll back at any time.
```

Backup strips secrets, absolute paths and executable expressions; each file's sha256 is recorded in a manifest that is written last, so a half-pushed version is never read as complete. Restore first shows a read-only plan (files to write, plugins to install, conflicts), applies only after confirmation, and rolls back from a journal on failure.

## Core capabilities

- Nine portable data categories, each toggleable: plugin settings, enabled state, MCP definitions, prompts, skills, agent presets, global instructions, UI preferences, plugin-private config.
- Preview before restore, resolve conflicts per item; scheduled backup and restore are independent.
- Secrets, tokens, absolute paths and `!!js` expressions never enter the payload; inbound restores get path-containment and size checks.

Documentation: **<https://github.com/catmasks/dsh-settings-sync>**

License: MIT.
