import test from 'node:test'
import assert from 'node:assert/strict'
import { createDshWriter } from '../src/host/dsh/dsh-writer.js'
import { validateData } from '../src/host/core/manifest.js'

function fakeEditor(overrides = {}) {
  const entry = { options: { id: 'settings-sync' } }
  const foreign = { options: { id: 'dsh-pet' } }
  return {
    entry,
    foreign,
    calls: [],
    rows: overrides.rows ?? [
      { entry, inherited: {}, override: { repo: 'a/b', branch: 'main', workspacePath: 'D:/dir', features: { restore: true } } },
      { entry: foreign, inherited: {}, override: { theme: 'dark', token: 'abc', skills: { dir: 'D:/skills' } } },
    ],
    configuration() {
      return this.rows
    },
    entries() {
      return this.rows.map((row) => row.entry)
    },
    async edit(target, change) {
      this.calls.push({ target, change })
      if (overrides.throwOnEdit) throw new Error('edit failed')
      // 宿主会把 change() 的返回值真的写进 patch：不落盘的话，写回器"事后再读一遍
      // 核对是否落地"就只能读到旧值，所有正常写入都会被误判成没生效。
      const row = this.rows.find((item) => item.entry === target)
      if (row !== undefined) row.override = change(row.override ?? {})
    },
  }
}

test('readPluginConfigs skips this plugin entirely and reports withheld keys', () => {
  const editor = fakeEditor()
  const { configs, excluded } = createDshWriter({ configEditor: editor }).readPluginConfigs()

  // The whole point of the change: this plugin's own row is never part of the
  // payload, so a restore can never move its repo or workspace between machines.
  assert.equal(Object.hasOwn(configs, 'settings-sync'), false)
  assert.deepEqual(Object.keys(configs), ['dsh-pet'])

  // A foreign token and a machine-specific path are withheld, and reported —
  // dropping them silently would make a half-backed-up plugin look complete.
  assert.deepEqual(configs['dsh-pet'], { theme: 'dark' })
  assert.deepEqual(excluded, [{ id: 'dsh-pet', keys: ['skills', 'token'] }])
})

test('readPluginConfigs omits plugins with nothing worth recording', () => {
  const editor = fakeEditor({ rows: [{ entry: { options: { id: 'dsh-ops' } }, inherited: {}, override: {} }] })
  const { configs, excluded } = createDshWriter({ configEditor: editor }).readPluginConfigs()
  assert.deepEqual(configs, {})
  assert.deepEqual(excluded, [])
})

test('readPluginConfigs skips whole rows that are never preferences', () => {
  // Onboarding progress is the clearest case: syncing it would tell a brand new
  // machine that the user already finished setup, so the wizard never appears.
  // The row is skipped without a report: the user never chose it, so there is
  // nothing to explain back to them.
  const editor = fakeEditor({
    rows: [
      {
        entry: { options: { id: 'ui-settings-account' } },
        inherited: {},
        override: { step: 'done', purpose: 'development' },
      },
    ],
  })
  const collected = createDshWriter({ configEditor: editor }).readPluginConfigs()
  assert.deepEqual(collected, { configs: {}, excluded: [] })
})

test('readPluginConfigs drops cache and identity keys but keeps real preferences', () => {
  // A model catalogue is refreshed from upstream on every start and an account id
  // names one login; neither describes how the user wants the plugin to behave.
  // The rest of that plugin's config is still worth syncing, so the block is
  // cleaned rather than dropped.
  const editor = fakeEditor({
    rows: [
      {
        entry: { options: { id: 'dsh-connect-trae' } },
        inherited: {},
        override: {
          theme: 'dark',
          lastCatalog: { models: ['a', 'b'] },
          accounts: { cn: '09b7c1095f2b17cf3ce05ec5' },
          pool: { memberAccountIds: ['x', 'y'] },
        },
      },
    ],
  })
  const { configs, excluded } = createDshWriter({ configEditor: editor }).readPluginConfigs()
  // Dropped silently. `accounts` and `pool` held nothing but non-synced keys, so
  // the containers disappear with their contents instead of leaving `{}` behind —
  // an empty object would restore over whatever the other machine really has.
  assert.deepEqual(configs['dsh-connect-trae'], { theme: 'dark' })
  assert.deepEqual(excluded, [])
})

test('readPluginConfigs withholds executable config by name, not by its spelling', () => {
  // The settings panel stores `!!js "..."` in the patch file, but the config
  // editor hands back the bare script as `__jsExpr`. Checking only the value
  // would therefore ship a program to every other machine — the key name is the
  // reliable signal. This is a withhold, not an omit: a payload carrying one is
  // refused on the way in.
  const editor = fakeEditor({
    rows: [
      {
        entry: { options: { id: 'better-sidebar' } },
        inherited: {},
        override: { agentOpenTools: true, shell: { __jsExpr: "process.platform === 'win32'" } },
      },
    ],
  })
  const { configs, excluded } = createDshWriter({ configEditor: editor }).readPluginConfigs()
  assert.deepEqual(configs['better-sidebar'], { agentOpenTools: true })
  assert.deepEqual(excluded, [{ id: 'better-sidebar', keys: ['shell'] }])
})

test('readPluginConfigs prunes a whole container whose child is a machine path', () => {
  // A plugin's `shell` has a required machine-specific `path`. Stripping just the
  // path used to ship { name, args } to every other DSH, where it fails schema
  // validation and rolls back the whole restore. The container must be pruned
  // whole: the target keeps its own shell instead of receiving a crippled one.
  const editor = fakeEditor({
    rows: [
      {
        entry: { options: { id: 'better-sidebar' } },
        inherited: {},
        override: {
          agentOpenTools: true,
          shell: { path: 'D:/git/bin/bash.exe', name: 'Git Bash', args: ['-i'] },
        },
      },
    ],
  })
  const { configs, excluded } = createDshWriter({ configEditor: editor }).readPluginConfigs()
  assert.deepEqual(configs['better-sidebar'], { agentOpenTools: true })
  assert.deepEqual(excluded, [{ id: 'better-sidebar', keys: ['shell'] }])
})

test('writePluginConfig drops stale cache keys instead of failing the restore', async () => {
  // A repository written by an older version still carries `lastCatalog`. That is
  // not a reason to abort a restore that is otherwise fine, so non-synced keys
  // are dropped quietly — unlike withheld ones, which are refused.
  const editor = fakeEditor()
  const writer = createDshWriter({ configEditor: editor })
  const result = await writer.writePluginConfig('dsh-pet', { theme: 'light', lastCatalog: { models: [] } })
  assert.equal(result.written, 1)
  assert.deepEqual(editor.calls[0].change({}), { theme: 'light' })
})

test('writePluginConfig merges into current config, preserving local-only fields', async () => {
  const editor = fakeEditor()
  const writer = createDshWriter({ configEditor: editor })
  const result = await writer.writePluginConfig('dsh-pet', { theme: 'light' })
  assert.equal(editor.calls.length, 1)
  assert.equal(editor.calls[0].target, editor.foreign)
  assert.deepEqual(editor.calls[0].change({ workspacePath: 'D:/local', enabled: true }), {
    workspacePath: 'D:/local', enabled: true, theme: 'light',
  })
  assert.equal(result.written, 1)
})

test('writePluginConfig deep-merges so a crippled payload cannot wipe a local path', async () => {
  // A repository written by the old version still carries a crippled `shell`.
  // The merge must be deep: the target's own `shell.path` survives, so the
  // configEditor schema check passes and a stale backup can still be restored.
  const editor = fakeEditor()
  const writer = createDshWriter({ configEditor: editor })
  await writer.writePluginConfig('dsh-pet', { shell: { name: 'Git Bash', args: ['-i'] } })
  const merged = editor.calls[0].change({ shell: { path: 'C:/local/bash.exe', name: 'PowerShell' } })
  assert.deepEqual(merged, {
    shell: { path: 'C:/local/bash.exe', name: 'Git Bash', args: ['-i'] },
  })
})

test('writePluginConfig refuses to write this plugin or an empty id', async () => {
  const writer = createDshWriter({ configEditor: fakeEditor() })
  await assert.rejects(() => writer.writePluginConfig('settings-sync', { repo: 'x/y' }), (e) => e.code === 'INVALID_PLUGIN_ID')
  await assert.rejects(() => writer.writePluginConfig('', { a: 1 }), (e) => e.code === 'INVALID_PLUGIN_ID')
})

test('writePluginConfig propagates edit errors with context, never swallows', async () => {
  // 负载必须真的改变某个值：写入与现状相同的配置会在调用 edit() 之前就被判定为
  // 无事可做，那样这条用例测到的就只是"跳过"，而不是错误传播。
  const writer = createDshWriter({ configEditor: fakeEditor({ throwOnEdit: true }) })
  await assert.rejects(() => writer.writePluginConfig('dsh-pet', { theme: 'light' }), /edit failed/)
})

test('writePluginConfig fails loud when the target plugin is not installed', async () => {
  const editor = fakeEditor()
  editor.rows = []
  const writer = createDshWriter({ configEditor: editor })
  await assert.rejects(() => writer.writePluginConfig('ghost', { a: 1 }), (e) => e.code === 'ENTRY_NOT_FOUND')
})

test('writePluginConfig retries once when the host reloads the entry mid-edit', async () => {
  // Restoring installs plugins, which reloads the Loader while configEditor.edit
  // reconciles patches. The host then throws "Configuration entry is no longer
  // available" with no error code. It is a stale pointer, not a broken config:
  // re-fetch the entry and replay the pure merge on the fresh object.
  const first = { options: { id: 'dsh-pet' } }
  const replacement = { options: { id: 'dsh-pet' } }
  const editor = fakeEditor()
  editor.rows = [
    { entry: first, inherited: {}, override: { theme: 'dark' } },
    { entry: replacement, inherited: {}, override: { theme: 'dark' } },
  ]
  let calls = 0
  editor.edit = async (target, change) => {
    calls += 1
    if (calls === 1) {
      assert.equal(target, first)
      // The host's reconcile reloads the Loader: the old entry is gone and a
      // replacement object now represents the same plugin.
      editor.rows = [editor.rows[1]]
      throw new Error('Configuration entry is no longer available')
    }
    assert.equal(target, replacement)
    // 重试成功的那一次同样要落盘，否则事后的落地核对会读到旧值。
    replacement.overrideApplied = change(replacement.override ?? {})
    editor.rows = [{ ...editor.rows[0], override: replacement.overrideApplied }]
  }
  const writer = createDshWriter({ configEditor: editor })
  const result = await writer.writePluginConfig('dsh-pet', { theme: 'light' })
  assert.equal(calls, 2)
  assert.equal(result.written, 1)
})

test('writePluginConfig gives up after one retry if the entry keeps going stale', async () => {
  // A persistent stale entry means the plugin genuinely is not loadable right
  // now (e.g. installed but waiting for restart). Convert to ENTRY_NOT_FOUND so
  // the orchestrator skips it and queues the payload instead of rolling back
  // the whole restore.
  const editor = fakeEditor()
  let calls = 0
  editor.edit = async () => {
    calls += 1
    throw new Error('Configuration entry changed during reload')
  }
  const writer = createDshWriter({ configEditor: editor })
  await assert.rejects(() => writer.writePluginConfig('dsh-pet', { theme: 'light' }), (e) => e.code === 'ENTRY_NOT_FOUND')
  assert.equal(calls, 2)
})

test('writePluginConfig counts only the keys it actually changes', async () => {
  // 这一条是"回滚报成功但机器上没变"的直接防线。以前 written 报的是负载键数，
  // 于是一份与现状完全相同的快照回滚会返回 written: 3、面板说"已回滚"，而
  // patch 里一个字都没动。现在只有真正改变的键才算数，且整份相同的负载根本不会
  // 走到 edit()——那一次 reload 省下来就是几百项启用清单不再卡死的原因。
  const editor = fakeEditor()
  const writer = createDshWriter({ configEditor: editor })
  const result = await writer.writePluginConfig('dsh-pet', { theme: 'dark' })
  assert.equal(result.written, 0)
  assert.equal(result.unchanged, true)
  assert.equal(editor.calls.length, 0)
})

test('writePluginConfig reports only the changed subset of a mixed payload', async () => {
  const editor = fakeEditor()
  const writer = createDshWriter({ configEditor: editor })
  // theme 已经是 dark（现状），light2 是新增键；只有后者该被计入。
  const result = await writer.writePluginConfig('dsh-pet', { theme: 'dark', light2: 'on' })
  assert.equal(result.written, 1)
  assert.equal(result.unchanged, false)
  assert.equal(editor.calls.length, 1)
})

test('writePluginConfig fails when the host silently refuses the value', async () => {
  // 家目录 patch 或命令行覆盖会让 edit() "成功"但值被压回去。这条覆盖的是面板
  // 最不能说谎的场合：报成功却没有任何变化。落地核对必须把它变成硬错误。
  const editor = fakeEditor()
  editor.edit = async (target, change) => {
    editor.calls.push({ target, change })
    // 吃下调用，不改 rows —— 宿主静默回绝时就是这个形状。
  }
  const writer = createDshWriter({ configEditor: editor })
  await assert.rejects(
    () => writer.writePluginConfig('dsh-pet', { theme: 'light' }),
    (e) => e.code === 'APPLY_NOT_LANDED',
  )
})

test('writePluginConfig refuses keys that a backup would never record', async () => {
  // The filter runs on the way in as well as out. A payload carrying a secret or an
  // absolute path did not come from this writer, so it is refused instead of being
  // written into a plugin that would then start with another machine's directory.
  const editor = fakeEditor()
  const writer = createDshWriter({ configEditor: editor })
  await assert.rejects(() => writer.writePluginConfig('dsh-pet', { theme: 'x', token: 'abc' }), (e) => e.code === 'UNSYNCABLE_KEYS')
  await assert.rejects(() => writer.writePluginConfig('dsh-pet', { dir: 'D:/elsewhere' }), (e) => e.code === 'UNSYNCABLE_KEYS')
  assert.equal(editor.calls.length, 0)
})

test('enabled-state listing and writes go through pluginManager only', async () => {
  const calls = []
  // PluginInventoryEntry carries entryId, never id. The fake must mirror that,
  // otherwise a p.id mapping passes here and produces undefined in production.
  const pluginManager = {
    async listBundles() { return [{ name: 'b1', enabled: true }, { name: 'b2', enabled: false }] },
    async listPlugins() { return [{ entryId: 'p1', moduleName: '@scope/one', enabled: true }] },
    async setBundleEnabled(name, enabled) { calls.push(['bundle', name, enabled]); return 'ok' },
    async setPluginEnabled(entryId, enabled) { calls.push(['plugin', entryId, enabled]); return 'ok' },
  }
  const writer = createDshWriter({ configEditor: fakeEditor(), pluginManager })
  const state = await writer.listEnabledState()
  assert.deepEqual(state.bundles, [{ name: 'b1', enabled: true }, { name: 'b2', enabled: false }])
  assert.deepEqual(state.plugins, [{ id: 'p1', enabled: true }])
  await writer.enableBundle('b2', true)
  await writer.enablePlugin('p1', false)
  assert.deepEqual(calls, [['bundle', 'b2', true], ['plugin', 'p1', false]])
})

test('enabled-state rows are always JSON-valid, so validateData accepts them', async () => {
  // Regression: `plugins.map(p => ({ id: p.id }))` produced id: undefined, and
  // JSON.stringify drops undefined keys. The row then failed validation with
  // "[data] UNSUPPORTED_VALUE: unsupported value type at enabled-state.plugins[0].id".
  const pluginManager = {
    async listBundles() { return [{ name: 'b1', enabled: true }] },
    async listPlugins() {
      return [
        { entryId: 'include:alpha', moduleName: '@scope/alpha', enabled: true },
        { entryId: 'include:beta', moduleName: '@scope/beta', enabled: false },
      ]
    },
    async setBundleEnabled() { return 'ok' },
    async setPluginEnabled() { return 'ok' },
  }
  const writer = createDshWriter({ configEditor: fakeEditor(), pluginManager })
  const state = await writer.listEnabledState()

  for (const row of state.plugins) {
    assert.equal(typeof row.id, 'string')
    assert.notEqual(row.id, '')
    assert.equal(typeof row.enabled, 'boolean')
  }
  // The exact pipeline a backup runs: serialise, reparse, validate.
  const serialised = JSON.stringify(state)
  const reparsed = JSON.parse(serialised)
  assert.deepEqual(reparsed.plugins, [
    { id: 'include:alpha', enabled: true },
    { id: 'include:beta', enabled: false },
  ])
  assert.doesNotThrow(() => validateData(reparsed, 'enabled-state'))
})


test('listInventory reports only what a replay needs, never internal fields', async () => {
  const writer = createDshWriter({
    configEditor: fakeEditor(),
    pluginManager: {
      async listBundles() {
        return [
          { name: 'dsh-pet', enabled: true, version: '0.4.9', source: 'dsh-pet@0.4.9', removable: true, official: false },
          { name: '@deepseek-ai/dsh-base', enabled: true, version: '1.0.0' },
        ]
      },
      async listPlugins() { return [] },
      async setBundleEnabled() { return { changed: true, application: 'applied', stage: 'enable', target: 'x' } },
      async setPluginEnabled() { return { changed: true, application: 'applied', stage: 'enable', target: 'x' } },
    },
  })
  const rows = await writer.listInventory()
  assert.deepEqual(rows, [
    { name: 'dsh-pet', version: '0.4.9', source: 'dsh-pet@0.4.9', enabled: true },
    { name: '@deepseek-ai/dsh-base', version: '1.0.0', source: undefined, enabled: true },
  ])
})

test('installBundle always passes saveExact and NEVER approves build scripts', async () => {
  // This is the security boundary: pnpm's build policy must stay in force on
  // restore, so a package from a shared repository can never get its install
  // scripts approved by this plugin.
  const seen = []
  const writer = createDshWriter({
    configEditor: fakeEditor(),
    pluginManager: {
      async listBundles() { return [] },
      async listPlugins() { return [] },
      async setBundleEnabled() { return { changed: true, application: 'applied', stage: 'enable', target: 'x' } },
      async setPluginEnabled() { return { changed: true, application: 'applied', stage: 'enable', target: 'x' } },
      async installBundle(spec, options) {
        seen.push([spec, options])
        return { changed: true, application: 'applied', stage: 'install', target: spec, pendingBuilds: ['esbuild'] }
      },
    },
  })
  const result = await writer.installBundle('dsh-pet@0.4.9', { enabled: true })
  assert.deepEqual(seen, [['dsh-pet@0.4.9', { enabled: true, saveExact: true }]])
  assert.equal(Object.hasOwn(seen[0][1], 'approvedBuilds'), false)
  assert.deepEqual(result.pendingBuilds, ['esbuild'])
})

test('installBundle fails loudly when the Host offers no install capability', async () => {
  const writer = createDshWriter({
    configEditor: fakeEditor(),
    pluginManager: {
      async listBundles() { return [] },
      async listPlugins() { return [] },
      async setBundleEnabled() { return { changed: true, application: 'applied', stage: 'enable', target: 'x' } },
      async setPluginEnabled() { return { changed: true, application: 'applied', stage: 'enable', target: 'x' } },
    },
  })
  await assert.rejects(() => writer.installBundle('dsh-pet@0.4.9'), (e) => e.code === 'PLUGIN_MANAGER_UNAVAILABLE')
})

test('clearPluginConfig takes the override back to the plugin defaults', async () => {
  const editor = fakeEditor()
  const writer = createDshWriter({ configEditor: editor })
  const before = editor.rows.find((row) => row.entry === editor.foreign)
  assert.deepEqual(before.override, { theme: 'dark', token: 'abc', skills: { dir: 'D:/skills' } })

  const result = await writer.clearPluginConfig('dsh-pet')

  // 丢掉的是用户覆盖的每一个键，不是"负载里带的那些"——清空的语义就是整份撤掉。
  assert.equal(result.cleared, 3)
  assert.deepEqual(editor.rows.find((row) => row.entry === editor.foreign).override, {})
  // inherited 不动：插件自己的默认值仍在，用户回到的是"没配置过"而不是"没装"。
  assert.equal(editor.calls.length, 1)
})

test('clearPluginConfig treats a row with no override as nothing to clear', async () => {
  const editor = fakeEditor({ rows: [{ entry: { options: { id: 'dsh-pet' } }, inherited: { theme: 'x' }, override: {} }] })
  const writer = createDshWriter({ configEditor: editor })
  const result = await writer.clearPluginConfig('dsh-pet')
  // 本来就没覆盖：这次什么都没做，不能记成"清掉了 N 项"，也不该触发一次 reload。
  assert.deepEqual(result, { cleared: 0, unchanged: true, previous: {} })
  assert.equal(editor.calls.length, 0)
})

test('clearPluginConfig reports a plugin this machine does not have instead of failing', async () => {
  const writer = createDshWriter({ configEditor: fakeEditor() })
  // 换机器回滚的常态：快照里记着的插件本机根本没装。那不是失败。
  const result = await writer.clearPluginConfig('dsh-not-installed')
  assert.deepEqual(result, { cleared: 0, missing: true, previous: {} })
})

test('clearPluginConfig refuses this plugin and an empty id', async () => {
  const writer = createDshWriter({ configEditor: fakeEditor() })
  await assert.rejects(() => writer.clearPluginConfig('settings-sync'), (e) => e.code === 'INVALID_PLUGIN_ID')
  await assert.rejects(() => writer.clearPluginConfig(''), (e) => e.code === 'INVALID_PLUGIN_ID')
})
