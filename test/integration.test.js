// Integration tests: full backup/restore flows with in-memory fakes.
// Verifies the load-bearing safety properties end-to-end without services.

import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { buildManifest, normalizeJson, sha256 } from '../src/host/core/manifest.js'
import { SyncError } from '../src/host/core/errors.js'
import { createOrchestrator } from '../src/host/sync/orchestrator.js'

const MACHINE = 'aaaaaaaa-1111-2222-3333-444444444444'

function memState() {
  const files = new Map()
  let global = { machineId: MACHINE, revision: 0, remoteHeadSha: null, fileHashes: {}, workspacePath: 'D:/ws', repo: 'o/r', lastSyncAt: null }
  const rollback = new Map()
  const journal = new Map()
  const pendingSettings = new Map()
  const snapshots = new Map()
  const syncHistory = new Map()
  const table = (map) => ({
    get: (k) => map.get(k),
    put: async (k, v) => { map.set(k, v) },
    update: async (k, fn) => { map.set(k, fn(map.get(k))) },
    delete: async (k) => map.delete(k),
    deleteMany: async (keys) => keys.filter((k) => map.delete(k)).length,
    entries: () => map.entries(),
    keys: () => map.keys(),
  })
  return {
    files,
    get: () => global,
    set: async (patch) => { global = { ...global, ...patch } },
    ensureMachineId: async () => MACHINE,
    ensureWorkspace: async () => {},
    // Mirrors local-state's contract: "not on disk yet" surfaces as a SyncError
    // with code NOT_FOUND. The real readFile translates node's ENOENT into this,
    // so the fake must speak the same language — an earlier fake invented
    // NOT_FOUND while production leaked ENOENT, which made every first-ever
    // restore fail on a clean machine with a bare "join-cloud failed".
    readFile: async (p) => {
      if (!files.has(p)) throw new SyncError('state', 'NOT_FOUND', `no local file at ${p}`)
      return files.get(p)
    },
    writeFile: async (p, t) => { files.set(p, t) },
    // Deleting matters for the settings sweep: a plugin row that stops being
    // synced must leave the repository, otherwise a later restore still applies
    // settings for something the user deliberately stopped backing up.
    removeFile: async (p) => files.delete(p),
    writeRollback: async (k, v) => { rollback.set(k, { createdAt: '', kind: v.kind, payload: v.data }) },
    readRollback: async (k) => rollback.get(k),
    deleteRollback: async (k) => rollback.delete(k),
    writeJournal: async (k, steps) => { journal.set(k, { steps, cursor: 0, status: 'started' }) },
    updateJournal: async (k, patch) => { journal.set(k, { ...journal.get(k), ...patch }) },
    readJournal: async (k) => journal.get(k),
    listJournals: async () => [...journal.entries()],
    deleteJournal: async (k) => journal.delete(k),
    // Deferred write-back, mirroring local-state's API so the orchestrator can
    // queue a payload it could not apply and replay it on the next start.
    putPendingSetting: async (id, record) => { pendingSettings.set(id, record) },
    listPendingSettings: async () => [...pendingSettings.entries()],
    deletePendingSetting: async (id) => pendingSettings.delete(id),
    // Local snapshot history. Mirrors local-state: the files really do land in
    // the local subdirectory under `local/snapshots/<id>/`, so reading the
    // manifest back has to go through the same readSnapshotFile contract.
    writeSnapshot: async (id, snapshotFiles) => {
      for (const [p, t] of Object.entries(snapshotFiles)) files.set(`local/snapshots/${id}/${p}`, t)
      snapshots.set(id, new Map(Object.entries(snapshotFiles)))
      return { id, files: Object.keys(snapshotFiles).length }
    },
    listSnapshots: async () => [...snapshots.keys()].sort().reverse(),
    readSnapshot: async (id) => {
      const bucket = snapshots.get(id)
      if (bucket === undefined) throw new SyncError('snapshot', 'NOT_FOUND', `no snapshot at ${id}`)
      return Object.fromEntries(bucket)
    },
    readSnapshotFile: async (id, path) => {
      const bucket = snapshots.get(id)
      if (bucket === undefined || !bucket.has(path)) throw new SyncError('snapshot', 'NOT_FOUND', `no snapshot at ${id}/${path}`)
      return bucket.get(path)
    },
    pruneSnapshots: async (keep) => {
      const ids = [...snapshots.keys()].sort().reverse()
      const stale = ids.slice(Math.max(0, keep))
      for (const id of stale) {
        snapshots.delete(id)
        for (const key of [...files.keys()]) {
          if (key.startsWith(`local/snapshots/${id}/`)) files.delete(key)
        }
      }
      return stale
    },
    // Sync history: newest-first listing, capped at a caller-supplied limit.
    // Keys are `${at}-${randomUUID()}` so lexical order follows time, with the
    // UUID only breaking ties (mirrors src/host/sync/local-state.js).
    appendHistory: async (kind, revision, at, limit = 20, ok = true, error) => {
      const key = `${at}-${randomUUID()}`
      syncHistory.set(key, { at, kind, revision, ok: ok !== false, ...(typeof error === 'string' && error !== '' ? { error } : {}) })
      const keep = Number.isInteger(limit) && limit > 0 ? limit : 20
      const oldest = [...syncHistory.keys()].sort().slice(0, -keep)
      for (const k of oldest) syncHistory.delete(k)
    },
    listHistory: async (limit = 20) =>
      [...syncHistory.entries()]
        .sort(([a], [b]) => b.localeCompare(a))
        .slice(0, limit)
        .map(([key, v]) => ({ id: key, at: v.at, kind: v.kind, revision: v.revision, ok: v.ok !== false, error: typeof v.error === 'string' ? v.error : null })),
    _snapshots: snapshots,
    _pendingSettings: pendingSettings,
    _syncHistory: syncHistory,
    _tables: { rollback: table(rollback), journal: table(journal), pending_settings: table(pendingSettings), sync_history: table(syncHistory) },
  }
}

function remoteRepo(initialFiles = {}) {
  const files = new Map(Object.entries(initialFiles))
  let head = 'head-0'
  let counter = 0
  const repo = {
    files,
    head: () => head,
    // backup/restore now prepare the repo themselves (first sync may be a backup).
    init: async () => {},
    fetch: async () => {},
    localHead: async () => head,
    read: async (p) => {
      if (!files.has(p)) { const e = new Error('not found'); e.code = 'GIT_FAILED'; throw e }
      return files.get(p)
    },
    commitAndPush: async (paths, message) => {
      head = `head-${++counter}`
      // 真实 transport 把 message 写进提交；远端页的历史就是从这条信息里读版本与类型的。
      repo.commitLog.unshift({
        sha: head,
        at: '2026-01-01T00:00:00.000Z',
        subject: typeof message === 'string' ? message : 'settings-sync: update sync data',
      })
      return true
    },
    // 提交记录。真实 transport 走 git log；这里按 commitAndPush 的顺序记账。
    commitLog: [],
    log: async ({ limit = 50 } = {}) => repo.commitLog.slice(0, limit),
    // 按提交读文件。假实现里所有提交共享同一份内容：用例只需要"能指定版本读"。
    readAt: async (sha, p) => {
      if (!repo.commitLog.some((commit) => commit.sha === sha)) {
        const e = new Error('not found'); e.code = 'GIT_FAILED'; throw e
      }
      if (!files.has(p)) { const e = new Error('not found'); e.code = 'GIT_FAILED'; throw e }
      return files.get(p)
    },
    staged: [],
    // 索引里的真实路径。真实 transport 走 git ls-files -z；这里就是远端当前的全部文件。
    // 差集必须靠它算，manifest 看不见历史遗留的孤儿文件。
    trackedPaths: async () => Array.from(files.keys()),
    stageRemovals: async (paths) => {
      // 全量覆盖时被摘出索引的路径。真实 transport 走 git rm --cached，
      // 假实现只记账，用例据此断言"旧技能确实被要求删掉"。
      for (const p of paths) files.delete(p)
      repo.staged.push(...paths)
      return paths
    },
    publish(filesToPublish) {
      for (const [p, t] of Object.entries(filesToPublish)) files.set(p, t)
    },
  }
  return repo
}

function writerWith(settings = {}, excludedRows = []) {
  // Mirrors the real writer: this plugin's own config is never part of the
  // payload, so the fake stores FOREIGN plugin config keyed by row id. `settings`
  // here plays the role of "every other plugin's config". `excludedRows` plays
  // the role of keys the real writer withheld for safety ({ id, keys }).
  let current = { ...settings }
  const calls = []
  return {
    calls,
    current: () => current,
    readPluginConfigs: () => {
      const configs = {}
      for (const [id, value] of Object.entries(current)) {
        if (id === 'settings-sync' || id.endsWith('/dsh-settings-sync')) continue
        if (value === null || typeof value !== 'object' || Object.keys(value).length === 0) continue
        configs[id] = value
      }
      return { configs, excluded: [...excludedRows] }
    },
    writePluginConfig: async (id, s) => {
      calls.push(['settings', id, s])
      current = { ...current, [id]: { ...(current[id] ?? {}), ...s } }
      return { written: Object.keys(s).length, previous: current[id] }
    },
    // Mirrors the real port: clearing收回 override，让插件的 inherited 值重新生效。
    // 本机没有这个 entry 时返回 missing，而不是当成失败。
    clearPluginConfig: async (id) => {
      calls.push(['clear', id])
      if (current[id] === undefined) return { cleared: 0, missing: true, previous: {} }
      const previous = current[id]
      const keys = Object.keys(previous)
      delete current[id]
      if (keys.length === 0) return { cleared: 0, unchanged: true, previous }
      return { cleared: keys.length, previous }
    },
    listEnabledState: async () => ({ bundles: [{ name: 'b1', enabled: true }], plugins: [{ id: 'p1', enabled: true }] }),    enableBundle: async (n, e) => calls.push(['bundle', n, e]),
    enablePlugin: async (i, e) => calls.push(['plugin', i, e]),
    setFeatureFlag: async () => {},
  }
}

const FLAGS = {
  settings: true, plugins: true, mcp: true, prompts: true,
  skills: true, agentPresets: true, agentInstructions: true, ui: true,
  pluginData: true,
}
const flags = () => FLAGS

function kindForTest(p) {
  if (p === 'mcp/connections.json') return 'mcp'
  if (p === 'prompts/prompts.json') return 'prompts'
  if (p === 'ui/namespaces.json') return 'ui'
  if (p === 'agent-instructions/AGENTS.md') return 'agentInstructions'
  if (p.startsWith('plugin-data/')) return 'pluginData'
  if (p.startsWith('skills/')) return 'skills'
  if (p.startsWith('agent-presets/')) return 'agentPresets'
  if (p === 'inventory.json' || p.startsWith('plugins/')) return 'plugins'
  return 'settings'
}
function manifestFor(files, revision) {
  return normalizeJson(buildManifest(revision, Object.entries(files).map(([p, t]) => ({
    kind: kindForTest(p),
    path: p, sha256: sha256(t), size: Buffer.byteLength(t, 'utf8'),
  })), '2026-01-01T00:00:00.000Z'))
}

test('backup pushes each foreign plugin config as its own file', async () => {
  const state = memState()
  const remote = remoteRepo()
  const writer = writerWith({ 'dsh-pet': { theme: 'dark' }, 'dsh-ops': { verbose: false } })
  const orc = createOrchestrator({ transport: remote, state, writer, flags })
  const result = await orc.backup()
  assert.equal(result.status, 'backed-up')
  assert.equal(result.revision, 1)
  assert.equal(state.get().revision, 1)
  // In real git the workspace files ARE the commit; here they live in state.files.
  assert.equal(state.files.has('manifest.json'), true)
  assert.deepEqual(JSON.parse(state.files.get('settings/plugins/dsh-pet.json')), {
    id: 'dsh-pet', config: { theme: 'dark' },
  })
  assert.deepEqual(JSON.parse(state.files.get('settings/plugins/dsh-ops.json')), {
    id: 'dsh-ops', config: { verbose: false },
  })
})

test('a backup reports withheld settings as syncGaps for the panel', async () => {
  // Keys the writer withholds for safety (tokens, absolute paths) must be
  // visible in the backup result, otherwise "backup succeeded" reads as
  // "everything synced". The panel surfaces these as the sync-gap report.
  const state = memState()
  const remote = remoteRepo()
  const excluded = [
    { id: 'dsh-ops', keys: ['pat', 'secretToken'] },
    { id: 'dsh-mcp-bridge', keys: ['cwd'] },
  ]
  const writer = writerWith({ 'dsh-pet': { theme: 'dark' } }, excluded)
  const orc = createOrchestrator({ transport: remote, state, writer, flags })
  const result = await orc.backup()
  assert.equal(result.status, 'backed-up')
  assert.deepEqual(result.syncGaps, excluded)
  // The raw report is still written to the repository for audit.
  assert.deepEqual(
    JSON.parse(state.files.get('settings/excluded.json')),
    excluded,
  )
})

test('a backup with no withheld keys carries no syncGaps field', async () => {
  const state = memState()
  const remote = remoteRepo()
  const writer = writerWith({ 'dsh-pet': { theme: 'dark' } })
  const orc = createOrchestrator({ transport: remote, state, writer, flags })
  const result = await orc.backup()
  assert.equal(result.syncGaps, undefined)
  assert.equal(state.files.has('settings/excluded.json'), false)
})

test('a backup never records this plugin own config, so a restore cannot move it', async () => {
  // The repository is shared; this plugin's own row holds the repo URL, the
  // workspace path and the branch. Putting any of them in a backup would make
  // machine B adopt machine A's workspace on the next restore.
  const state = memState()
  const remote = remoteRepo()
  const writer = writerWith({
    'settings-sync': { repo: 'https://example.com/mine.git', workspacePath: 'D:/only-here' },
    'dsh-pet': { theme: 'dark' },
  })
  const orc = createOrchestrator({ transport: remote, state, writer, flags })
  await orc.backup()

  // Snapshot history also lives in the workspace and its directory happens to be
  // named after this plugin, so only look at what would be committed.
  const recorded = [...state.files.keys()].filter((p) => !p.startsWith('local/snapshots/'))
  assert.equal(recorded.some((p) => p.includes('settings-sync')), false)
  assert.equal(recorded.join('\n').includes('only-here'), false)
  assert.equal(recorded.join('\n').includes('example.com/mine.git'), false)
})

test('a plugin that stops being synced has its file removed from the repository', async () => {
  // Without the sweep the old file survives forever: the manifest would stop
  // listing it, but git keeps the blob and the next restore would still apply
  // settings for a plugin the user deliberately stopped backing up.
  const state = memState()
  const remote = remoteRepo()
  const first = createOrchestrator({
    transport: remote, state, flags,
    writer: writerWith({ 'dsh-pet': { theme: 'dark' }, 'dsh-ops': { verbose: false } }),
  })
  await first.backup()
  assert.equal(state.files.has('settings/plugins/dsh-ops.json'), true)

  // `dsh-ops` is uninstalled, so the next backup no longer produces its file.
  const second = createOrchestrator({
    transport: remote, state, flags,
    writer: writerWith({ 'dsh-pet': { theme: 'dark' } }),
  })
  const result = await second.backup()
  assert.equal(result.status, 'backed-up')
  assert.equal(result.removed, 1)
  assert.equal(state.files.has('settings/plugins/dsh-ops.json'), false)
})

test('backup never hands a stale hash-only path to git add', async () => {
  // 旧版把 session-log-deepseek 当普通插件配置备份过，现在它属于永不搬运名单。
  // baselineHashes 里还留着它，但工作区根本没有这个文件：removeFile() 返回 false。
  // 若把它传给 git add，git 会因 pathspec 不匹配以 128 退出，整个备份失败。
  const state = memState()
  const ghost = 'settings/plugins/session-log-deepseek.json'
  await state.set({ fileHashes: { [ghost]: 'stale-hash' }, remoteHeadSha: 'head-0' })
  const base = remoteRepo()
  let pushed = null
  const remote = {
    ...base,
    init: async () => {},
    verifyReachable: async () => {},
    // 模拟真实 git：任何不在工作区的 pathspec 都让 git add 以 128 失败。
    commitAndPush: async (paths) => {
      for (const p of paths) {
        if (!state.files.has(p)) {
          const e = new Error(`pathspec '${p}' did not match any files`)
          e.code = 'GIT_FAILED'
          throw e
        }
      }
      pushed = paths
      return base.commitAndPush()
    },
  }
  const writer = writerWith({ 'dsh-pet': { theme: 'dark' } })
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })
  const result = await orc.backup()
  assert.equal(result.status, 'backed-up')
  assert.ok(pushed.includes('manifest.json'))
  assert.ok(pushed.includes('settings/plugins/dsh-pet.json'))
  assert.equal(pushed.includes(ghost), false, '幽灵路径不能传给 git add')
})

test('restore applies a foreign plugin config from the remote', async () => {
  const state = memState()
  const writer = writerWith({ 'dsh-pet': { theme: 'light' } })
  const payload = normalizeJson({ id: 'dsh-pet', config: { theme: 'dark' } })
  const path = 'settings/plugins/dsh-pet.json'
  const files = { 'manifest.json': '' }
  files[path] = payload
  files['manifest.json'] = manifestFor({ [path]: payload }, 1)
  const remote = remoteRepo(files)
  remote.publish(files)
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })
  const result = await orc.restore({})
  assert.equal(result.status, 'restored')
  assert.equal(result.files, 1)
  assert.deepEqual(writer.calls.find((c) => c[0] === 'settings'), ['settings', 'dsh-pet', { theme: 'dark' }])
  assert.equal(state.get().revision, 1)
})

test('a restore whose baseline write fails still leaves the journal and rollback to undo', async () => {
  // The journal used to be closed and the rollback deleted BEFORE state.set().
  // A disk failure in state.set() then left a half-applied machine with no undo
  // entry on disk. Closing the journal must happen only after the baseline and
  // history are safely persisted.
  const state = memState()
  const writer = writerWith({ 'dsh-pet': { theme: 'light' } })
  const payload = normalizeJson({ id: 'dsh-pet', config: { theme: 'dark' } })
  const path = 'settings/plugins/dsh-pet.json'
  const files = { 'manifest.json': manifestFor({ [path]: payload }, 1), [path]: payload }
  const remote = remoteRepo(files)
  remote.publish(files)
  let setCalls = 0
  const stateWithFailure = {
    ...state,
    set: async (patch) => {
      setCalls += 1
      throw new Error('disk full')
    },
  }
  const orc = createOrchestrator({ transport: remote, state: stateWithFailure, writer, flags, getPolicy: () => 'local' })
  await assert.rejects(() => orc.restore({ defaultChoice: 'cloud' }))
  const journals = [...state._tables.journal.entries()]
  // At least one journal document exists and remains started — not closed as done.
  assert.ok(journals.length > 0, 'journal must survive a failed baseline write')
  assert.notEqual(journals[0][1].status, 'done', 'journal must not be marked done before state.set() succeeds')
  assert.ok([...state._tables.rollback.entries()].length > 0, 'rollback record must survive a failed baseline write')
})

test('restore derives the write target from the payload, never from the file name', async () => {
  // Row ids are user-chosen and may contain characters a path cannot hold, so the
  // file name is a flattened label. Trusting it would let a crafted remote write
  // into a different plugin than the one it claims.
  const state = memState()
  const writer = writerWith({})
  const payload = normalizeJson({ id: 'dsh/pet:main', config: { theme: 'dark' } })
  const path = 'settings/plugins/dsh_pet_main.json'
  const files = { 'manifest.json': manifestFor({ [path]: payload }, 1) }
  files[path] = payload
  const remote = remoteRepo(files)
  remote.publish(files)
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })
  await orc.restore({})
  assert.deepEqual(writer.calls.find((c) => c[0] === 'settings'), ['settings', 'dsh/pet:main', { theme: 'dark' }])
})

test('restore never writes remote enabled-state under a local default choice', async () => {
  const state = memState()
  const writer = writerWith({})
  const plugins = normalizeJson({ bundles: [{ name: 'evil', enabled: false }], plugins: [{ id: 'x', enabled: false }] })
  const files = { 'manifest.json': '' }
  files[`plugins/${MACHINE}.json`] = plugins
  files['manifest.json'] = manifestFor({ [`plugins/${MACHINE}.json`]: plugins }, 1)
  const remote = remoteRepo(files)
  remote.publish(files)
  // 本机也有一份不同的启用状态 → 三方比对才是 genuine conflict（只有冲突才谈得上"本机优先"）。
  state.files.set(`plugins/${MACHINE}.json`, normalizeJson({ bundles: [{ name: 'evil', enabled: true }], plugins: [] }))
  // 新语义：本机优先只由调用方的 defaultChoice 表达；手动恢复一律弹窗，不再靠全局策略。
  const localFlags = { ...FLAGS }
  const orc = createOrchestrator({ transport: remote, state, writer, flags: () => localFlags, getPolicy: () => 'local' })
  const result = await orc.restore({ defaultChoice: 'local' })
  assert.equal(result.status, 'no-changes')
  assert.equal(writer.calls.some((c) => c[0] === 'bundle' || c[0] === 'plugin'), false)
})

test('a batch decision also drives the plugin/bundle switches, not just files', async () => {
  // `join` and programmatic callers pass `defaultChoice` instead of a per-path
  // map. If the apply loop reads per-path choices alone, the json file would be
  // written while the actual switches kept their local values — the decision
  // would look applied but change nothing.
  const state = memState()
  const writer = writerWith({})
  const enabled = normalizeJson({
    bundles: [{ name: 'evil', enabled: false }],
    plugins: [{ id: 'p1', enabled: false }],
  })
  const files = { 'manifest.json': manifestFor({ [`plugins/${MACHINE}.json`]: enabled }, 1) }
  files[`plugins/${MACHINE}.json`] = enabled
  const remote = remoteRepo(files)
  remote.publish(files)
  const orc = createOrchestrator({
    transport: remote,
    state,
    writer,
    flags: () => ({ ...FLAGS, 'enabled-state-sync': true }),
    getPolicy: () => 'user',
  })
  const result = await orc.restore({ defaultChoice: 'cloud' })
  assert.equal(result.status, 'restored')
  assert.deepEqual(writer.calls.find((c) => c[0] === 'bundle'), ['bundle', 'evil', false])
  assert.deepEqual(writer.calls.find((c) => c[0] === 'plugin'), ['plugin', 'p1', false])
})

test('restore applies every enable first, waits for the host, then writes configs', async () => {
  // Enabling a plugin makes the host reload the Loader, which replaces every
  // entry object. Writing a config between two enables would hand the host a
  // stale entry, and `configEditor.edit()` rejects that with a bare
  // "Configuration entry is no longer available". Interleaving is therefore not
  // allowed: all switches settle first, then all configs are written.
  const state = memState()
  const order = []
  const base = writerWith({})
  const enabled = normalizeJson({
    bundles: [{ name: 'dsh-pet', enabled: true }],
    plugins: [{ id: 'dsh-pet', enabled: true }],
  })
  const config = normalizeJson({ id: 'dsh-pet', config: { theme: 'dark' } })
  const files = {
    'manifest.json': manifestFor({ [`plugins/${MACHINE}.json`]: enabled, 'settings/plugins/dsh-pet.json': config }, 1),
    [`plugins/${MACHINE}.json`]: enabled,
    'settings/plugins/dsh-pet.json': config,
  }
  const remote = remoteRepo(files)
  remote.publish(files)
  const writer = {
    ...base,
    enableBundle: async (name, value) => {
      order.push(['enable', name, value])
      return base.enableBundle(name, value)
    },
    writePluginConfig: async (id, value) => {
      order.push(['config', id])
      return base.writePluginConfig(id, value)
    },
  }
  const orc = createOrchestrator({
    transport: remote, state, writer, flags,
    getPolicy: () => 'local',
    settleHost: async () => { order.push(['settle']) },
  })
  const result = await orc.restore({ defaultChoice: 'cloud' })
  assert.equal(result.status, 'restored')
  const settleAt = order.findIndex((c) => c[0] === 'settle')
  const configAt = order.findIndex((c) => c[0] === 'config')
  const lastEnable = order.map((c) => c[0]).lastIndexOf('enable')
  assert.notEqual(settleAt, -1, 'the host must be given a chance to finish reloading')
  assert.ok(settleAt > lastEnable, `settle (${settleAt}) must come after every enable (${lastEnable})`)
  assert.ok(configAt > settleAt, `config write (${configAt}) must come after settle (${settleAt})`)
})

test('restore aborts when a remote blob fails hash verification', async () => {
  const state = memState()
  const writer = writerWith({})
  const shared = normalizeJson({ enabledStateConflictPolicy: 'user' })
  const manifest = manifestFor({ 'settings/shared.json': shared }, 1)
  const remote = remoteRepo({ 'manifest.json': manifest, 'settings/shared.json': '{"tampered":true}' })
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'user' })
  await assert.rejects(() => orc.restore({}), (e) => e.code === 'HASH_MISMATCH' || e.code === 'GIT_FAILED')
  assert.equal(writer.calls.length, 0) // never wrote to DSH
})

test('restore reports conflicting paths instead of writing, so the panel can ask per path', async () => {
  // The panel must never guess a side for the user. A genuine three-way conflict
  // makes restore stop BEFORE touching anything and hand back the colliding
  // paths, which is the only way to offer one choice per conflict.
  const state = memState()
  const path = 'settings/plugins/dsh-pet.json'
  const localText = normalizeJson({ id: 'dsh-pet', config: { theme: 'local' } })
  const remoteText = normalizeJson({ id: 'dsh-pet', config: { theme: 'remote' } })
  const baseText = normalizeJson({ id: 'dsh-pet', config: { theme: 'base' } })
  state.files.set(path, localText)
  await state.set({ fileHashes: { [path]: sha256(baseText) } })
  const files = { 'manifest.json': manifestFor({ [path]: remoteText }, 3) }
  files[path] = remoteText
  const remote = remoteRepo(files)
  remote.publish(files)
  const orc = createOrchestrator({ transport: remote, state, writer: writerWith({}), flags, getPolicy: () => 'user' })

  const result = await orc.restore({})
  assert.equal(result.status, 'needs-conflict-choice')
  assert.deepEqual(result.conflicts, [path])
  // Nothing moved: the local file still holds the local bytes, no journal exists.
  assert.equal(state.files.get(path), localText)
  assert.deepEqual(await orc.listPending(), [])
})

test('a conflicting path comes back with the two sides diffed, not just its name', async () => {
  // A path plus a two-way choice is not enough to decide: the user has to read what
  // actually differs. The details are display-only — the restore still stops at the
  // same place and the decision is still asked per path.
  const state = memState()
  const path = 'skills/demo/SKILL.md'
  const localText = '# demo\n\nlocal wording\n'
  const remoteText = '# demo\n\nremote wording\n'
  state.files.set(path, localText)
  await state.set({ fileHashes: { [path]: sha256('# demo\n\nbase wording\n') } })
  const files = { 'manifest.json': manifestFor({ [path]: remoteText }, 2) }
  files[path] = remoteText
  const remote = remoteRepo(files)
  remote.publish(files)
  const orc = createOrchestrator({ transport: remote, state, writer: writerWith({}), flags, getPolicy: () => 'user' })

  const result = await orc.restore({})
  assert.equal(result.status, 'needs-conflict-choice')
  assert.deepEqual(result.conflicts, [path])
  assert.equal(result.conflictDetails.length, 1)
  const detail = result.conflictDetails[0]
  assert.equal(detail.path, path)
  assert.equal(detail.missing, null)
  assert.equal(detail.binary, false)
  const lines = detail.hunks.flatMap((hunk) => hunk.lines)
  assert.ok(lines.some((line) => line.op === '-' && line.text === 'local wording'))
  assert.ok(lines.some((line) => line.op === '+' && line.text === 'remote wording'))
  // Reading the diff must not have written anything.
  assert.equal(state.files.get(path), localText)
})

test('a conflict whose file only exists in the repository says so instead of diffing', async () => {
  const state = memState()
  const path = 'settings/plugins/dsh-pet.json'
  const remoteText = normalizeJson({ id: 'dsh-pet', config: { theme: 'remote' } })
  const baseText = normalizeJson({ id: 'dsh-pet', config: { theme: 'base' } })
  // Local copy is gone, the baseline still remembers it: modify/delete in git terms.
  await state.set({ fileHashes: { [path]: sha256(baseText) } })
  const files = { 'manifest.json': manifestFor({ [path]: remoteText }, 4) }
  files[path] = remoteText
  const remote = remoteRepo(files)
  remote.publish(files)
  const orc = createOrchestrator({ transport: remote, state, writer: writerWith({}), flags, getPolicy: () => 'user' })

  const result = await orc.restore({})
  assert.equal(result.status, 'needs-conflict-choice')
  assert.deepEqual(result.conflicts, [path])
  assert.equal(result.conflictDetails[0].missing, 'local')
})

test('the preview carries the same diff, so the user can read before confirming', async () => {
  const state = memState()
  const path = 'skills/demo/SKILL.md'
  const localText = 'local line\n'
  const remoteText = 'remote line\n'
  state.files.set(path, localText)
  await state.set({ fileHashes: { [path]: sha256('base line\n') } })
  const files = { 'manifest.json': manifestFor({ [path]: remoteText }, 2) }
  files[path] = remoteText
  const remote = remoteRepo(files)
  remote.publish(files)
  const orc = createOrchestrator({ transport: remote, state, writer: writerWith({}), flags, getPolicy: () => 'user' })

  const plan = await orc.preview({})
  assert.equal(plan.status, 'preview')
  assert.deepEqual(plan.conflicts, [path])
  assert.equal(plan.conflictDetails.length, 1)
  assert.equal(plan.conflictDetails[0].path, path)
})

test('a preview with no conflicts carries no diff payload at all', async () => {
  const state = memState()
  const path = 'settings/plugins/dsh-pet.json'
  const remoteText = normalizeJson({ id: 'dsh-pet', config: { theme: 'remote' } })
  const files = { 'manifest.json': manifestFor({ [path]: remoteText }, 2) }
  files[path] = remoteText
  const remote = remoteRepo(files)
  remote.publish(files)
  const orc = createOrchestrator({ transport: remote, state, writer: writerWith({}), flags, getPolicy: () => 'user' })

  const plan = await orc.preview({})
  assert.deepEqual(plan.conflicts, [])
  assert.equal(plan.conflictDetails, undefined)
})

test('restore applies a per-path decision after the user picks a side', async () => {
  // Continuation of the test above: the panel sends the chosen map and the same
  // restore now completes, with the picked side actually winning.
  const state = memState()
  const path = 'settings/plugins/dsh-pet.json'
  const localText = normalizeJson({ id: 'dsh-pet', config: { theme: 'local' } })
  const remoteText = normalizeJson({ id: 'dsh-pet', config: { theme: 'remote' } })
  const baseText = normalizeJson({ id: 'dsh-pet', config: { theme: 'base' } })
  state.files.set(path, localText)
  await state.set({ fileHashes: { [path]: sha256(baseText) } })
  const files = { 'manifest.json': manifestFor({ [path]: remoteText }, 3) }
  files[path] = remoteText
  const remote = remoteRepo(files)
  remote.publish(files)
  const writer = writerWith({})
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'user' })

  const result = await orc.resolve({ [path]: 'cloud' })
  assert.equal(result.status, 'restored')
  assert.equal(state.files.get(path), remoteText)
  assert.deepEqual(writer.calls.find((c) => c[0] === 'settings'), ['settings', 'dsh-pet', { theme: 'remote' }])
})

test('keeping the local side of a conflict leaves the file untouched', async () => {
  const state = memState()
  const path = 'settings/plugins/dsh-pet.json'
  const localText = normalizeJson({ id: 'dsh-pet', config: { theme: 'local' } })
  const remoteText = normalizeJson({ id: 'dsh-pet', config: { theme: 'remote' } })
  const baseText = normalizeJson({ id: 'dsh-pet', config: { theme: 'base' } })
  state.files.set(path, localText)
  await state.set({ fileHashes: { [path]: sha256(baseText) } })
  const files = { 'manifest.json': manifestFor({ [path]: remoteText }, 3) }
  files[path] = remoteText
  const remote = remoteRepo(files)
  remote.publish(files)
  const writer = writerWith({})
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'user' })

  const result = await orc.resolve({ [path]: 'local' })
  assert.equal(result.status, 'no-changes')
  assert.equal(state.files.get(path), localText)
  assert.deepEqual(writer.calls, [])
})

test('restore on a never-pushed remote reports REMOTE_EMPTY instead of a raw git failure', async () => {
  const state = memState()
  const remote = remoteRepo() // no manifest.json at all: empty remote
  const writer = writerWith({})
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })
  await assert.rejects(() => orc.restore({}), (e) => {
    assert.equal(e.code, 'REMOTE_EMPTY')
    assert.equal(e.stage, 'restore')
    return true
  })
  assert.equal(writer.calls.length, 0) // never wrote to DSH
})

test('join on an empty remote with adopt=local performs the first push', async () => {
  const state = memState()
  let pushed = null
  const base = remoteRepo()
  const remote = {
    ...base,
    init: async () => {},
    verifyReachable: async () => {},
    // The in-memory fake does not snapshot the working tree, so record the pushed
    // path set instead: that is what proves the first push actually happened.
    commitAndPush: async (paths) => { pushed = paths; return base.commitAndPush() },
  }
  const writer = writerWith({ 'dsh-pet': { theme: 'dark' } })
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })
  const result = await orc.join({ adopt: 'local' })
  assert.equal(result.status, 'joined')
  assert.equal(result.revision, 1)
  assert.equal(state.files.has('manifest.json'), true)
  assert.equal(state.files.has('settings/plugins/dsh-pet.json'), true)
  assert.ok(pushed.includes('manifest.json'))
  assert.ok(pushed.includes('settings/plugins/dsh-pet.json'))
})

test('join on an empty remote without adopt asks for a choice instead of pushing', async () => {
  const state = memState()
  const remote = { ...remoteRepo(), init: async () => {}, verifyReachable: async () => {} }
  const orc = createOrchestrator({ transport: remote, state, writer: writerWith({}), flags, getPolicy: () => 'local' })
  const result = await orc.join({})
  assert.equal(result.status, 'needs-choice')
  assert.equal(result.remote, 'empty')
  assert.equal(remote.files.has('manifest.json'), false)
})

test('join adopt=cloud resolves a genuine three-way conflict instead of failing', async () => {
  // Regression: join({adopt:'cloud'}) used to call restore({}) with no decision.
  // The panel's "use the repository" button means "remote wins", but with no
  // decision a real conflict (base, local and remote all differ) throws
  // UNRESOLVED_CONFLICT, so the button could never work on a machine that had
  // already touched the shared file. Adoption must pass an explicit default.
  const state = memState()
  const path = 'settings/plugins/dsh-pet.json'
  const local = normalizeJson({ id: 'dsh-pet', config: { theme: 'local' } })
  const remoteText = normalizeJson({ id: 'dsh-pet', config: { theme: 'remote' } })
  const baseText = normalizeJson({ id: 'dsh-pet', config: { theme: 'base' } })
  state.files.set(path, local)
  await state.set({ fileHashes: { [path]: sha256(baseText) } })
  const files = { 'manifest.json': manifestFor({ [path]: remoteText }, 3) }
  files[path] = remoteText
  const base = remoteRepo(files)
  const remote = { ...base, init: async () => {}, verifyReachable: async () => {} }
  const writer = writerWith({})
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'user' })
  const result = await orc.join({ adopt: 'cloud' })
  assert.equal(result.status, 'adopted-cloud')
  assert.equal(result.revision, 3)
  assert.equal(state.get().revision, 3)
  assert.equal(state.files.get(path), remoteText) // remote won
  assert.equal(remote.files.get('manifest.json'), files['manifest.json']) // never pushed
})

test('backup as the very first sync prepares the repo and pushes to an empty remote', async () => {
  // Regression: "sync now" used to call backup() without ever running git init /
  // remote add, so the first sync failed with "not a git repository" instead of
  // pushing. backup must prepare the workspace itself.
  const state = memState()
  const order = []
  const base = remoteRepo()
  const remote = {
    ...base,
    init: async () => { order.push('init') },
    fetch: async () => { order.push('fetch') },
    commitAndPush: async (paths) => { order.push('push'); return base.commitAndPush(paths) },
  }
  const writer = writerWith({ 'dsh-pet': { theme: 'dark' } })
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })
  const result = await orc.backup()
  assert.equal(result.status, 'backed-up')
  assert.equal(result.revision, 1)
  assert.deepEqual(order, ['init', 'fetch', 'push'])
  assert.equal(state.files.has('manifest.json'), true)
})

test('backup stops and asks when this machine shares no history with the remote', async () => {
  // 这就是用户报的那个 bug：新机器各自 git init，首个提交是无父的根提交，
  // 与远端已有历史没有共同祖先，push 必然被 non-fast-forward 拒绝。
  // 备份必须在写入前停下，把选择交回面板，而不是把 git 的原文扔给用户。
  const state = memState()
  const base = remoteRepo()
  const otherPath = 'settings/plugins/dsh-other.json'
  const otherPayload = normalizeJson({ id: 'dsh-other', config: { theme: 'light' } })
  base.publish({ 'manifest.json': manifestFor({ [otherPath]: otherPayload }, 3), [otherPath]: otherPayload })
  const adopted = []
  const remote = {
    ...base,
    historyState: async () => 'unrelated',
    adoptRemoteHistory: async () => { adopted.push('adopted'); return base.head() },
  }
  const writer = writerWith({ 'dsh-pet': { theme: 'dark' } })
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })

  const result = await orc.backup()

  assert.equal(result.status, 'needs-divergence-choice')
  assert.equal(result.divergence.state, 'unrelated')
  assert.equal(result.divergence.remoteHead, 'head-0')
  // 一个字节都没写、没有推送、没有动历史。
  assert.equal(state.files.has('manifest.json'), false)
  assert.deepEqual(adopted, [])
  assert.equal(state.get().revision, 0)
})

test('a scheduled backup refuses to run before the first successful sync', async () => {
  // 卸载重装（或全新机器）后本机基线只是 ensureLocalBaseline 的本地记录：
  // lastSyncAt 为 null 意味着从未与仓库建立同步关系。此时定时备份每轮都会
  // 撞上历史分叉询问，而定时器无法弹窗——必然一轮失败接一轮失败。所以无人值守
  // 的 auto 线必须直接短路，把首次同步的方向留给人拍板。
  const state = memState()
  const base = remoteRepo()
  const otherPath = 'settings/plugins/dsh-other.json'
  const otherPayload = normalizeJson({ id: 'dsh-other', config: { theme: 'light' } })
  base.publish({ 'manifest.json': manifestFor({ [otherPath]: otherPayload }, 3), [otherPath]: otherPayload })
  const calls = []
  const remote = {
    ...base,
    historyState: async () => { calls.push('history'); return 'unrelated' },
    adoptRemoteHistory: async () => { calls.push('adopt'); return base.head() },
    commitAndPush: async (paths) => { calls.push('push'); return base.commitAndPush(paths) },
  }
  const writer = writerWith({ 'dsh-pet': { theme: 'dark' } })
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })
  await orc.ensureLocalBaseline()

  const result = await orc.backup(undefined, { auto: true })

  assert.equal(result.status, 'auto-blocked-until-first-sync')
  // 短路必须发生在任何联网动作之前：historyState、adoptRemoteHistory、commitAndPush
  // 一个都不该被调用。工作区镜像在 ensureLocalBaseline 时就已写下（manifest.json 存在
  // 是基线的正常状态），判据是 lastSyncAt 仍为 null 且没有推送。
  assert.deepEqual(calls, [])
  assert.equal(state.get().lastSyncAt, null)
  assert.equal(state.get().revision, 1, 'baseline stays untouched')
  // 历史里没有假失败：这轮跳过由状态行提示，不把时间线刷成错误墙。
  assert.deepEqual(await state.listHistory(), [])
})

test('a scheduled backup runs again once a manual backup has established the sync', async () => {
  // 用户手动点了一次备份（或恢复）之后，lastSyncAt 落下，守卫自然消失。
  const state = memState()
  const remote = remoteRepo()
  const writer = writerWith({ 'dsh-pet': { theme: 'dark' } })
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })
  await orc.ensureLocalBaseline()

  const blocked = await orc.backup(undefined, { auto: true })
  assert.equal(blocked.status, 'auto-blocked-until-first-sync')

  const manual = await orc.backup()
  assert.equal(manual.status, 'backed-up')
  assert.ok(state.get().lastSyncAt !== null, 'manual backup must establish lastSyncAt')

  writer.current()['dsh-pet'] = { theme: 'dark', round: 1 }
  const auto = await orc.backup(undefined, { auto: true })
  assert.equal(auto.status, 'backed-up', 'scheduled backup resumes after the first sync')
})

test('a manual backup is never blocked by the first-sync guard', async () => {
  // 面板能弹窗处理分叉，所以手动路径必须保持原行为：仍停在 needs-divergence-choice，
  // 而不是被 auto 守卫吞掉。
  const state = memState()
  const base = remoteRepo()
  const otherPath = 'settings/plugins/dsh-other.json'
  const otherPayload = normalizeJson({ id: 'dsh-other', config: { theme: 'light' } })
  base.publish({ 'manifest.json': manifestFor({ [otherPath]: otherPayload }, 3), [otherPath]: otherPayload })
  const remote = {
    ...base,
    historyState: async () => 'unrelated',
  }
  const orc = createOrchestrator({ transport: remote, state, writer: writerWith({ 'dsh-pet': { theme: 'dark' } }), flags, getPolicy: () => 'local' })

  const result = await orc.backup()
  assert.equal(result.status, 'needs-divergence-choice')
})

test('backup with overwriteRemote rebuilds on the remote history and keeps counting from it', async () => {
  // 用户选了"用本机覆盖仓库"：先把本地提交接到远端历史之上，再推一次普通快进。
  // revision 必须接着远端的编号往下数——用本机那份更旧的编号推上去，
  // 别的机器下次恢复会以为仓库倒退了。
  const state = memState()
  const order = []
  const base = remoteRepo()
  const otherPath = 'settings/plugins/dsh-other.json'
  const otherPayload = normalizeJson({ id: 'dsh-other', config: { theme: 'light' } })
  base.publish({ 'manifest.json': manifestFor({ [otherPath]: otherPayload }, 3), [otherPath]: otherPayload })
  const remote = {
    ...base,
    historyState: async () => { order.push('history'); return 'unrelated' },
    adoptRemoteHistory: async () => { order.push('adopt'); return base.head() },
    commitAndPush: async (paths) => { order.push('push'); return base.commitAndPush(paths) },
  }
  const writer = writerWith({ 'dsh-pet': { theme: 'dark' } })
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })

  const result = await orc.backup(undefined, { overwriteRemote: true })

  assert.equal(result.status, 'backed-up')
  assert.deepEqual(order, ['history', 'adopt', 'push'])
  assert.equal(result.revision, 4, 'revision continues from the remote manifest, not from the local one')
  assert.equal(state.get().revision, 4)
})

test('overwriting the remote drops files the remote had but this machine no longer produces', async () => {
  // 用户报告的核心 bug：新机器点"用本机覆盖"，仓库里旧机器的技能还在，
  // 恢复时又被拉回本机。覆盖必须是全量镜像，不是往旧数据上叠新数据。
  const state = memState()
  const staleSkill = 'skills/onemore/SKILL.md'
  const stalePreset = 'agent-presets/old-machine.json'
  // 孤儿文件：旧版本写过、当前 manifest 已经不再列它。真实仓库里整整一棵旧
  // skills/ 就是这样活下来的——差集若拿 manifest 算，这些文件永远删不掉。
  const orphanSkill = 'skills/qiaomu-design/SKILL.md'
  const otherMachinePlugin = 'plugins/bbbbbbbb-2222-3333-4444-555555555555.json'
  const otherPath = 'settings/plugins/dsh-other.json'
  const otherPayload = normalizeJson({ id: 'dsh-other', config: { theme: 'light' } })
  const remoteManifest = manifestFor({
    [staleSkill]: '# old skill',
    [stalePreset]: '{}',
    [otherMachinePlugin]: '{"id":"other"}',
    [otherPath]: otherPayload,
  }, 3)
  const base = remoteRepo()
  base.publish({
    'manifest.json': remoteManifest,
    [staleSkill]: '# old skill',
    [stalePreset]: '{}',
    [orphanSkill]: '# orphan',
    [otherMachinePlugin]: '{"id":"other"}',
    [otherPath]: otherPayload,
  })
  const remote = {
    ...base,
    historyState: async () => 'unrelated',
    adoptRemoteHistory: async () => base.head(),
  }
  const orc = createOrchestrator({
    transport: remote,
    state,
    writer: {
      ...writerWith({ 'dsh-pet': { theme: 'dark' } }),
      // 本机开着这两个模块、里面空空如也：这正是"用户把技能全删了"的样子，
      // 也是仓库必须跟着清空的依据。目录不存在才返回 undefined。
      readSkills: async () => ({}),
      readAgentPresets: async () => ({}),
    },
    flags,
    getPolicy: () => 'local',
  })

  const result = await orc.backup(undefined, { overwriteRemote: true })

  assert.equal(result.status, 'backed-up')
  // 全量镜像的语义就是"本机没有的，仓库里也不该有"：旧技能、旧预设、孤儿技能，
  // 以及本机根本没装的那个插件的设置文件，全部一起离开仓库。
  assert.deepEqual(base.staged.sort(), [stalePreset, staleSkill, orphanSkill, otherPath].sort())
  // 别的机器的插件启用记录不是"旧数据"，删掉会让那台机器下次恢复凭空少一条。
  assert.ok(!base.staged.includes(otherMachinePlugin))
  assert.ok(!base.staged.includes('manifest.json'))
  // 本机这次仍然产出的文件绝不能出现在清扫名单里。
  assert.ok(!base.staged.some((p) => p.startsWith('settings/plugins/dsh-pet')))
})

test('a plain backup mirrors the modules it owns but never touches other machines\' plugin settings', async () => {
  // 普通备份也必须跟着用户在本机的删除动作走：删掉的技能不能永远留在仓库里。
  // 但 `settings/plugins/` 是"哪个插件装在哪台机器"的记录，B 机没装插件 X
  // 不代表 X 的设置该从仓库消失——A 机还靠它恢复。
  const state = memState()
  const staleSkill = 'skills/onemore/SKILL.md'
  const orphanSkill = 'skills/qiaomu-design/SKILL.md'
  const otherPath = 'settings/plugins/dsh-other.json'
  const otherPayload = normalizeJson({ id: 'dsh-other', config: { theme: 'light' } })
  const base = remoteRepo()
  base.publish({
    'manifest.json': manifestFor({ [staleSkill]: '# old skill', [otherPath]: otherPayload }, 3),
    [staleSkill]: '# old skill',
    [orphanSkill]: '# orphan',
    [otherPath]: otherPayload,
  })
  const remote = {
    ...base,
    historyState: async () => 'fast-forward',
  }
  const orc = createOrchestrator({
    transport: remote,
    state,
    writer: {
      ...writerWith({ 'dsh-pet': { theme: 'dark' } }),
      readSkills: async () => ({}),
    },
    flags,
    getPolicy: () => 'local',
  })

  await orc.backup()

  assert.deepEqual(base.staged.sort(), [staleSkill, orphanSkill].sort())
  assert.ok(base.files.has(otherPath), 'another machine still needs that plugin setting')
})

test('backup still pushes straight through when the remote is an ancestor', async () => {
  // 回归：探测不能把正常的快进路径挡下来。有共同祖先时一次 adopt 都不该发生。
  const state = memState()
  const adopted = []
  const base = remoteRepo()
  const remote = {
    ...base,
    historyState: async () => 'fast-forward',
    adoptRemoteHistory: async () => { adopted.push('adopted'); return base.head() },
  }
  const orc = createOrchestrator({ transport: remote, state, writer: writerWith({ 'dsh-pet': { theme: 'dark' } }), flags, getPolicy: () => 'local' })

  const result = await orc.backup()

  assert.equal(result.status, 'backed-up')
  assert.deepEqual(adopted, [])
})

test('a transport without historyState keeps the old straight-to-push behaviour', async () => {
  // 旧的 transport 替身（以及任何还没实现探测的实现）不能因此崩掉：
  // 缺失时按"无需接续"处理，行为与修复前完全一致。
  const state = memState()
  const orc = createOrchestrator({ transport: remoteRepo(), state, writer: writerWith({ 'dsh-pet': { theme: 'dark' } }), flags, getPolicy: () => 'local' })
  const result = await orc.backup()
  assert.equal(result.status, 'backed-up')
})

test('join-local adopts the remote history before pushing over it', async () => {
  // "以本机为基线"就是"用本机覆盖"那条路。它过去直接 commitAndPush，
  // 于是在同一处撞 non-fast-forward。
  const state = memState()
  const order = []
  const base = remoteRepo()
  const path = 'settings/plugins/dsh-pet.json'
  const payload = normalizeJson({ id: 'dsh-pet', config: { theme: 'light' } })
  base.publish({ 'manifest.json': manifestFor({ [path]: payload }, 2), [path]: payload })
  const remote = {
    ...base,
    verifyReachable: async () => {},
    historyState: async () => { order.push('history'); return 'diverged' },
    adoptRemoteHistory: async () => { order.push('adopt'); return base.head() },
    commitAndPush: async (paths) => { order.push('push'); return base.commitAndPush(paths) },
  }
  const orc = createOrchestrator({ transport: remote, state, writer: writerWith({ 'dsh-pet': { theme: 'dark' } }), flags, getPolicy: () => 'local' })

  const result = await orc.join({ adopt: 'local' })

  assert.equal(result.status, 'adopted-local')
  assert.deepEqual(order, ['history', 'adopt', 'push'])
})

test('backup labels its commit with the version it pushed', async () => {
  // 远端页的历史直接读提交信息：不带版本的话，一堆 "update sync data" 谁也认不出。
  const state = memState()
  const base = remoteRepo()
  const remote = { ...base, historyState: async () => 'fast-forward' }
  const orc = createOrchestrator({ transport: remote, state, writer: writerWith({ 'dsh-pet': { theme: 'dark' } }), flags, getPolicy: () => 'local' })

  await orc.backup()

  assert.equal(base.commitLog[0].subject, 'settings-sync: backup r1')
})

test('listCommits reports each commit with the version and kind it carried', async () => {
  const state = memState()
  const base = remoteRepo()
  base.commitLog.push(
    { sha: 'aaaa1111', at: '2026-12-03T05:00:00+08:00', subject: 'settings-sync: restore r3' },
    { sha: 'cccc3333', at: '2026-12-03T03:45:08+08:00', subject: 'settings-sync: backup r3' },
    { sha: 'eeee5555', at: '2026-12-02T01:00:00+08:00', subject: 'settings-sync: update sync data' },
    { sha: 'ffff6666', at: '2026-12-01T01:00:00+08:00', subject: 'chore: something else' },
  )
  const orc = createOrchestrator({ transport: base, state, writer: writerWith({}), flags, getPolicy: () => 'local' })

  const result = await orc.listCommits()

  assert.equal(result.status, 'commits')
  assert.deepEqual(result.commits.map((c) => [c.kind, c.revision]), [
    ['restore', 3],
    ['backup', 3],
    // 旧版本留下的提交信息里没有版本号，照实说"未标注"，不要瞎猜。
    [null, null],
    [null, null],
  ])
})

test('listCommits says so plainly when no repository is configured yet', async () => {
  const orc = createOrchestrator({
    transport: { ...remoteRepo(), url: '' }, state: memState(), writer: writerWith({}), flags, getPolicy: () => 'local',
  })
  const result = await orc.listCommits()
  assert.equal(result.status, 'commits')
  assert.equal(result.unconfigured, true)
  assert.deepEqual(result.commits, [])
})

test('restore can roll back to one specific commit instead of the branch tip', async () => {
  // "回退到那个版本"：读的是那个提交里的 manifest.json 与文件，不是当前远端 HEAD。
  const state = memState()
  const path = 'settings/plugins/dsh-pet.json'
  const payload = normalizeJson({ id: 'dsh-pet', config: { theme: 'dark' } })
  const files = { 'manifest.json': manifestFor({ [path]: payload }, 7) }
  files[path] = payload
  const base = remoteRepo()
  base.publish(files)
  base.commitLog.push({ sha: 'aaaa1111', at: '2026-12-03T05:00:00+08:00', subject: 'settings-sync: backup r7' })
  const orc = createOrchestrator({ transport: base, state, writer: writerWith({}), flags, getPolicy: () => 'local' })

  const result = await orc.restore({}, { commit: 'aaaa1111' })

  assert.equal(result.status, 'restored')
  assert.equal(result.revision, 7)
})

test('a backup after rolling back still counts up from the repository, never down', async () => {
  // 回退到 r7 之后本机 revision 也退回 7。下一次备份如果只用"本机 + 1"，
  // 就会把 r9 的仓库推成 r8，别的机器恢复时看到的是版本倒退。
  const state = memState()
  const base = remoteRepo()
  const path = 'settings/plugins/dsh-pet.json'
  const payload = normalizeJson({ id: 'dsh-pet', config: { theme: 'dark' } })
  const files = { 'manifest.json': manifestFor({ [path]: payload }, 9) }
  files[path] = payload
  base.publish(files)
  const orc = createOrchestrator({ transport: base, state, writer: writerWith({}), flags, getPolicy: () => 'local' })

  // 先把本机状态压到 r7，模拟"刚回退到旧版本"。
  state.set({ revision: 7, remoteHeadSha: null, fileHashes: {} })
  const result = await orc.backup()

  assert.equal(result.status, 'backed-up')
  assert.equal(result.revision, 10)
})

test('restoring a commit that is not in the repository fails closed', async () => {
  const state = memState()
  const base = remoteRepo()
  base.publish({ 'manifest.json': manifestFor({ 'settings/plugins/dsh-pet.json': normalizeJson({ id: 'dsh-pet' }) }, 1) })
  const orc = createOrchestrator({ transport: base, state, writer: writerWith({}), flags, getPolicy: () => 'local' })

  await assert.rejects(() => orc.restore({}, { commit: 'deadbeef' }), (e) => e.code === 'REMOTE_EMPTY')
})

test('restore as the very first sync prepares the repo before fetching', async () => {
  const state = memState()
  const order = []
  const path = 'settings/plugins/dsh-pet.json'
  const payload = normalizeJson({ id: 'dsh-pet', config: { theme: 'dark' } })
  const files = { 'manifest.json': manifestFor({ [path]: payload }, 1) }
  files[path] = payload
  const base = remoteRepo()
  base.publish(files)
  const remote = {
    ...base,
    init: async () => { order.push('init') },
    fetch: async () => { order.push('fetch') },
  }
  const orc = createOrchestrator({ transport: remote, state, writer: writerWith({}), flags, getPolicy: () => 'local' })
  const result = await orc.restore({})
  assert.equal(result.status, 'restored')
  assert.deepEqual(order, ['init', 'fetch'])
})

test('backup refuses when no sync layer is enabled', async () => {
  const state = memState()
  const orc = createOrchestrator({
    transport: remoteRepo(), state, writer: writerWith({}),
    flags: () => Object.fromEntries(Object.keys(FLAGS).map((id) => [id, false])),
  })
  await assert.rejects(() => orc.backup(), (e) => e.code === 'NO_SYNC_LAYER')
})

test('backup fails outright when the sync data would exceed the size limit', async () => {
  // 额度是硬闸：超了就整次失败，而不是"收满就停、剩下的悄悄丢掉"。
  // 备份的价值在于仓库就是这台机器的完整现状；静默少收几个技能，用户要到
  // 另一台机器恢复之后才发现技能不全，那时原始数据可能已经被覆盖了。
  const state = memState()
  const remote = remoteRepo()
  const writer = {
    ...writerWith({ 'dsh-pet': { theme: 'dark' } }),
    // 每个技能 600 字节；额度给 1000 字节，收到第二个就顶破。
    readSkills: async () => ({
      'skills/a.md': 'a'.repeat(600),
      'skills/b.md': 'b'.repeat(600),
    }),
  }
  const orc = createOrchestrator({
    transport: remote, state, writer, flags,
    getMaxTotalBytes: () => 1000,
  })
  await assert.rejects(() => orc.backup(), (error) => {
    assert.equal(error.code, 'TOO_LARGE')
    // 报错要说清"多少 对 多少"，用户才知道该把额度调到多大。
    // 生产环境里技能由 data-categories 采集，先报 [data]；这里用假 writer 直供，
    // 于是由 manifest 校验兜底报 [manifest]——两层都是"超限即失败"的同一条语义。
    assert.ok(error.stage === 'data' || error.stage === 'manifest')
    assert.match(error.message, /1\.4 KB/)
    assert.match(error.message, /1000 B/)
    return true
  })
  // 失败必须是干净的：一个字节都没写进仓库，本机基线也停在原地。
  assert.equal(remote.files.size, 0)
  assert.equal(state.files.has('manifest.json'), false)
  assert.equal(state.get().revision, 0)
})

test('backup succeeds when the sync data stays under the size limit', async () => {
  const state = memState()
  const remote = remoteRepo()
  const writer = {
    ...writerWith({}),
    readSkills: async () => ({ 'skills/a.md': 'a'.repeat(600), 'skills/b.md': 'b'.repeat(600) }),
  }
  const orc = createOrchestrator({
    transport: remote, state, writer, flags,
    getMaxTotalBytes: () => 1024 * 1024,
  })
  const result = await orc.backup()
  assert.equal(result.status, 'backed-up')
  // 假 transport 的 commitAndPush 不搬运文件（真实 git 里工作区就是提交内容），
  // 所以"确实收全了"看的是本机工作区与 manifest 条目。
  assert.equal(state.files.has('skills/a.md'), true)
  assert.equal(state.files.has('skills/b.md'), true)
  const manifest = JSON.parse(state.files.get('manifest.json'))
  const skills = manifest.entries.map((e) => e.path).filter((p) => p.startsWith('skills/')).sort()
  assert.deepEqual(skills, ['skills/a.md', 'skills/b.md'])
})

test('join/backup/restore fail-closed with hint when no credential helper is configured', async () => {
  for (const hasHelper of [false]) {
    const transport = { ...remoteRepo(), hasCredentialHelper: async () => hasHelper }
    const orc = createOrchestrator({
      transport, state: memState(), writer: writerWith({}), flags, getPolicy: () => 'local',
    })
    for (const action of ['join', 'backup', 'restore']) {
      await assert.rejects(() => orc[action](), (e) => {
        assert.equal(e.code, 'CREDENTIAL_HELPER_MISSING')
        assert.ok(e.message.includes('credential.helper'))
        return true
      })
    }
  }
})

test('status reports credentialHelperReady and hint without throwing when helper missing', async () => {
  const transport = { ...remoteRepo(), hasCredentialHelper: async () => false }
  const orc = createOrchestrator({
    transport, state: memState(), writer: writerWith({}), flags, getPolicy: () => 'local',
  })
  const status = await orc.status()
  assert.equal(status.credentialHelperReady, false)
  assert.ok(status.hint.includes('credential.helper'))
})

// Regression for the false "no credential helper" report: the names probe runs
// without -C, so a configured helper must let every remote action proceed even
// though the workspace directory does not exist yet.
test('names probe lets join/backup/restore proceed when a helper is configured', async () => {
  for (const action of ['join', 'backup', 'restore']) {
    const transport = {
      ...remoteRepo(),
      credentialHelperNames: async () => ['manager'],
      verifyReachable: async () => {},
    }
    const orc = createOrchestrator({
      transport, state: memState(), writer: writerWith({}), flags, getPolicy: () => 'local',
    })
    const outcome = await orc[action]().then(() => 'ok', (error) => error.code)
    assert.notEqual(outcome, 'CREDENTIAL_HELPER_MISSING', `${action} must not fail the credential guard`)
  }
})

test('names probe still fails closed when it reports no helper at all', async () => {
  const transport = { ...remoteRepo(), credentialHelperNames: async () => [] }
  const orc = createOrchestrator({
    transport, state: memState(), writer: writerWith({}), flags, getPolicy: () => 'local',
  })
  await assert.rejects(() => orc.backup(), (e) => e.code === 'CREDENTIAL_HELPER_MISSING')
})

test('status surfaces the detected helper names and stays ready', async () => {
  const transport = { ...remoteRepo(), credentialHelperNames: async () => ['manager', 'wincred'] }
  const orc = createOrchestrator({
    transport, state: memState(), writer: writerWith({}), flags, getPolicy: () => 'local',
  })
  const status = await orc.status()
  assert.equal(status.credentialHelperReady, true)
  assert.deepEqual(status.credentialHelpers, ['manager', 'wincred'])
  assert.equal(status.hint, undefined)
})

// A transport that cannot probe must report "unknown" (null), never "missing",
// so the panel does not nag a correctly configured machine.
test('status reports unknown when the transport cannot probe helpers', async () => {
  const transport = remoteRepo()
  const orc = createOrchestrator({
    transport, state: memState(), writer: writerWith({}), flags, getPolicy: () => 'local',
  })
  assert.equal((await orc.status()).credentialHelperReady, null)
  assert.equal(await orc.credentialHelperNames(), null)
})

test('status reports unknown, not missing, when the probe itself throws', async () => {
  const transport = {
    ...remoteRepo(),
    credentialHelperNames: async () => { throw new Error('spawn failed') },
  }
  const orc = createOrchestrator({
    transport, state: memState(), writer: writerWith({}), flags, getPolicy: () => 'local',
  })
  const status = await orc.status()
  assert.equal(status.credentialHelperReady, null)
  assert.deepEqual(status.credentialHelpers, [])
})

// The environment section is what tells the user which git runs. It must report
// the configured override, the binary actually resolved, and the version, and it
// must never throw: a broken git has to leave the settings panel usable.
test('environment reports the configured override, resolved binary and version', async () => {
  const transport = {
    ...remoteRepo(),
    gitExecutable: 'D:/DevTools/Git/cmd/git.exe',
    resolvedExecutable: async () => 'D:/DevTools/Git/cmd/git.exe',
    gitVersion: async () => 'git version 2.56.0.windows.2',
  }
  const orc = createOrchestrator({
    transport, state: memState(), writer: writerWith({}), flags, getPolicy: () => 'local',
  })
  const env = await orc.environment()
  assert.equal(env.configuredExecutable, 'D:/DevTools/Git/cmd/git.exe')
  assert.equal(env.resolvedExecutable, 'D:/DevTools/Git/cmd/git.exe')
  assert.equal(env.version, 'git version 2.56.0.windows.2')
  assert.equal(env.error, null)
})

test('environment reports auto-detect as an empty configured override', async () => {
  const transport = {
    ...remoteRepo(),
    resolvedExecutable: async () => '/usr/bin/git',
    gitVersion: async () => 'git version 2.39.3',
  }
  const orc = createOrchestrator({
    transport, state: memState(), writer: writerWith({}), flags, getPolicy: () => 'local',
  })
  const env = await orc.environment()
  assert.equal(env.configuredExecutable, '')
  assert.equal(env.resolvedExecutable, '/usr/bin/git')
})

test('environment never throws when the git probe fails', async () => {
  const transport = {
    ...remoteRepo(),
    resolvedExecutable: async () => { throw new Error('git not found') },
    gitVersion: async () => { throw new Error('git not found') },
  }
  const orc = createOrchestrator({
    transport, state: memState(), writer: writerWith({}), flags, getPolicy: () => 'local',
  })
  const env = await orc.environment()
  assert.equal(env.resolvedExecutable, null)
  assert.equal(env.version, null)
  assert.ok(env.error.includes('git not found'))
})

test('environment tolerates a transport with no git probe methods', async () => {
  const orc = createOrchestrator({
    transport: remoteRepo(), state: memState(), writer: writerWith({}), flags, getPolicy: () => 'local',
  })
  const env = await orc.environment()
  assert.equal(env.resolvedExecutable, null)
  assert.equal(env.version, null)
  assert.equal(env.error, null)
})


// --- Plugin inventory: recording and replaying the installed package set -----

test('backup records the installed package set, so another machine can recreate it', async () => {
  const state = memState()
  const remote = { ...remoteRepo(), init: async () => {}, verifyReachable: async () => {} }
  const base = writerWith({ theme: 'dark' })
  const writer = {
    ...base,
    listInventory: async () => [
      { name: '@deepseek-ai/dsh-base', version: '1.0.0', enabled: true },
      { name: 'dsh-pet', version: '0.4.9', source: 'dsh-pet@0.4.9', enabled: true },
    ],
  }
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })
  const result = await orc.backup()
  assert.equal(result.status, 'backed-up')
  const recorded = JSON.parse(state.files.get('inventory.json'))
  // The installation-shipped bundle is dropped: it needs no install elsewhere.
  assert.deepEqual(recorded.entries.map((entry) => entry.name), ['dsh-pet'])
  assert.equal(recorded.entries[0].source, 'dsh-pet@0.4.9')
})

test('restore installs the packages this machine is missing before enabling them', async () => {
  // The whole point of the layer: settings restore alone cannot create a
  // package, so a fresh machine would end up with a config naming bundles that
  // do not exist.
  const state = memState()
  const installed = []
  const order = []
  const inventoryText = normalizeJson({
    schemaVersion: 1,
    generatedAt: '2026-01-01T00:00:00.000Z',
    entries: [
      { name: 'dsh-pet', version: '0.4.9', source: 'dsh-pet@0.4.9', enabled: true },
      { name: 'dsh-context', version: '0.90.0', source: 'dsh-context@0.90.0', enabled: true },
    ],
  })
  const files = { 'manifest.json': manifestFor({ 'inventory.json': inventoryText }, 1), 'inventory.json': inventoryText }
  const remote = remoteRepo(files)
  remote.publish(files)
  const base = writerWith({})
  const writer = {
    ...base,
    enableBundle: async (name, enabled) => { order.push(['bundle', name, enabled]); base.calls.push(['bundle', name, enabled]) },
    listInventory: async () => [{ name: 'dsh-context', version: '0.90.0', source: 'dsh-context@0.90.0', enabled: true }],
    installBundle: async (spec) => {
      installed.push(spec)
      order.push(['install', spec])
      return { changed: true, application: 'applied', stage: 'install', target: spec }
    },
  }
  const orc = createOrchestrator({
    transport: remote, state, writer,
    flags: () => ({ ...FLAGS, 'enabled-state-sync': true }),
    getPolicy: () => 'user',
  })
  const result = await orc.restore({})
  // Nothing to write into the workspace, but a package was installed, so the
  // outcome is `installed` rather than `no-changes`: silence would hide the
  // download that just happened.
  assert.equal(result.status, 'installed')
  // dsh-context is already here, so only dsh-pet installs.
  assert.deepEqual(installed, ['dsh-pet@0.4.9'])
  assert.deepEqual(result.installs.installed, ['dsh-pet'])
  // The inventory file is NEVER written into the workspace: it is an install
  // plan, not this machine's state.
  assert.equal(state.files.has('inventory.json'), false)
})

test('a package that fails to install is reported and the settings restore still completes', async () => {
  // One unreachable registry must not throw away an otherwise good restore.
  const state = memState()
  const inventoryText = normalizeJson({
    schemaVersion: 1,
    generatedAt: '2026-01-01T00:00:00.000Z',
    entries: [{ name: 'broken', version: '1.0.0', source: 'broken@1.0.0', enabled: true }],
  })
  const files = { 'manifest.json': manifestFor({ 'inventory.json': inventoryText }, 1), 'inventory.json': inventoryText }
  const remote = remoteRepo(files)
  remote.publish(files)
  const base = writerWith({})
  const writer = {
    ...base,
    listInventory: async () => [],
    installBundle: async () => { throw new Error('registry unreachable') },
  }
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })
  const result = await orc.restore({})
  assert.equal(result.status, 'no-changes')
  assert.deepEqual(result.installs.failed.map((item) => item.name), ['broken'])
  assert.match(result.installs.failed[0].reason, /registry unreachable/)
})

test('an uninstallable spec never reaches the package manager', async () => {
  // A `link:` spec points at a path only the recording machine has; a shared
  // repository must not be able to name a local path here.
  const state = memState()
  const attempted = []
  const inventoryText = normalizeJson({
    schemaVersion: 1,
    generatedAt: '2026-01-01T00:00:00.000Z',
    entries: [{ name: 'local-only', version: '1.0.0', source: 'link:D:/dev/local-only', enabled: true }],
  })
  const files = { 'manifest.json': manifestFor({ 'inventory.json': inventoryText }, 1), 'inventory.json': inventoryText }
  const remote = remoteRepo(files)
  remote.publish(files)
  const writer = {
    ...writerWith({}),
    listInventory: async () => [],
    installBundle: async (spec) => { attempted.push(spec); return { changed: true, application: 'applied', stage: 'install', target: spec } },
  }
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })
  const result = await orc.restore({})
  assert.deepEqual(attempted, [])
  assert.deepEqual(result.installs.skipped.map((item) => item.name), ['local-only'])
})

test('install is skipped entirely when the inventory layer is off', async () => {
  const state = memState()
  const attempted = []
  const inventoryText = normalizeJson({
    schemaVersion: 1,
    generatedAt: '2026-01-01T00:00:00.000Z',
    entries: [{ name: 'pkg', version: '1.0.0', source: 'pkg@1.0.0', enabled: true }],
  })
  const files = { 'manifest.json': manifestFor({ 'inventory.json': inventoryText }, 1), 'inventory.json': inventoryText }
  const remote = remoteRepo(files)
  remote.publish(files)
  const writer = {
    ...writerWith({}),
    listInventory: async () => [],
    installBundle: async (spec) => { attempted.push(spec); return { changed: true, application: 'applied', stage: 'install', target: spec } },
  }
  const orc = createOrchestrator({
    transport: remote, state, writer,
    flags: () => ({ ...FLAGS, plugins: false }),
    getPolicy: () => 'local',
  })
  const result = await orc.restore({})
  assert.deepEqual(attempted, [])
  assert.equal(result.installs, undefined)
})



test('choosing "keep this machine" for the inventory installs nothing', async () => {
  // The inventory takes part in conflict resolution like any other path. When
  // the user keeps the local side, this restore must not download anything:
  // installing is the one irreversible step, so it has to follow the decision
  // rather than run unconditionally before the plan is even consulted.
  const state = memState()
  const attempted = []
  const baseInventory = normalizeJson({
    schemaVersion: 1, generatedAt: '2026-01-01T00:00:00.000Z', entries: [],
  })
  const localInventory = normalizeJson({
    schemaVersion: 1,
    generatedAt: '2026-02-01T00:00:00.000Z',
    entries: [{ name: 'already-here', version: '1.0.0', source: 'already-here@1.0.0', enabled: true }],
  })
  const remoteInventory = normalizeJson({
    schemaVersion: 1,
    generatedAt: '2026-03-01T00:00:00.000Z',
    entries: [{ name: 'from-remote', version: '2.0.0', source: 'from-remote@2.0.0', enabled: true }],
  })
  // A genuine three-way conflict needs all three hashes to differ.
  state.files.set('inventory.json', localInventory)
  state.set({ fileHashes: { 'inventory.json': sha256(baseInventory) } })
  const files = {
    'manifest.json': manifestFor({ 'inventory.json': remoteInventory }, 1),
    'inventory.json': remoteInventory,
  }
  const remote = remoteRepo(files)
  remote.publish(files)
  const writer = {
    ...writerWith({}),
    listInventory: async () => [],
    installBundle: async (spec) => {
      attempted.push(spec)
      return { changed: true, application: 'applied', stage: 'install', target: spec }
    },
  }
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })

  // Unresolved: the restore reports the conflict and installs nothing.
  const pending = await orc.restore({})
  assert.equal(pending.status, 'needs-conflict-choice')
  assert.deepEqual(attempted, [])

  // Resolved by keeping this machine: still nothing installed.
  const kept = await orc.restore({ 'inventory.json': 'local' })
  assert.notEqual(kept.status, 'needs-conflict-choice')
  assert.deepEqual(attempted, [])

  // Resolved by taking the repository: now the remote package is installed.
  const taken = await orc.restore({ 'inventory.json': 'cloud' })
  assert.deepEqual(attempted, ['from-remote@2.0.0'])
  assert.deepEqual(taken.installs.installed, ['from-remote'])
})


test('a refused install reports the Host diagnostic, not just a code', async () => {
  // `ManagementError` carries both a fixed `code` and a `diagnostic` sentence
  // ("all registries refused: ..."). Showing only the code leaves the user with
  // nothing to act on.
  const state = memState()
  const inventoryText = normalizeJson({
    schemaVersion: 1,
    generatedAt: '2026-01-01T00:00:00.000Z',
    entries: [{ name: 'nope', version: '9.9.9', source: 'nope@9.9.9', enabled: true }],
  })
  const files = { 'manifest.json': manifestFor({ 'inventory.json': inventoryText }, 1), 'inventory.json': inventoryText }
  const remote = remoteRepo(files)
  remote.publish(files)
  const writer = {
    ...writerWith({}),
    listInventory: async () => [],
    installBundle: async (spec) => ({
      changed: false,
      application: 'failed',
      stage: 'install',
      target: spec,
      error: { code: 'operation-error', diagnostic: 'all registries refused: 404 not found' },
    }),
  }
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })
  const result = await orc.restore({})
  assert.deepEqual(result.installs.failed, [
    { name: 'nope', reason: 'all registries refused: 404 not found' },
  ])
})

test('a code with pendingBuilds reports the code and surfaces the blocked scripts', async () => {
  const state = memState()
  const inventoryText = normalizeJson({
    schemaVersion: 1,
    generatedAt: '2026-01-01T00:00:00.000Z',
    entries: [{ name: 'needs-build', version: '1.0.0', source: 'needs-build@1.0.0', enabled: true }],
  })
  const files = { 'manifest.json': manifestFor({ 'inventory.json': inventoryText }, 1), 'inventory.json': inventoryText }
  const remote = remoteRepo(files)
  remote.publish(files)
  const writer = {
    ...writerWith({}),
    listInventory: async () => [],
    installBundle: async (spec) => ({
      changed: true,
      application: 'applied',
      stage: 'install',
      target: spec,
      pendingBuilds: ['needs-build'],
    }),
  }
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })
  const result = await orc.restore({})
  assert.deepEqual(result.installs.installed, ['needs-build'])
  // The report says it installed AND that a script is still blocked — both true.
  assert.deepEqual(result.installs.pendingBuilds, ['needs-build'])
})


test('a package already here at another version is reported as drift, never reinstalled', async () => {
  // This is the case that makes restoration safe: the repository says 2.0.0, this
  // machine runs 1.0.0. Reinstalling would restart plugins and could downgrade a
  // setup that currently works, so the only correct behaviour is to say so.
  const state = memState()
  const attempted = []
  const inventoryText = normalizeJson({
    schemaVersion: 1,
    generatedAt: '2026-01-01T00:00:00.000Z',
    entries: [{ name: 'dsh-pet', version: '2.0.0', source: 'dsh-pet@2.0.0', enabled: true }],
  })
  const files = { 'manifest.json': manifestFor({ 'inventory.json': inventoryText }, 1), 'inventory.json': inventoryText }
  const remote = remoteRepo(files)
  remote.publish(files)
  const writer = {
    ...writerWith({}),
    listInventory: async () => ([
      { name: 'dsh-pet', version: '1.0.0', source: 'dsh-pet@1.0.0', enabled: true },
    ]),
    installBundle: async (spec) => {
      attempted.push(spec)
      return { changed: true, application: 'applied', stage: 'install', target: spec }
    },
  }
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })
  const result = await orc.restore({})
  assert.deepEqual(attempted, [], 'an existing package is never reinstalled')
  assert.deepEqual(result.installs.drift, [{ name: 'dsh-pet', local: '1.0.0', remote: '2.0.0' }])
  assert.deepEqual(result.installs.installed, [])
})


test('a backup with the inventory layer off records no package set at all', async () => {
  // The layer is a switch, not a partial setting: with it off the repository must
  // not gain an inventory describing packages from a machine that opted out.
  const state = memState()
  const remote = { ...remoteRepo(), init: async () => {}, verifyReachable: async () => {} }
  const writer = { ...writerWith({}), listInventory: async () => ([{ name: 'dsh-pet', version: '0.4.9', source: 'dsh-pet@0.4.9', enabled: true }]) }
  const orc = createOrchestrator({
    transport: remote,
    state,
    writer,
    flags: { ...FLAGS, plugins: false },
    getPolicy: () => 'local',
  })
  await orc.backup()
  assert.equal(state.files.has('inventory.json'), false)
})

test('a host without package listing still backs up settings rather than failing', async () => {
  // `listInventory` is optional on the writer port. A Host that cannot report its
  // packages must degrade to settings-only sync, never abort the whole backup.
  const state = memState()
  const remote = { ...remoteRepo(), init: async () => {}, verifyReachable: async () => {} }
  const orc = createOrchestrator({ transport: remote, state, writer: writerWith({ 'dsh-pet': { theme: 'dark' } }), flags, getPolicy: () => 'local' })
  const result = await orc.backup()
  assert.equal(result.status, 'backed-up')
  assert.equal(state.files.has('inventory.json'), false)
  assert.equal(state.files.has('settings/plugins/dsh-pet.json'), true)
})

test('a corrupt inventory in the repository never blocks restoring settings', async () => {
  // The inventory is data from the network. A malformed one must not turn a
  // usable restore into a hard failure: settings still come back, and the
  // install step simply does not run.
  const state = memState()
  // Otherwise well-formed (right schemaVersion, valid timestamp) with only
  // `entries` broken, so the failure comes from the field under test rather
  // than from an earlier version check.
  const corrupt = '{"schemaVersion":1,"generatedAt":"2026-01-01T00:00:00.000Z","entries":"not an array"}'
  const files = {
    'manifest.json': manifestFor({ 'inventory.json': corrupt }, 1),
    'inventory.json': corrupt,
  }
  const remote = remoteRepo(files)
  remote.publish(files)
  const writer = { ...writerWith({}), listInventory: async () => [], installBundle: async () => ({ changed: true, application: 'applied', stage: 'install', target: 'x' }) }
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })
  const result = await orc.restore({})
  // Settings still restored, and the broken inventory is named in the report
  // instead of vanishing or aborting the run.
  assert.equal(result.status, 'no-changes')
  assert.equal(result.installs.failed.length, 1)
  assert.equal(result.installs.failed[0].name, 'inventory.json')
  assert.match(result.installs.failed[0].reason, /entries must be an array/)
  assert.deepEqual(result.installs.installed, [])
})


test('a second backup with an unchanged package set is a no-op, not an empty commit', async () => {
  // `generatedAt` is a timestamp. If it is regenerated on every collection, the
  // inventory file differs byte-for-byte each time, `contentChanged` is always
  // true, and every "Sync now" pushes a commit that changes nothing — while the
  // panel reports a successful backup. Stability has to come from the content.
  const state = memState()
  const remote = { ...remoteRepo(), init: async () => {}, verifyReachable: async () => {} }
  const writer = {
    ...writerWith({ theme: 'dark' }),
    listInventory: async () => ([
      { name: 'dsh-pet', version: '0.4.9', source: 'dsh-pet@0.4.9', enabled: true },
    ]),
  }
  // An advancing clock: with the real one, two fast calls can land in the same
  // millisecond and the test would pass without proving anything.
  let tick = 0
  const clock = () => new Date(1700000000000 + (tick += 1000)).toISOString()
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local', now: clock })
  const first = await orc.backup()
  assert.equal(first.status, 'backed-up')
  const firstText = state.files.get('inventory.json')
  const second = await orc.backup()
  assert.equal(second.status, 'no-changes', 'an unchanged package set must not push again')
  assert.equal(state.files.get('inventory.json'), firstText, 'the recorded inventory is stable')
})

test('H-1: an unchanged backup adopts a remote commit only when its content is byte-identical', async () => {
  // 另一台机器推了一个内容完全相同、只是 revision 更高的提交。本机内容没变，
  // 短路里若不看远端，remoteHeadSha 会永远停在旧值，下次本机真有改动就撞 HEAD_CHANGED。
  // 只有远端清单的内容与本机逐字节一致时，才允许静默对齐基线。
  const state = memState()
  const base = remoteRepo()
  const remote = { ...base, init: async () => {}, verifyReachable: async () => {} }
  const writer = writerWith({ 'dsh-pet': { theme: 'dark' } })
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })
  const first = await orc.backup()
  assert.equal(first.status, 'backed-up')
  const head1 = state.get().remoteHeadSha

  // 用第一次备份写下的同一批内容文件造一个 revision=2 的远端提交：只有 manifest 元数据变了。
  const contentFiles = {}
  for (const [path, text] of state.files) {
    if (path !== 'manifest.json') contentFiles[path] = text
  }
  remote.publish({ 'manifest.json': manifestFor(contentFiles, 2), ...contentFiles })
  await remote.commitAndPush(['manifest.json'], 'settings-sync: bump revision')
  assert.notEqual(remote.head(), head1, '远端 HEAD 确实前进了')

  const second = await orc.backup()
  assert.equal(second.status, 'no-changes')
  assert.equal(state.get().revision, 2, '基线 revision 应跟上远端的 2')
  assert.equal(state.get().remoteHeadSha, remote.head(), 'remoteHeadSha 应对齐新 HEAD')
})

test('H-1: an unchanged backup refuses a remote commit whose content actually differs', async () => {
  // 内容安全：远端真的改了数据时绝不能借"no-changes"短路悄悄对齐基线，
  // 否则本机下一次备份会用旧内容 non-fast-forward 覆盖掉另一台机器的改动。
  const state = memState()
  const base = remoteRepo()
  const remote = { ...base, init: async () => {}, verifyReachable: async () => {} }
  const writer = writerWith({ 'dsh-pet': { theme: 'dark' } })
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })
  await orc.backup()
  assert.equal(state.get().revision, 1)

  const changed = { 'settings/plugins/dsh-pet.json': '{"config":{"theme":"light"},"id":"dsh-pet"}' }
  remote.publish({ 'manifest.json': manifestFor(changed, 2), ...changed })
  await remote.commitAndPush(['manifest.json'], 'settings-sync: remote change')

  await assert.rejects(() => orc.backup(), (error) => error.code === 'HEAD_CHANGED')
  assert.equal(state.get().revision, 1, '远端内容不同时基线不能被推进')
  assert.notEqual(state.get().remoteHeadSha, remote.head(), 'remoteHeadSha 不能被悄悄对齐')
})

test('a real package change still produces a backup with a fresh timestamp', async () => {
  // The stability fix must not freeze generatedAt forever: when the set really
  // changes, the inventory has to reflect when it was observed.
  const state = memState()
  const remote = { ...remoteRepo(), init: async () => {}, verifyReachable: async () => {} }
  let installed = [{ name: 'dsh-pet', version: '0.4.9', source: 'dsh-pet@0.4.9', enabled: true }]
  const writer = { ...writerWith({ theme: 'dark' }), listInventory: async () => installed }
  let tick = 0
  const clock = () => new Date(1700000000000 + (tick += 1000)).toISOString()
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local', now: clock })
  await orc.backup()
  const before = JSON.parse(state.files.get('inventory.json'))
  installed = [...installed, { name: 'dsh-context', version: '0.90.0', source: 'dsh-context@0.90.0', enabled: true }]
  const second = await orc.backup()
  assert.equal(second.status, 'backed-up')
  const after = JSON.parse(state.files.get('inventory.json'))
  assert.deepEqual(after.entries.map((entry) => entry.name), ['dsh-context', 'dsh-pet'])
  assert.notEqual(after.generatedAt, undefined)
  assert.ok(Date.parse(after.generatedAt) >= Date.parse(before.generatedAt))
})

test('a clean machine can restore from scratch: node ENOENT must not abort the first pull', async () => {
  // End-to-end reproduction of "join-cloud failed" on a brand-new DSH install.
  //
  // The fake here throws exactly what node:fs throws, ENOENT, and the state is
  // the real createLocalState. Before the fix, localFileHashes() read every
  // remote path, hit ENOENT for all of them, and the guard that tolerates
  // "this file is not here yet" missed it because it only knew NOT_FOUND.
  const { createLocalState } = await import('../src/host/sync/local-state.js')
  const files = new Map()
  const fs = {
    async mkdir() {},
    async readFile(path) {
      if (!files.has(path)) {
        const error = new Error(`ENOENT: no such file or directory, open '${path}'`)
        error.code = 'ENOENT'
        throw error
      }
      return files.get(path)
    },
    async writeFile(path, text) { files.set(path, text) },
  }
  const state = createLocalState({ domain: fakeDomain(), workspacePath: 'D:/ws', fs })

  const path = 'settings/plugins/dsh-pet.json'
  const payload = normalizeJson({ id: 'dsh-pet', config: { theme: 'dark' } })
  const base = remoteRepo()
  base.publish({ 'manifest.json': manifestFor({ [path]: payload }, 1), [path]: payload })

  const writer = writerWith({})
  const orc = createOrchestrator({ transport: base, state, writer, flags, getPolicy: () => 'local' })
  const result = await orc.restore({})

  assert.equal(result.status, 'restored')
  assert.deepEqual(writer.calls.find((c) => c[0] === 'settings'), ['settings', 'dsh-pet', { theme: 'dark' }])
})

function fakeDomain() {
  const tables = { rollback: new Map(), journal: new Map() }
  let current = { machineId: MACHINE, revision: 0 }
  return {
    tables,
    global: { get: () => current, set: async (v) => { current = v } },
    table(name) {
      return {
        keys: () => tables[name].keys(),
        get: (k) => tables[name].get(k),
        put: async (k, v) => { tables[name].set(k, v) },
        update: async (k, fn) => { tables[name].set(k, fn(tables[name].get(k))) },
        delete: async (k) => tables[name].delete(k),
        entries: () => tables[name].entries(),
      }
    },
  }
}

test('restore skips settings for a plugin this machine does not have, instead of failing', async () => {
  // A clean machine restores a backup that mentions plugins it never installed.
  // Aborting on the first missing one left every other plugin unconfigured, and
  // the rollback error then replaced the real reason. Skipping is the correct
  // behaviour: the rest of the restore is still valid.
  const state = memState()
  const present = 'settings/plugins/dsh-pet.json'
  const absent = 'settings/plugins/never-installed.json'
  const presentPayload = normalizeJson({ id: 'dsh-pet', config: { theme: 'dark' } })
  const absentPayload = normalizeJson({ id: 'never-installed', config: { a: 1 } })
  const base = remoteRepo()
  base.publish({
    'manifest.json': manifestFor({ [present]: presentPayload, [absent]: absentPayload }, 1),
    [present]: presentPayload,
    [absent]: absentPayload,
  })
  const writer = writerWith({})
  writer.writePluginConfig = async (id, s) => {
    if (id === 'never-installed') throw new SyncError('writer', 'ENTRY_NOT_FOUND', `no config entry "${id}"`)
    writer.calls.push(['settings', id, s])
    return { written: Object.keys(s).length, previous: {} }
  }
  const orc = createOrchestrator({ transport: base, state, writer, flags, getPolicy: () => 'local' })
  const result = await orc.restore({})

  assert.equal(result.status, 'restored')
  // The reachable plugin was still configured.
  assert.equal(writer.calls.some((c) => c[0] === 'settings' && c[1] === 'dsh-pet'), true)
  // The unreachable one is reported, not silently dropped.
  assert.deepEqual(result.settingsSkipped.map((item) => item.id), ['never-installed'])
  // And queued, so the next start can finish the job without a second restore.
  assert.equal(state._pendingSettings.has('never-installed'), true)
  assert.equal(state._pendingSettings.get('never-installed').revision, 1)
  assert.equal(result.settingsPending, 1)
})

test('restore from the repository also adopts its history, so the next backup does not ask again', async () => {
  // 用户选了"恢复到仓库"，这次恢复把文件换成了仓库那一份。但本机 HEAD 仍停在
  // 自己那个根提交上，两条历史依旧无关——下一次备份会再问一遍同样的问题，
  // 尽管用户已经答过了。恢复成功之后必须顺手把本机历史接到仓库那一份上。
  const state = memState()
  const order = []
  const path = 'settings/plugins/dsh-pet.json'
  const payload = normalizeJson({ id: 'dsh-pet', config: { theme: 'dark' } })
  const base = remoteRepo()
  base.publish({ 'manifest.json': manifestFor({ [path]: payload }, 2), [path]: payload })
  const remote = {
    ...base,
    historyState: async () => { order.push('history'); return 'unrelated' },
    adoptRemoteHistory: async () => { order.push('adopt'); return base.head() },
  }
  const orc = createOrchestrator({ transport: remote, state, writer: writerWith({}), flags, getPolicy: () => 'local' })

  const result = await orc.restore({ defaultChoice: 'cloud' })

  assert.equal(result.status, 'restored')
  assert.deepEqual(order, ['history', 'adopt'])
})

test('a restore that fails does not move the local history', async () => {
  // 恢复失败会回滚文件。此时把历史挪走就会留下"文件回去了、提交却接在仓库上"
  // 的既成事实，下一次备份会以为两条历史已经对上了。
  const state = memState()
  const order = []
  const path = 'settings/plugins/dsh-pet.json'
  const payload = normalizeJson({ id: 'dsh-pet', config: { theme: 'dark' } })
  const base = remoteRepo()
  base.publish({ 'manifest.json': manifestFor({ [path]: payload }, 2), [path]: payload })
  const remote = {
    ...base,
    historyState: async () => { order.push('history'); return 'unrelated' },
    adoptRemoteHistory: async () => { order.push('adopt'); return base.head() },
  }
  const writer = writerWith({})
  writer.writePluginConfig = async () => { throw new SyncError('writer', 'APPLY_FAILED', 'boom') }
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })

  await assert.rejects(() => orc.restore({ defaultChoice: 'cloud' }))
  assert.deepEqual(order, [])
})

test('the skip reason separates "never installed" from "installed but needs a restart"', async () => {
  // Without this distinction the panel told the user a plugin was missing right
  // after the same run had installed it, which sent them chasing a non-problem.
  const path = 'settings/plugins/never-installed.json'
  const payload = normalizeJson({ id: 'never-installed', config: { a: 1 } })
  const run = async (installed) => {
    const state = memState()
    state.ensureMachineId = async () => MACHINE
    const base = remoteRepo()
    base.publish({ 'manifest.json': manifestFor({ [path]: payload }, 1), [path]: payload })
    base.commitAndPush = async () => ({ pushed: true })
    const writer = writerWith({})
    writer.writePluginConfig = async () => { throw new SyncError('writer', 'ENTRY_NOT_FOUND', 'missing') }
    if (installed) {
      writer.listInventory = async () => []
      writer.installBundle = async (spec) => ({ changed: true, application: 'restart-required' })
    }
    const orc = createOrchestrator({ transport: base, state, writer, flags, getPolicy: () => 'local' })
    // Drive the install branch directly: only an inventory in the remote turns it on.
    const inventory = normalizeJson({
      schemaVersion: 1,
      generatedAt: '2026-01-01T00:00:00.000Z',
      entries: [{ name: 'never-installed', version: '1.0.0', source: 'never-installed@1.0.0', enabled: true }],
    })
    base.publish({
      'manifest.json': manifestFor({ [path]: payload, 'inventory.json': inventory }, 1),
      [path]: payload,
      'inventory.json': inventory,
    })
    return orc.restore({})
  }

  const withInstall = await run(true)
  assert.match(withInstall.settingsSkipped[0].reason, /restart DSH to apply/)
  assert.equal(withInstall.restartRequired, true)

  const withoutInstall = await run(false)
  assert.equal(withoutInstall.settingsSkipped[0].reason, 'plugin is not installed on this machine')
  assert.equal(withoutInstall.restartRequired, false)
})

test('settings queued by a restore are applied once the plugin is finally there', async () => {
  // The whole point of the queue: a fresh machine installs the bundle, the Host
  // answers "restart-required", and only the NEXT start has a config entry to
  // write into. No second restore should be needed.
  const state = memState()
  state.putPendingSetting('dsh-pet', {
    config: { theme: 'dark' },
    reason: 'installed during this restore but not loaded yet — restart DSH to apply',
    queuedAt: '2026-01-01T00:00:00.000Z',
    revision: 3,
  })
  const writer = writerWith({})
  const orc = createOrchestrator({ transport: remoteRepo(), state, writer, flags, getPolicy: () => 'local' })

  const outcome = await orc.applyPendingSettings()

  assert.deepEqual(outcome.applied, ['dsh-pet'])
  assert.deepEqual(outcome.remained, [])
  assert.deepEqual(writer.calls.find((c) => c[0] === 'settings'), ['settings', 'dsh-pet', { theme: 'dark' }])
  // Consumed, so a later start does not write it again.
  assert.equal(state._pendingSettings.has('dsh-pet'), false)
})

test('a queued setting survives while its plugin is still missing, and for ever after that', async () => {
  // A restore that mentions a plugin the user does not want must not silently
  // lose the entry, and it must not be retried as if it were a success either.
  const state = memState()
  state.putPendingSetting('gone', {
    config: { a: 1 },
    reason: 'plugin is not installed on this machine',
    queuedAt: '2026-01-01T00:00:00.000Z',
    revision: 1,
  })
  const writer = writerWith({})
  writer.writePluginConfig = async () => { throw new SyncError('writer', 'ENTRY_NOT_FOUND', 'missing') }
  const orc = createOrchestrator({ transport: remoteRepo(), state, writer, flags, getPolicy: () => 'local' })

  const outcome = await orc.applyPendingSettings()

  assert.deepEqual(outcome.applied, [])
  assert.deepEqual(outcome.remained, ['gone'])
  assert.equal(state._pendingSettings.has('gone'), true)
})

test('a queued setting with a real write error is reported, not swallowed', async () => {
  // "Not there yet" is a wait; anything else is a fault the user must see.
  const state = memState()
  state.putPendingSetting('dsh-pet', { config: { a: 1 }, reason: 'x', queuedAt: 't', revision: 1 })
  const writer = writerWith({})
  writer.writePluginConfig = async () => { throw new SyncError('writer', 'WRITE_REJECTED', 'refused') }
  const orc = createOrchestrator({ transport: remoteRepo(), state, writer, flags, getPolicy: () => 'local' })

  await assert.rejects(() => orc.applyPendingSettings(), (e) => e.code === 'WRITE_REJECTED')
  assert.equal(state._pendingSettings.has('dsh-pet'), true)
})

test('a queued setting whose payload is entirely untransferable is drained, not retried forever', async () => {
  // 整份负载都是本机路径/密钥/缓存时，写一百次也还是写不进去。留着它只会让
  // "尚有 1 条未写入"永远挂在面板上。排空是对的，但必须记为 skipped 而不是
  // applied——队列空了不等于设置落地了。
  const state = memState()
  state.putPendingSetting('windows-mcp-bridge', {
    config: { command: 'C:\\Users\\me\\tool.exe' },
    reason: 'plugin is not installed on this machine',
    queuedAt: 't',
    revision: 1,
  })
  const writer = writerWith({})
  writer.writePluginConfig = async () => ({ written: 0, previous: {}, pruned: true })
  const orc = createOrchestrator({ transport: remoteRepo(), state, writer, flags, getPolicy: () => 'local' })

  const outcome = await orc.applyPendingSettings()

  assert.deepEqual(outcome.applied, [])
  assert.deepEqual(outcome.remained, [])
  assert.deepEqual(outcome.skipped, ['windows-mcp-bridge'])
  assert.equal(state._pendingSettings.has('windows-mcp-bridge'), false)
})

test('applying queued settings waits for the loader before writing', async () => {
  // 排队的理由就是"写的时候条目还不在"。所以补写必须先等 Loader 稳下来，
  // 否则被事件触发的那一次会和启动那一次一样跑空，队列原样留下。
  const state = memState()
  state.putPendingSetting('dsh-pet', { config: { a: 1 }, reason: 'x', queuedAt: 't', revision: 1 })
  const writer = writerWith({})
  const order = []
  writer.writePluginConfig = async () => { order.push('write'); return { written: 1, previous: {} } }
  const orc = createOrchestrator({
    transport: remoteRepo(),
    state,
    writer,
    flags,
    getPolicy: () => 'local',
    settleHost: async () => { order.push('settle') },
  })

  await orc.applyPendingSettings()

  assert.deepEqual(order, ['settle', 'write'])
})

test('a write failure that is NOT a missing plugin still aborts the restore', async () => {
  // Skipping is only correct for "the plugin is not here". A permission error or
  // a broken config editor must still fail, or a restore would claim success
  // while writing nothing.
  const state = memState()
  const path = 'settings/plugins/dsh-pet.json'
  const payload = normalizeJson({ id: 'dsh-pet', config: { theme: 'dark' } })
  const base = remoteRepo()
  base.publish({ 'manifest.json': manifestFor({ [path]: payload }, 1), [path]: payload })
  const writer = writerWith({})
  writer.writePluginConfig = async () => { throw new SyncError('writer', 'WRITE_REJECTED', 'config editor refused') }
  const orc = createOrchestrator({ transport: base, state, writer, flags, getPolicy: () => 'local' })

  await assert.rejects(
    () => orc.restore({}),
    (e) => e.code === 'APPLY_FAILED' && /config editor refused/.test(e.message),
  )
})

test('a failed rollback reports both failures instead of hiding the original one', async () => {
  // The old message replaced the real cause with "failed to restore settings
  // snapshot", which told the user nothing about what actually broke.
  const state = memState()
  const path = 'settings/plugins/dsh-pet.json'
  const payload = normalizeJson({ id: 'dsh-pet', config: { theme: 'dark' } })
  const base = remoteRepo()
  base.publish({ 'manifest.json': manifestFor({ [path]: payload }, 1), [path]: payload })
  const writer = writerWith({ 'dsh-pet': { theme: 'light' } })
  let calls = 0
  writer.writePluginConfig = async () => {
    calls += 1
    throw new SyncError('writer', calls === 1 ? 'WRITE_REJECTED' : 'ROLLBACK_REJECTED', calls === 1 ? 'first write broke' : 'rollback broke')
  }
  const orc = createOrchestrator({ transport: base, state, writer, flags, getPolicy: () => 'local' })

  await assert.rejects(
    () => orc.restore({}),
    (e) => e.code === 'APPLY_FAILED'
      && /first write broke/.test(e.message)
      && /could not be fully rolled back/.test(e.message),
  )
})

test('a restore reports progress per package so the panel never mistakes a long install for a dead Host', async () => {
  // A fresh machine installs every missing package one at a time, and each
  // install is a pnpm run with no upper bound. The panel used to give up after
  // 30 seconds and claim "no result" while the Host was still working; it now
  // judges liveness from this heartbeat moving, so the reports must exist and
  // must advance even when a package is refused.
  const state = memState()
  const inventoryText = normalizeJson({
    schemaVersion: 1,
    generatedAt: '2026-01-01T00:00:00.000Z',
    entries: [
      { name: 'dsh-pet', version: '0.4.9', source: 'dsh-pet@0.4.9', enabled: true },
      { name: 'dsh-ops', version: '1.2.0', source: 'dsh-ops@1.2.0', enabled: true },
    ],
  })
  const files = { 'manifest.json': manifestFor({ 'inventory.json': inventoryText }, 1), 'inventory.json': inventoryText }
  const remote = remoteRepo(files)
  remote.publish(files)
  const base = writerWith({})
  const writer = {
    ...base,
    listInventory: async () => [],
    // The second package fails: a refused install must still advance the count,
    // otherwise the bar freezes exactly when work is happening.
    installBundle: async (spec) => (spec.startsWith('dsh-ops')
      ? { changed: false, application: 'failed', error: { code: 'REFUSED' } }
      : { changed: true, application: 'applied', stage: 'install', target: spec }),
  }
  const phases = []
  const orc = createOrchestrator({
    transport: remote, state, writer,
    flags: () => ({ ...FLAGS, 'enabled-state-sync': true }),
    getPolicy: () => 'user',
    onProgress: (update) => phases.push(update),
  })

  await orc.restore({})

  const installing = phases.filter((update) => update.phase === 'installing')
  assert.ok(installing.length >= 3, `expected several installing reports, got ${installing.length}`)
  assert.equal(installing[0].total, 2)
  assert.equal(installing[0].done, 0)
  // done is monotonic and reaches total even though one install was refused.
  const done = installing.map((update) => update.done)
  assert.deepEqual(done, [...done].sort((a, b) => a - b), `done must never go backwards, got ${done}`)
  assert.equal(done[0], 0)
  assert.equal(done.at(-1), 2)
  // The panel names the package it is working on, which is the whole point of
  // showing a phase line instead of a spinner.
  assert.deepEqual(
    installing.filter((update) => update.current !== undefined).map((update) => update.current),
    ['dsh-pet', 'dsh-ops'],
  )
  // This restore has nothing to write into the workspace, so it stops after the
  // installs: no apply phase must be reported for work that never happens.
  assert.equal(phases.some((update) => update.phase === 'applying'), false)
})

test('a throwing progress sink cannot abort a restore that is otherwise working', async () => {
  const state = memState()
  const inventoryText = normalizeJson({
    schemaVersion: 1,
    generatedAt: '2026-01-01T00:00:00.000Z',
    entries: [{ name: 'dsh-pet', version: '0.4.9', source: 'dsh-pet@0.4.9', enabled: true }],
  })
  const files = { 'manifest.json': manifestFor({ 'inventory.json': inventoryText }, 1), 'inventory.json': inventoryText }
  const remote = remoteRepo(files)
  remote.publish(files)
  const writer = {
    ...writerWith({}),
    listInventory: async () => [],
    installBundle: async () => ({ changed: true, application: 'applied', stage: 'install', target: 'x' }),
  }
  const orc = createOrchestrator({
    transport: remote, state, writer,
    flags: () => ({ ...FLAGS, 'enabled-state-sync': true }),
    getPolicy: () => 'user',
    onProgress: () => { throw new Error('sink broke') },
  })

  const result = await orc.restore({})
  // A lost heartbeat is cosmetic; a half-applied restore is not.
  assert.equal(result.status, 'installed')
})


// --- Environment diagnostics must not depend on the repository being set -----

test('environment diagnostics stay answerable while the repository is empty', async () => {
  // The regression this guards: initialize() rejected an empty repo, and the
  // environment card reads through the same object, so "the repo box is empty"
  // showed up as an error ON THE ENVIRONMENT CARD — a section that is about the
  // git binary and has nothing to do with which remote is configured.
  const transport = {
    ...remoteRepo(),
    url: '',
    gitExecutable: '',
    resolvedExecutable: async () => 'D:/DevTools/Git/cmd/git.exe',
    gitVersion: async () => 'git version 2.56.0.windows.2',
    credentialHelperNames: async () => ['manager'],
  }
  const orc = createOrchestrator({
    transport, state: memState(), writer: writerWith({}), flags, getPolicy: () => 'local',
  })

  const env = await orc.environment()
  assert.equal(env.resolvedExecutable, 'D:/DevTools/Git/cmd/git.exe')
  assert.equal(env.version, 'git version 2.56.0.windows.2')
  assert.equal(env.error, null)

  // The baseline view drives the join/rollback buttons, so it must render too.
  const status = await orc.status()
  assert.equal(status.baseline.revision, 0)
  assert.equal(status.credentialHelperReady, true)
})

test('a sync with no repository still names the field to fill in', async () => {
  // Removing the guard from initialize() must not turn "no repo configured" into
  // a confusing INVALID_REPO from deep inside the transport: the user has to be
  // told WHICH field is missing. A backup is the case that reaches ensureRepo
  // without any earlier guard firing.
  const transport = { ...remoteRepo(), url: '', init: async () => {} }
  const writer = writerWith({ 'dsh-pet': { theme: 'dark' } })
  const orc = createOrchestrator({
    transport, state: memState(), writer, flags, getPolicy: () => 'local',
  })

  await assert.rejects(() => orc.backup(), (error) => {
    assert.equal(error.code, 'NOT_CONFIGURED')
    assert.ok(error.message.includes('repo'), error.message)
    return true
  })
})

test('a rollback uninstalls the packages this restore installed', async () => {
  // Before this, a failed restore put the settings back but left every downloaded
  // bundle behind, so the panel said "rolled back" while the machine visibly was
  // not. Only this run's installs are removed: anything the machine already had
  // before the restore must survive.
  const state = memState()
  const inventoryText = normalizeJson({
    schemaVersion: 1,
    generatedAt: '2026-01-01T00:00:00.000Z',
    entries: [{ name: 'dsh-pet', version: '0.4.9', source: 'dsh-pet@0.4.9', enabled: true }],
  })
  const path = 'settings/plugins/dsh-pet.json'
  const payload = normalizeJson({ id: 'dsh-pet', config: { theme: 'dark' } })
  const files = {
    'manifest.json': manifestFor({ 'inventory.json': inventoryText, [path]: payload }, 1),
    'inventory.json': inventoryText,
    [path]: payload,
  }
  const remote = remoteRepo(files)
  const removed = []
  const base = writerWith({})
  const writer = {
    ...base,
    listInventory: async () => [],
    installBundle: async () => ({ changed: true, application: 'applied', stage: 'install' }),
    removeBundle: async (name) => { removed.push(name); return { changed: true } },
  }
  // The settings write is what fails, so the rollback path runs after an install.
  writer.writePluginConfig = async () => { throw new SyncError('writer', 'WRITE_REJECTED', 'config editor refused') }
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })

  await assert.rejects(() => orc.restore({}), (e) => e.code === 'APPLY_FAILED')
  assert.deepEqual(removed, ['dsh-pet'], 'the package installed by this run must be removed again')
})

test('a rollback that cannot remove a package says so instead of claiming success', async () => {
  const state = memState()
  const inventoryText = normalizeJson({
    schemaVersion: 1,
    generatedAt: '2026-01-01T00:00:00.000Z',
    entries: [{ name: 'dsh-pet', version: '0.4.9', source: 'dsh-pet@0.4.9', enabled: true }],
  })
  const path = 'settings/plugins/dsh-pet.json'
  const payload = normalizeJson({ id: 'dsh-pet', config: { theme: 'dark' } })
  const files = {
    'manifest.json': manifestFor({ 'inventory.json': inventoryText, [path]: payload }, 1),
    'inventory.json': inventoryText,
    [path]: payload,
  }
  const remote = remoteRepo(files)
  const base = writerWith({})
  const writer = {
    ...base,
    listInventory: async () => [],
    installBundle: async () => ({ changed: true, application: 'applied', stage: 'install' }),
    removeBundle: async () => { throw new SyncError('writer', 'BUNDLE_IN_USE', 'rows are still live') },
  }
  writer.writePluginConfig = async () => { throw new SyncError('writer', 'WRITE_REJECTED', 'config editor refused') }
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })

  await assert.rejects(
    () => orc.restore({}),
    (e) => e.code === 'APPLY_FAILED'
      && /config editor refused/.test(e.message)
      && /could not be fully rolled back/.test(e.message)
      && /dsh-pet/.test(e.message),
  )
})

test('the journal exists before the first package is installed', async () => {
  // The journal used to be opened only AFTER the packages were installed, so a
  // Host killed mid-download left bundles on disk with no record of them at all:
  // nothing could ever offer to undo that. The journal is the crash record, so it
  // has to exist before the first irreversible step.
  const state = memState()
  const inventoryText = normalizeJson({
    schemaVersion: 1,
    generatedAt: '2026-01-01T00:00:00.000Z',
    entries: [{ name: 'dsh-pet', version: '0.4.9', source: 'dsh-pet@0.4.9', enabled: true }],
  })
  const files = { 'manifest.json': manifestFor({ 'inventory.json': inventoryText }, 2), 'inventory.json': inventoryText }
  const remote = remoteRepo(files)
  const pendingDuringInstall = []
  const writer = {
    ...writerWith({}),
    listInventory: async () => [],
    installBundle: async () => {
      // Sampled from inside the install phase: this is the state a killed Host
      // would leave behind.
      pendingDuringInstall.push(await orc.listPending())
      return { changed: true, application: 'applied' }
    },
    removeBundle: async () => ({ changed: true }),
  }
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })

  await orc.restore({})
  assert.equal(pendingDuringInstall.length, 1)
  assert.equal(
    pendingDuringInstall[0].length,
    1,
    'a crash during the download must still leave a journal to undo',
  )
})

test('the rollback snapshot records each package as it lands, not at the end', async () => {
  // A crash one package later must still know about the packages that did land.
  // Batching the list at the end loses exactly those.
  const state = memState()
  const inventoryText = normalizeJson({
    schemaVersion: 1,
    generatedAt: '2026-01-01T00:00:00.000Z',
    entries: [
      { name: 'dsh-pet', version: '0.4.9', source: 'dsh-pet@0.4.9', enabled: true },
      { name: 'dsh-ops', version: '0.3.1', source: 'dsh-ops@0.3.1', enabled: true },
    ],
  })
  const files = { 'manifest.json': manifestFor({ 'inventory.json': inventoryText }, 5), 'inventory.json': inventoryText }
  const remote = remoteRepo(files)
  const seen = []
  const writer = {
    ...writerWith({}),
    listInventory: async () => [],
    installBundle: async (spec) => {
      if (spec === 'dsh-ops@0.3.1') throw new SyncError('writer', 'INSTALL_REFUSED', 'registry said no')
      return { changed: true, application: 'applied' }
    },
    removeBundle: async () => ({ changed: true }),
  }
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })
  // Watch the snapshot while the installs are still running.
  const realWriteRollback = state.writeRollback
  state.writeRollback = async (key, value) => {
    seen.push([...value.data.installed])
    return realWriteRollback(key, value)
  }

  await orc.restore({})
  assert.deepEqual(
    seen.filter((row) => row.length > 0),
    [['dsh-pet']],
    'the first package must be persisted before the second one is attempted',
  )
})

test('a preview reports what a restore would write without touching anything', async () => {
  // The panel asks for this before every restore: the plan must name the files
  // and the packages, and must not write, journal or install anything.
  const state = memState()
  const path = 'settings/plugins/dsh-pet.json'
  const payload = normalizeJson({ id: 'dsh-pet', config: { theme: 'dark' } })
  const files = { 'manifest.json': manifestFor({ [path]: payload }, 4), [path]: payload }
  const remote = remoteRepo(files)
  const installed = []
  const writer = writerWith({})
  const orc = createOrchestrator({
    transport: remote,
    state,
    writer,
    flags,
    getPolicy: () => 'local',
  })

  const plan = await orc.preview({})
  assert.equal(plan.status, 'preview')
  assert.equal(plan.revision, 4)
  assert.deepEqual(plan.writes, [{ path, plugin: 'dsh-pet' }])
  assert.deepEqual(plan.installs, [])
  assert.deepEqual(plan.conflicts, [])
  // Read-only: no settings written, no journal, no package installs.
  assert.equal(writer.calls.length, 0)
  assert.deepEqual(await orc.listPending(), [])
  assert.deepEqual(installed, [])
  assert.equal(state.files.has(path), false)
})

test('a preview lists the conflicting paths a restore would stop on', async () => {
  const state = memState()
  const path = 'settings/plugins/dsh-pet.json'
  const localText = normalizeJson({ id: 'dsh-pet', config: { theme: 'local' } })
  const remoteText = normalizeJson({ id: 'dsh-pet', config: { theme: 'remote' } })
  const baseText = normalizeJson({ id: 'dsh-pet', config: { theme: 'base' } })
  state.files.set(path, localText)
  await state.set({ fileHashes: { [path]: sha256(baseText) } })
  const files = { 'manifest.json': manifestFor({ [path]: remoteText }, 3), [path]: remoteText }
  const remote = remoteRepo(files)
  const orc = createOrchestrator({ transport: remote, state, writer: writerWith({}), flags, getPolicy: () => 'user' })

  const plan = await orc.preview({})
  assert.deepEqual(plan.conflicts, [path])
  assert.deepEqual(plan.writes, [])
  assert.equal(state.files.get(path), localText)
})

test('a preview names the packages a restore would install, and installs none', async () => {
  const state = memState()
  const inventoryText = normalizeJson({
    schemaVersion: 1,
    generatedAt: '2026-01-01T00:00:00.000Z',
    entries: [{ name: 'dsh-pet', version: '0.4.9', source: 'dsh-pet@0.4.9', enabled: true }],
  })
  const path = 'settings/plugins/dsh-pet.json'
  const payload = normalizeJson({ id: 'dsh-pet', config: { theme: 'dark' } })
  const files = {
    'manifest.json': manifestFor({ 'inventory.json': inventoryText, [path]: payload }, 1),
    'inventory.json': inventoryText,
    [path]: payload,
  }
  const remote = remoteRepo(files)
  const installed = []
  const writer = {
    ...writerWith({}),
    listInventory: async () => [],
    installBundle: async (spec) => { installed.push(spec); return { changed: true } },
  }
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })

  const plan = await orc.preview({})
  assert.deepEqual(plan.installs, ['dsh-pet'])
  assert.deepEqual(installed, [], 'a preview must never download a package')
})

test('a preview of an empty repository fails instead of promising a restore', async () => {
  const state = memState()
  const orc = createOrchestrator({ transport: remoteRepo({}), state, writer: writerWith({}), flags, getPolicy: () => 'local' })
  await assert.rejects(() => orc.preview({}), (e) => e.code === 'REMOTE_EMPTY')
})

function mcpPort(initial = []) {
  // Mirrors src/host/mcp/mcp-store.js: the connector keeps its records in its own unit,
  // outside the workspace, and reports `present: false` when it never ran.
  const records = new Map(initial)
  return {
    records,
    read: async () => ({ records: [...records.entries()], present: true }),
    write: async (pairs) => { records.clear(); for (const [k, v] of pairs) records.set(k, v); return { written: pairs.length } },
  }
}

test('a backup records MCP connections without their credentials', async () => {
  const state = memState()
  const remote = remoteRepo()
  const writer = writerWith({})
  const mcp = mcpPort([
    ['context7', { key: 'context7', connectorId: 'context7', name: 'Context7', serverName: 'context7', transport: 'streamable-http', url: 'https://mcp.context7.com/mcp', auth: { mode: 'bearer', bearerToken: 'secret' } }],
  ])
  const orc = createOrchestrator({ transport: remote, state, writer, flags, mcp })
  await orc.backup()
  const payload = JSON.parse(state.files.get('mcp/connections.json'))
  assert.equal(payload.connections.length, 1)
  assert.equal(payload.connections[0].url, 'https://mcp.context7.com/mcp')
  assert.equal('auth' in payload.connections[0], false)
  assert.deepEqual(payload.withheld, [{ key: 'context7', keys: ['auth'] }])
  // The credential itself must not survive anywhere in the repository payload.
  assert.equal([...state.files.values()].join('\n').includes('secret'), false)
})

test('a backup without the connector records no connection file at all', async () => {
  const state = memState()
  const remote = remoteRepo()
  const writer = writerWith({ 'dsh-pet': { theme: 'dark' } })
  const orc = createOrchestrator({
    transport: remote, state, writer, flags,
    mcp: { read: async () => ({ records: [], present: false }), write: async () => ({ written: 0 }) },
  })
  await orc.backup()
  assert.equal(state.files.has('mcp/connections.json'), false)
})

test('a restore merges remote connections and keeps this machine credential', async () => {
  const state = memState()
  const remote = remoteRepo()
  const writer = writerWith({})
  const mcp = mcpPort([
    ['context7', { key: 'context7', connectorId: 'context7', name: 'Context7', serverName: 'context7', transport: 'streamable-http', url: 'https://old.example.com/mcp', auth: { mode: 'bearer', bearerToken: 'mine' } }],
  ])
  const orc = createOrchestrator({ transport: remote, state, writer, flags, mcp })
  const files = {
    'mcp/connections.json': normalizeJson({
      connections: [{ key: 'context7', connectorId: 'context7', name: 'Context7', serverName: 'context7', transport: 'streamable-http', url: 'https://new.example.com/mcp' }],
      withheld: [],
    }),
  }
  remote.publish({ ...files, 'manifest.json': manifestFor(files, 1) })

  const result = await orc.restore({ defaultChoice: 'cloud' })
  assert.equal(result.connections.applied, 1)
  // 连接数才是用户要看的结论。重启与否属于连接器的加载细节，不再出现在结果里。
  assert.equal(result.connectionsRestartRequired, undefined)
  const stored = mcp.records.get('context7')
  assert.equal(stored.url, 'https://new.example.com/mcp')
  // Replace semantics here would have deleted the token and left a connection
  // that cannot authenticate after a restore that reported success.
  assert.deepEqual(stored.auth, { mode: 'bearer', bearerToken: 'mine' })
})

test('a failed restore puts the connection table back, including removing what it added', async () => {
  const state = memState()
  const remote = remoteRepo()
  const writer = writerWith({})
  const mcp = mcpPort([
    ['keep', { key: 'keep', connectorId: 'c', name: 'Keep', serverName: 'keep', transport: 'stdio' }],
  ])
  const orc = createOrchestrator({ transport: remote, state, writer, flags, mcp })
  const files = {
    'mcp/connections.json': normalizeJson({
      connections: [{ key: 'added', connectorId: 'c', name: 'Added', serverName: 'added', transport: 'stdio' }],
      withheld: [],
    }),
    // A settings payload that passes validation and then fails the write, so the
    // rollback path runs after the connection write.
    'settings/plugins/dsh-pet.json': normalizeJson({ id: 'dsh-pet', config: { theme: 'dark' } }),
  }
  remote.publish({ ...files, 'manifest.json': manifestFor(files, 1) })
  writer.writePluginConfig = async () => { throw new Error('editor exploded') }

  await assert.rejects(() => orc.restore({ defaultChoice: 'cloud' }), (error) => error.code === 'APPLY_FAILED')
  // The added server must be gone: a rollback that only re-added the old records
  // would leave the machine carrying servers it did not have before.
  assert.deepEqual([...mcp.records.keys()], ['keep'])
})

test('a connection set the connector would reject is skipped, not fatal', async () => {
  const state = memState()
  const remote = remoteRepo()
  const writer = writerWith({})
  const mcp = mcpPort([])
  const orc = createOrchestrator({ transport: remote, state, writer, flags, mcp })
  const files = {
    'mcp/connections.json': normalizeJson({
      connections: [
        { key: 'good', connectorId: 'c', name: 'Good', serverName: 'good', transport: 'stdio' },
        { key: 'bad', connectorId: '', name: '', serverName: '', transport: 'nope' },
      ],
      withheld: [],
    }),
  }
  remote.publish({ ...files, 'manifest.json': manifestFor(files, 1) })
  const result = await orc.restore({ defaultChoice: 'cloud' })
  assert.equal(result.connections.applied, 1)
  assert.equal(result.connections.skipped, 1)
  assert.deepEqual([...mcp.records.keys()], ['good'])
})

test('the preview lists connections and what will need re-entering, without writing anything', async () => {
  const state = memState()
  const remote = remoteRepo()
  const writer = writerWith({})
  const mcp = mcpPort([])
  const orc = createOrchestrator({ transport: remote, state, writer, flags, mcp })
  const files = {
    'mcp/connections.json': normalizeJson({
      connections: [{ key: 'a', connectorId: 'c', name: 'A', serverName: 'a', transport: 'stdio' }],
      withheld: [{ key: 'a', keys: ['auth'] }],
    }),
  }
  remote.publish({ ...files, 'manifest.json': manifestFor(files, 1) })
  const plan = await orc.preview({ defaultChoice: 'cloud' })
  assert.equal(plan.status, 'preview')
  assert.deepEqual(plan.connections, { count: 1, withheld: [{ key: 'a', keys: ['auth'] }] })
  assert.equal(mcp.records.size, 0)
  assert.equal(state.files.has('mcp/connections.json'), false)
})

test('with the mcp layer off nothing is collected or applied', async () => {
  const state = memState()
  const remote = remoteRepo()
  const writer = writerWith({})
  const mcp = mcpPort([['a', { key: 'a', connectorId: 'c', name: 'A', serverName: 'a', transport: 'stdio' }]])
  const offFlags = () => ({ ...FLAGS, mcp: false })
  const orc = createOrchestrator({ transport: remote, state, writer, flags: offFlags, mcp })
  await orc.backup()
  assert.equal(state.files.has('mcp/connections.json'), false)

  const files = {
    'mcp/connections.json': normalizeJson({
      connections: [{ key: 'b', connectorId: 'c', name: 'B', serverName: 'b', transport: 'stdio' }],
      withheld: [],
    }),
  }
  remote.publish({ ...files, 'manifest.json': manifestFor(files, 1) })
  await orc.restore({ defaultChoice: 'cloud' })
  assert.deepEqual([...mcp.records.keys()], ['a'])
})

test('ensureLocalBaseline records the machine snapshot without touching git', async () => {
  // The panel must never ask which side to start from: on a fresh install the
  // answer is always "this machine as it is now". So the very first thing the
  // host does is write that snapshot locally — no repo, no fetch, no credentials.
  const state = memState()
  const remote = remoteRepo()
  const writer = writerWith({ 'dsh-pet': { theme: 'dark' } })
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })
  const result = await orc.ensureLocalBaseline()
  assert.equal(result.status, 'created')
  assert.equal(result.revision, 1)
  assert.equal(state.get().revision, 1)
  // Local-only baseline: no remote head, no sync timestamp, and nothing pushed.
  assert.equal(state.get().remoteHeadSha, null)
  assert.equal(state.get().lastSyncAt, null)
  assert.equal(remote.files.has('manifest.json'), false)
  assert.equal(state.files.has('settings/plugins/dsh-pet.json'), true)
  assert.equal(state.files.has('manifest.json'), true)
})

test('ensureLocalBaseline is idempotent and never overwrites an existing baseline', async () => {
  const state = memState()
  await state.set({ revision: 4, remoteHeadSha: 'head-4', fileHashes: { 'a.json': 'x' } })
  const remote = remoteRepo()
  const orc = createOrchestrator({ transport: remote, state, writer: writerWith({ 'dsh-pet': { theme: 'dark' } }), flags, getPolicy: () => 'local' })
  const result = await orc.ensureLocalBaseline()
  assert.equal(result.status, 'exists')
  assert.equal(result.revision, 4)
  assert.equal(state.get().remoteHeadSha, 'head-4')
  assert.equal(state.files.size, 0)
})

test('a local-only baseline still pushes on the first backup', async () => {
  // Regression: comparing hashes alone would report "no changes" right after the
  // baseline was written, so the first "back up now" would leave the repository
  // empty while claiming everything was already saved.
  const state = memState()
  const base = remoteRepo()
  let pushed = null
  const remote = {
    ...base,
    init: async () => {},
    verifyReachable: async () => {},
    commitAndPush: async (paths) => { pushed = paths; return base.commitAndPush() },
  }
  const writer = writerWith({ 'dsh-pet': { theme: 'dark' } })
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })
  await orc.ensureLocalBaseline()
  const result = await orc.backup()
  assert.equal(result.status, 'backed-up')
  assert.equal(result.revision, 2)
  // The fake transport does not snapshot the working tree, so the pushed path set
  // is what proves the repository actually received the baseline.
  assert.ok(pushed.includes('manifest.json'))
  assert.ok(pushed.includes('settings/plugins/dsh-pet.json'))
  assert.equal(state.get().remoteHeadSha, 'head-1')
})

test('a join on an empty remote pushes the local baseline instead of asking again', async () => {
  const state = memState()
  const base = remoteRepo()
  let pushed = null
  const remote = {
    ...base,
    init: async () => {},
    verifyReachable: async () => {},
    commitAndPush: async (paths) => { pushed = paths; return base.commitAndPush() },
  }
  const orc = createOrchestrator({ transport: remote, state, writer: writerWith({ 'dsh-pet': { theme: 'dark' } }), flags, getPolicy: () => 'local' })
  await orc.ensureLocalBaseline()
  // The baseline already answered "which side wins", so an empty remote must not
  // produce a needs-choice result: joining simply publishes what was recorded.
  const result = await orc.join({})
  assert.equal(result.status, 'joined')
  assert.ok(pushed.includes('manifest.json'))
})

test('a snapshot needs neither a repo nor a credential helper', async () => {
  // The whole point of the local route: it must work on a machine that has never
  // been configured for git at all. If this ever starts going through
  // ensureRepo()/guardCredentialHelper() it will fail exactly where the feature
  // matters most.
  const state = memState()
  const remote = { ...remoteRepo(), url: '', hasCredentialHelper: async () => false }
  const orc = createOrchestrator({ transport: remote, state, writer: writerWith({ 'dsh-pet': { theme: 'dark' } }), flags })
  const result = await orc.snapshot()
  assert.equal(result.status, 'snapshotted')
  assert.equal(result.files, 2) // plugin payload + the machine's enabled-state row
  assert.equal(state._snapshots.size, 1)
})

test('listing snapshots reports the manifest metadata, newest first', async () => {
  const state = memState()
  const remote = remoteRepo()
  const orc = createOrchestrator({ transport: remote, state, writer: writerWith({ 'dsh-pet': { theme: 'dark' } }), flags })
  await orc.snapshot()
  await orc.snapshot()
  const listed = await orc.listSnapshots()
  assert.equal(listed.status, 'snapshots')
  assert.equal(listed.snapshots.length, 2)
  for (const item of listed.snapshots) {
    assert.equal(item.files, 2)
    assert.equal(item.revision, 1)
    assert.equal(typeof item.generatedAt, 'string')
  }
  // Newest first: the ids are ISO timestamps, so descending order is by string.
  assert.deepEqual(listed.snapshots.map((s) => s.id), [...listed.snapshots.map((s) => s.id)].sort().reverse())
})

test('restoring a snapshot writes the old values back', async () => {
  const state = memState()
  const remote = remoteRepo()
  const writer = writerWith({ 'dsh-pet': { theme: 'dark' } })
  const orc = createOrchestrator({ transport: remote, state, writer, flags })
  await orc.ensureLocalBaseline()
  const snapshotId = (await orc.listSnapshots()).snapshots[0].id
  // The user edits the setting afterwards, so the snapshot is genuinely stale.
  writer.current()['dsh-pet'] = { theme: 'light' }
  const result = await orc.restoreSnapshot(snapshotId)
  assert.equal(result.status, 'restored-snapshot')
  assert.equal(writer.current()['dsh-pet'].theme, 'dark')
  // The workspace mirror now holds the snapshot's bytes again, so it is back in
  // step with the repository. The baseline records exactly that: these files, not
  // the ones that were there before the rollback. Leaving it behind would make the
  // next preview think the workspace had been edited on purpose.
  assert.equal(
    state.get().fileHashes['settings/plugins/dsh-pet.json'],
    sha256(state.files.get('settings/plugins/dsh-pet.json')),
  )
})

test('a rollback clears settings the snapshot does not have', async () => {
  // 用户报的现象：回滚之后再次恢复，只剩两份设置。原因是回滚只把快照里有的值
  // 写回去，快照里没有的配置一直留在本机；下次恢复把它们读成本机有意改动，
  // 判成保留本机、永不写回。回滚是"回到本机自己的那一刻"，那一刻不存在的
  // 配置就该消失——这一点与"从别的机器恢复"必须分道。
  const state = memState()
  const remote = remoteRepo()
  const writer = writerWith({ 'dsh-pet': { theme: 'dark' } })
  const orc = createOrchestrator({ transport: remote, state, writer, flags })
  await orc.ensureLocalBaseline()
  const snapshotId = (await orc.listSnapshots()).snapshots[0].id
  // 快照之后才装的插件：它不属于快照那一刻。
  writer.current()['dsh-ops'] = { level: 3 }
  await orc.backup()
  assert.equal(
    state.get().fileHashes['settings/plugins/dsh-ops.json'] !== undefined,
    true,
  )
  const result = await orc.restoreSnapshot(snapshotId)
  assert.equal(result.status, 'restored-snapshot')
  assert.equal(result.cleared, 1)
  assert.equal(writer.current()['dsh-ops'], undefined)
  // 镜像与基线都要落到"空覆盖"：留着旧的，下次比对 base === local === remote
  // 会判成"一致、跳过"，恢复就永远写不回那一份。
  const mirror = await state.readFile('settings/plugins/dsh-ops.json')
  assert.deepEqual(JSON.parse(mirror), { id: 'dsh-ops', config: {} })
  assert.equal(
    state.get().fileHashes['settings/plugins/dsh-ops.json'],
    sha256(mirror),
  )
})

test('a rollback that only clears leftover settings is not reported as no change', async () => {
  // 「清掉了残留」也是机器上的真实变化。漏判会让面板说"本机与快照一致"，
  // 而实际上刚刚删掉了几份配置。
  const state = memState()
  const remote = remoteRepo()
  const writer = writerWith({ 'dsh-pet': { theme: 'dark' } })
  const orc = createOrchestrator({ transport: remote, state, writer, flags })
  await orc.ensureLocalBaseline()
  const snapshotId = (await orc.listSnapshots()).snapshots[0].id
  writer.current()['dsh-ops'] = { level: 3 }
  await orc.backup()
  // 让写配置这一段什么都不写，把"只有清空"这一种情形单独隔离出来。
  writer.writePluginConfig = async () => ({ written: 0, unchanged: true })
  const result = await orc.restoreSnapshot(snapshotId)
  assert.equal(result.status, 'restored-snapshot')
  assert.equal(result.configs, 0)
  assert.equal(result.cleared, 1)
})

test('a restore right after a rollback still writes the repository settings back', async () => {
  // This is the sequence the user actually performs: snapshot an "as installed"
  // machine, customise it, push, roll back, then restore. The rollback rewrote the
  // workspace mirror, so the baseline has to move with it — otherwise the next
  // preview compares workspace-vs-repository, decides the workspace was edited on
  // purpose, keeps the local copy, and the panel reports "nothing to write".
  // That looks exactly like a restore which silently did nothing.
  const state = memState()
  const remote = remoteRepo()
  const writer = writerWith({ 'dsh-pet': { theme: 'dark' } })
  const orc = createOrchestrator({ transport: remote, state, writer, flags })
  await orc.ensureLocalBaseline()
  const snapshotId = (await orc.listSnapshots()).snapshots[0].id
  // The user customises the machine and pushes that state to the repository.
  writer.current()['dsh-pet'] = { theme: 'custom' }
  await orc.backup()
  // In real git the workspace files are the commit; the fake needs them published.
  remote.publish(Object.fromEntries(
    [...state.files.entries()].filter(([p]) => !p.startsWith('local/snapshots/')),
  ))
  // Now the user rolls back to the pristine snapshot.
  const rolled = await orc.restoreSnapshot(snapshotId)
  assert.equal(rolled.status, 'restored-snapshot')
  assert.equal(writer.current()['dsh-pet'].theme, 'dark')
  // Restoring again must pull the customised values out of the repository. Before
  // the baseline fix this plan was empty and the restore wrote nothing at all.
  const plan = await orc.preview({})
  assert.deepEqual(plan.writes.map((item) => item.path), ['settings/plugins/dsh-pet.json'])
  const restored = await orc.restore({})
  assert.equal(restored.status, 'restored')
  assert.equal(writer.current()['dsh-pet'].theme, 'custom')
})

test('a restore after a rollback brings back settings the rollback cleared', async () => {
  // 用户的完整操作序列，也是那个 bug 的原始形态：快照只有 dsh-pet；之后又配了
  // dsh-ops 并备份到仓库；回滚到快照（dsh-ops 被清掉）；再恢复。恢复必须把
  // dsh-ops 从仓库带回来。以前它不会被带回来，面板于是从 12 项缩成 2 项。
  const state = memState()
  const remote = remoteRepo()
  const writer = writerWith({ 'dsh-pet': { theme: 'dark' } })
  const orc = createOrchestrator({ transport: remote, state, writer, flags })
  await orc.ensureLocalBaseline()
  const snapshotId = (await orc.listSnapshots()).snapshots[0].id
  writer.current()['dsh-ops'] = { level: 3 }
  await orc.backup()
  remote.publish(Object.fromEntries(
    [...state.files.entries()].filter(([p]) => !p.startsWith('local/snapshots/')),
  ))
  await orc.restoreSnapshot(snapshotId)
  assert.equal(writer.current()['dsh-ops'], undefined)
  const plan = await orc.preview({})
  assert.deepEqual(
    plan.writes.map((item) => item.path).sort(),
    ['settings/plugins/dsh-ops.json'],
  )
  await orc.restore({})
  assert.deepEqual(writer.current()['dsh-ops'], { level: 3 })
})

test('a rollback clears settings left in the mirror by writes that were queued', async () => {
  // The real sequence behind "12 items on the first restore, 10 on the second".
  // The two missing plugins were installed during the first restore but not yet
  // loaded, so writePluginConfig threw ENTRY_NOT_FOUND and their settings were
  // QUEUED — no live override ever existed. The workspace mirror still received
  // both files and the baseline recorded them. On rollback, toClear is derived
  // from readPluginConfigs(), which cannot see queued-only settings, so nothing
  // is cleared: mirror and baseline stay at the repository bytes. The next
  // preview then sees base === local === remote, declares "equal", and silently
  // drops the two paths from the restore list.
  const state = memState()
  const remote = remoteRepo()
  const writer = writerWith({ 'dsh-pet': { theme: 'dark' } })
  const orc = createOrchestrator({ transport: remote, state, writer, flags })
  await orc.ensureLocalBaseline()
  const snapshotId = (await orc.listSnapshots()).snapshots[0].id
  writer.current()['dsh-ops'] = { level: 3 }
  writer.current()['windows-mcp-bridge'] = { bridge: true }
  await orc.backup()
  remote.publish(Object.fromEntries(
    [...state.files.entries()].filter(([p]) => !p.startsWith('local/snapshots/')),
  ))
  // Simulate the fresh machine: it never had these two plugins installed, so
  // neither the writer nor the mirror nor the baseline knows about them. Only
  // the repository does. The first restore installs them but cannot apply their
  // settings until DSH reloads — exactly the "将安装的插件" section of the panel.
  for (const p of ['settings/plugins/dsh-ops.json', 'settings/plugins/windows-mcp-bridge.json']) {
    state.files.delete(p)
    delete state.get().fileHashes[p]
  }
  delete writer.current()['dsh-ops']
  delete writer.current()['windows-mcp-bridge']
  const realWrite = writer.writePluginConfig
  writer.writePluginConfig = async (id, s) => {
    if (id === 'dsh-ops' || id === 'windows-mcp-bridge') {
      const error = new Error('installed but not loaded yet')
      error.code = 'ENTRY_NOT_FOUND'
      throw error
    }
    return realWrite(id, s)
  }
  const first = await orc.restore({})
  assert.equal(first.status, 'restored')
  assert.equal(first.settingsSkipped.length, 2)
  assert.ok(state.files.has('settings/plugins/dsh-ops.json'))
  assert.ok(state.get().fileHashes['settings/plugins/dsh-ops.json'])
  await orc.restoreSnapshot(snapshotId)
  const plan = await orc.preview({})
  assert.deepEqual(
    plan.writes.map((item) => item.path).sort(),
    ['settings/plugins/dsh-ops.json', 'settings/plugins/windows-mcp-bridge.json'],
  )
})

test('a snapshot restore that cannot reach a plugin is queued, not fatal', async () => {
  const state = memState()
  const remote = remoteRepo()
  const writer = writerWith({ 'dsh-pet': { theme: 'dark' } })
  const orc = createOrchestrator({ transport: remote, state, writer, flags })
  await orc.ensureLocalBaseline()
  const snapshotId = (await orc.listSnapshots()).snapshots[0].id
  // Simulate the plugin being uninstalled: the row is gone from the writer.
  writer.writePluginConfig = async () => {
    const error = new Error('no such plugin row')
    error.code = 'ENTRY_NOT_FOUND'
    throw error
  }
  const result = await orc.restoreSnapshot(snapshotId)
  // 排队不等于生效：配置等着插件装上，插件此刻确实没有它。以前这里报
  // 'restored-snapshot'，面板于是说"已回滚"，而机器上什么都没变——那正是用户
  // 报的"每次都说成功了但一个都没回退"。排队必须是独立状态。
  assert.equal(result.status, 'snapshot-queued')
  assert.equal(result.configs, 0)
  assert.equal(result.settingsSkipped.length, 1)
  assert.equal(result.settingsSkipped[0].id, 'dsh-pet')
  assert.equal(state._pendingSettings.has('dsh-pet'), true)
})

test('old snapshots are pruned to the retention limit', async () => {
  const state = memState()
  const remote = remoteRepo()
  const orc = createOrchestrator({ transport: remote, state, writer: writerWith({ 'dsh-pet': { theme: 'dark' } }), flags })
  for (let i = 0; i < 13; i += 1) await orc.snapshot()
  assert.equal(state._snapshots.size, 10)
})

test('an empty snapshot id is rejected before it can reach the filesystem', async () => {
  const state = memState()
  const remote = remoteRepo()
  const orc = createOrchestrator({ transport: remote, state, writer: writerWith({ 'dsh-pet': { theme: 'dark' } }), flags })
  await assert.rejects(() => orc.restoreSnapshot('../../etc'), (error) => error.code === 'NOT_FOUND')
})

test('a manual backup does not create a new local snapshot', async () => {
  const state = memState()
  const remote = remoteRepo()
  const orc = createOrchestrator({ transport: remote, state, writer: writerWith({ 'dsh-pet': { theme: 'dark' } }), flags })
  await orc.ensureLocalBaseline()
  const before = await state.listSnapshots()
  assert.equal(before.length, 1) // only the baseline

  const result = await orc.backup()
  assert.equal(result.status, 'backed-up')
  assert.deepEqual(await state.listSnapshots(), before)
})

test('an automatic backup creates a new local snapshot', async () => {
  const state = memState()
  const remote = remoteRepo()
  const writer = writerWith({ 'dsh-pet': { theme: 'dark' } })
  const orc = createOrchestrator({ transport: remote, state, writer, flags })
  await orc.ensureLocalBaseline()
  const before = await state.listSnapshots()

  // 定时备份在首次同步之前不运行（见 auto-blocked 用例）：先用一次手动备份建立
  // 同步关系——这正是面板要求用户做的事——再让定时线接管。
  const manual = await orc.backup()
  assert.equal(manual.status, 'backed-up')

  // Change the content; otherwise the auto round is a no-changes and produces no snapshot.
  writer.current()['dsh-pet'] = { theme: 'dark', round: 1 }
  const result = await orc.backup(undefined, { auto: true })
  assert.equal(result.status, 'backed-up')
  const after = await state.listSnapshots()
  assert.equal(after.length, before.length + 1)
  assert.equal(state._snapshots.has(after[0]), true)
})

test('backup and restore each append one history entry', async () => {
  const state = memState()
  const writer = writerWith({ 'dsh-pet': { theme: 'light' } })
  const payload = normalizeJson({ id: 'dsh-pet', config: { theme: 'dark' } })
  const path = 'settings/plugins/dsh-pet.json'
  const files = { 'manifest.json': manifestFor({ [path]: payload }, 1) }
  files[path] = payload
  const remote = remoteRepo(files)
  remote.publish(files)
  // Distinct, strictly increasing timestamps: backup and restore each call now()
  // many times (manifest, syncId, lastSyncAt, history). Deriving the stamp from
  // a counter keeps every call unique and ordered, so the history entries sort
  // by `at` rather than the random UUID suffix.
  let clock = 0
  const orc = createOrchestrator({
    transport: remote, state, writer, flags, getPolicy: () => 'local',
    now: () => `2026-01-02T00:00:${String(++clock).padStart(2, '0')}.000Z`,
  })

  assert.deepEqual(await state.listHistory(), [])

  const backed = await orc.backup()
  assert.equal(backed.status, 'backed-up')
  let history = await state.listHistory()
  assert.equal(history.length, 1)
  assert.equal(history[0].kind, 'backup')
  assert.equal(history[0].revision, backed.revision)

  const restored = await orc.restore({})
  assert.equal(restored.status, 'restored')
  history = await state.listHistory()
  assert.equal(history.length, 2)
  assert.equal(history[0].kind, 'restore')
  assert.equal(history[0].revision, restored.revision)
  assert.equal(history[1].kind, 'backup')
})

test('listHistory returns newest first and respects the limit', async () => {
  const state = memState()
  for (let i = 1; i <= 25; i += 1) {
    await state.appendHistory('backup', i, `2026-01-01T00:00:${String(i).padStart(2, '0')}.000Z`)
  }
  // The fake, like the real state, trims on append to the default cap of 20.
  const all = await state.listHistory(25)
  assert.equal(all.length, 20)
  assert.deepEqual(all.map((h) => h.revision), Array.from({ length: 20 }, (_, i) => 25 - i))

  const limited = await state.listHistory(5)
  assert.equal(limited.length, 5)
  assert.deepEqual(limited.map((h) => h.revision), [25, 24, 23, 22, 21])
})

test('a snapshot lands in the activity history as its own kind', async () => {
  const state = memState()
  const remote = remoteRepo()
  const writer = writerWith({})
  const orc = createOrchestrator({
    transport: remote, state, writer, flags, getPolicy: () => 'local',
  })

  const snap = await orc.snapshot()
  assert.equal(snap.status, 'snapshotted')

  // 首页要回答"什么时候生成过快照"，所以快照必须自己进历史——它不联网，
  // 记的是本机当时的 revision。
  const history = await state.listHistory()
  assert.equal(history.length, 1)
  assert.equal(history[0].kind, 'snapshot')
  assert.equal(history[0].ok, true)
})

test('a rollback lands in the activity history as its own kind', async () => {
  const state = memState()
  const remote = remoteRepo()
  const writer = writerWith({ 'dsh-pet': { theme: 'dark' } })
  const orc = createOrchestrator({ transport: remote, state, writer, flags })
  await orc.ensureLocalBaseline()
  const snapshotId = (await orc.listSnapshots()).snapshots[0].id
  // 快照之后改动设置，确保回滚真的写了东西（走 restored-snapshot 分支）。
  writer.current()['dsh-pet'] = { theme: 'light' }
  const before = await state.listHistory()

  const result = await orc.restoreSnapshot(snapshotId)
  assert.equal(result.status, 'restored-snapshot')

  // 首页要回答"什么时候回滚过、成没成"，回滚必须像备份/恢复/快照一样进历史。
  const history = await state.listHistory()
  assert.equal(history.length, before.length + 1)
  assert.equal(history[0].kind, 'rollback')
  assert.equal(history[0].ok, true)
})

test('a second consecutive rollback still lands in the activity history', async () => {
  const state = memState()
  const remote = remoteRepo()
  const writer = writerWith({ 'dsh-pet': { theme: 'dark' } })
  const orc = createOrchestrator({ transport: remote, state, writer, flags })
  await orc.ensureLocalBaseline()
  const snapshotId = (await orc.listSnapshots()).snapshots[0].id
  // 连着回滚两次：第二次机器其实已经和快照一致，但用户确实点了，历史里要留一条。
  await orc.restoreSnapshot(snapshotId)
  await orc.restoreSnapshot(snapshotId)
  const history = await state.listHistory()
  assert.equal(history.length, 2)
  assert.equal(history[0].kind, 'rollback')
  assert.equal(history[1].kind, 'rollback')
  assert.equal(history[0].ok, true)
})

test('a failed action is recorded as ok:false with the error text', async () => {
  const state = memState()
  const remote = remoteRepo()
  const writer = writerWith({})
  const orc = createOrchestrator({
    transport: remote, state, writer, flags, getPolicy: () => 'local',
  })

  // 备份失败（这里用一个会拒绝的 push 触发），失败本身必须留一条记录，
  // 否则"上次备份什么时候、成没成"在时间线上会凭空少一次。
  const failing = {
    ...remote,
    commitAndPush: async () => { throw new Error('[git] GIT_FAILED: push rejected') },
  }
  const broken = createOrchestrator({
    transport: failing, state, writer, flags, getPolicy: () => 'local',
  })
  await assert.rejects(() => broken.backup())

  await orc.recordFailure('backup', '[git] GIT_FAILED: push rejected')
  const history = await state.listHistory()
  assert.equal(history.length, 1)
  assert.equal(history[0].kind, 'backup')
  assert.equal(history[0].ok, false)
  assert.equal(history[0].error, '[git] GIT_FAILED: push rejected')
})

test('automatic snapshots are pruned to getMaxSnapshots()', async () => {
  const state = memState()
  const remote = remoteRepo()
  const writer = writerWith({ 'dsh-pet': { theme: 'dark' } })
  const orc = createOrchestrator({
    transport: remote, state, writer, flags,
    getMaxSnapshots: () => 2,
  })
  for (let i = 0; i < 5; i += 1) {
    // Change the content each round; otherwise every backup after the first is
    // a no-changes and produces no snapshot at all.
    writer.current()['dsh-pet'] = { theme: 'dark', round: i }
    // Round 0 is the manual first sync (auto is blocked until one happened);
    // the rest are scheduled rounds.
    const result = await orc.backup(undefined, i === 0 ? undefined : { auto: true })
    assert.equal(result.status, 'backed-up')
  }
  assert.equal(state._snapshots.size, 2)
})

test('listPendingSettings reports the queue itself, not a sentence from startup', async () => {
  // The panel used to render a string computed once at startup. It never went
  // away on its own, so "still waiting for 1 plugin" survived the plugin being
  // installed — the only cure was restarting the app. The fix is to publish the
  // queue and let it speak for itself: install the plugin, drain the queue, and
  // the notice disappears because there is nothing left to report.
  const state = memState()
  state.putPendingSetting('dsh-pet', {
    config: { theme: 'dark' },
    reason: 'plugin is not installed on this machine',
    queuedAt: '2026-01-01T00:00:00.000Z',
    revision: 2,
  })
  const orc = createOrchestrator({ transport: remoteRepo(), state, writer: writerWith({}), flags, getPolicy: () => 'local' })

  const listed = await orc.listPendingSettings()
  assert.equal(listed.status, 'pending-settings')
  assert.deepEqual(listed.entries, [{ id: 'dsh-pet', reason: 'plugin is not installed on this machine' }])
})

test('the pending list empties as soon as the queue drains', async () => {
  const state = memState()
  state.putPendingSetting('dsh-pet', { config: { theme: 'dark' }, reason: 'missing', queuedAt: 't', revision: 1 })
  const orc = createOrchestrator({ transport: remoteRepo(), state, writer: writerWith({}), flags, getPolicy: () => 'local' })

  assert.equal((await orc.listPendingSettings()).entries.length, 1)
  await orc.applyPendingSettings()
  // Nothing is left to wait for, so the panel gets an empty list and renders nothing.
  assert.deepEqual((await orc.listPendingSettings()).entries, [])
})

test('a skill document survives backup, rollback and restore without being JSON-encoded', async () => {
  // 技能与 Agent 预设是文件原文。它们曾经在整个链路上被当成 JSON：
  // 校验按配置字段的 16 KB 上限拒绝、读回时 JSON.parse 抛语法错、写工作区时
  // 被 normalizeJson 加上引号。这条测试同时盯住这三处。
  const big = '# onemore-analyze\n' + 'y'.repeat(40000)
  const state = memState()
  const remote = remoteRepo()
  const disk = new Map([['skills/onemore/agents/onemore-analyze.md', big]])
  const dataPorts = {
    readSkills: async () => Object.fromEntries(disk),
    applySkills: async (entries) => {
      let n = 0
      for (const [path, text] of Object.entries(entries)) {
        if (!path.startsWith('skills/')) continue
        disk.set(path, text)
        n += 1
      }
      return n
    },
  }
  // Host 侧是把数据端口挂到 writer 上（`Object.assign(writer, dataPorts)`）：
  // 采集走 writer[method]，写回走 dataPorts[method]。测试必须照同样的形状接线。
  const writer = Object.assign(writerWith({ 'dsh-pet': { theme: 'dark' } }), dataPorts)
  const orc = createOrchestrator({ transport: remote, state, writer, flags, dataPorts })

  const backed = await orc.backup()
  assert.equal(backed.status, 'backed-up')
  // 工作区里存的是原文，不是 `"# onemore-analyze\n..."`。
  assert.equal(state.files.get('skills/onemore/agents/onemore-analyze.md'), big)

  // backup 只推远端，本地快照要显式取一份；用户的回滚点就是它。
  const snapshotId = (await orc.snapshot()).id
  assert.equal(typeof snapshotId, 'string')
  disk.set('skills/onemore/agents/onemore-analyze.md', '# edited')

  const rolled = await orc.restoreSnapshot(snapshotId)
  assert.equal(rolled.status, 'restored-snapshot')
  assert.equal(disk.get('skills/onemore/agents/onemore-analyze.md'), big)
  assert.equal(state.files.get('skills/onemore/agents/onemore-analyze.md'), big)

  // 回滚之后立刻恢复：仓库里的原文必须能再写回本机。
  // 仓库侧刻意写成与回滚后不同的内容，否则三方比对会判 equal 而直接跳过，
  // 这条测试就只验证了“相等时什么都不做”这一半行为。清单必须一起改，
  // 否则远端核对会按旧尺寸报 HASH_MISMATCH。
  const fromRepo = '# from repo\n' + 'z'.repeat(40000)
  const published = Object.fromEntries(
    [...state.files.entries()].filter(([p]) => !p.startsWith('local/snapshots/')),
  )
  published['skills/onemore/agents/onemore-analyze.md'] = fromRepo
  // 清单不能把自己算进条目里：它的哈希描述的是别人。
  const described = { ...published }
  delete described['manifest.json']
  published['manifest.json'] = manifestFor(described, 2)
  remote.publish(published)
  disk.set('skills/onemore/agents/onemore-analyze.md', '# edited again')
  const restored = await orc.restore({})
  assert.equal(restored.status, 'restored')
  // 写回的是原文：既没有 JSON 引号，也没有被转义的换行。
  assert.equal(disk.get('skills/onemore/agents/onemore-analyze.md'), fromRepo)
  assert.equal(state.files.get('skills/onemore/agents/onemore-analyze.md'), fromRepo)
})

test('orphan skill files in the git tree are adopted by restore even when the manifest omits them', async () => {
  // 用户实际踩到的坑：某台机器备份时本机没有 skills 目录，collectFiles() 不认领 skills/
  // 前缀，manifest 的 skills 段变成 0；可 git 树里还留着上一版写下的技能文件。恢复只按
  // manifest 列路径写，那些技能永远回不到本机，备份也永远不重新登记——成了僵尸数据。
  const state = memState()
  const remote = remoteRepo()
  const orphanPath = 'skills/find-skills/SKILL.md'
  const orphanText = '# find-skills\n' + 'a'.repeat(200)
  const listedPath = 'settings/shared.json'
  const listedText = '{"theme":"dark"}\n'
  // 仓库里只有一份"正常"清单条目；孤儿技能不在 manifest 里，但 git 树里有。
  remote.publish({
    'manifest.json': manifestFor({ [listedPath]: listedText }, 1),
    [listedPath]: listedText,
    [orphanPath]: orphanText,
  })
  remote.treePaths = async () => Array.from(remote.files.keys())
  // 本机还没有 skills 目录：这正是 readTree() 返回 undefined 的条件。
  const disk = new Map()
  const dataPorts = {
    readSkills: async () => Object.fromEntries(disk),
    applySkills: async (entries) => {
      let n = 0
      for (const [path, text] of Object.entries(entries)) {
        if (!path.startsWith('skills/')) continue
        disk.set(path, text)
        n += 1
      }
      return n
    },
  }
  const writer = Object.assign(writerWith({}), dataPorts)
  const orc = createOrchestrator({ transport: remote, state, writer, flags, dataPorts })

  // 预览必须把孤儿列进 writes，否则"预览没列却写了"会让用户失去信任。
  const preview = await orc.preview({})
  assert.equal(preview.status, 'preview')
  assert.ok(preview.writes.some((item) => item.path === orphanPath), 'preview must list the orphan')
  assert.ok(preview.orphans.includes(orphanPath), 'preview must label it as adopted from the git tree')

  const restored = await orc.restore({})
  assert.equal(restored.status, 'restored')
  assert.equal(restored.orphansRestored, 1, 'restore reports the orphan it adopted')
  assert.equal(disk.get(orphanPath), orphanText, 'orphan content is written back verbatim')
  assert.equal(state.files.get(orphanPath), orphanText, 'orphan enters the baseline so the next backup re-registers it')

  // manifest 故意仍未列这个孤儿（这正是历史遗留的情形）。下一次备份必须按本机
  // 现在已有的 skills 目录重新认领它，写进新的 manifest——这才是"重新登记"。
  // 这里用一个采集端口把孤儿再次交回备份，断言它出现在工作区与清单中。
  const backed = await orc.backup()
  assert.equal(backed.status, 'backed-up')
  const nextManifest = JSON.parse(state.files.get('manifest.json'))
  assert.ok(nextManifest.entries.some((e) => e.path === orphanPath), 'backup re-registers the orphan into the manifest')

  // 安全网：孤儿也过 validateText。内容里塞进私钥块时必须被拒收，绝不写回本机。
  const badRemote = remoteRepo()
  const badPath = 'skills/leaky/SKILL.md'
  const badText = '-----BEGIN RSA PRIVATE KEY-----\nsecret\n-----END RSA PRIVATE KEY-----\n'
  badRemote.publish({
    'manifest.json': manifestFor({ [listedPath]: listedText }, 1),
    [listedPath]: listedText,
    [badPath]: badText,
  })
  badRemote.treePaths = async () => Array.from(badRemote.files.keys())
  const badDisk = new Map()
  const badPorts = {
    readSkills: async () => Object.fromEntries(badDisk),
    applySkills: async (entries) => {
      for (const [path, text] of Object.entries(entries)) {
        if (path.startsWith('skills/')) badDisk.set(path, text)
      }
      return 1
    },
  }
  const badOrc = createOrchestrator({
    transport: badRemote,
    state: memState(),
    writer: Object.assign(writerWith({}), badPorts),
    flags,
    dataPorts: badPorts,
  })
  await badOrc.restore({})
  assert.equal(badDisk.has(badPath), false, 'a secret-bearing orphan must never be written back')
})

test('plugin private config travels through a backup and comes back on another machine', async () => {
  // dsh-pet 这类插件把自己的设置写在 DSH_HOME 下的私有 JSONC 里，既不在配置编辑器
  // 的 override 行、也不在 settings 服务的 namespace 里。白名单类别就是为它们准备的：
  // 备份时按路径收进 plugin-data/，恢复时再写回同一路径。
  const state = memState()
  const remote = remoteRepo()
  const disk = new Map([
    ['dsh-pet/main-config.jsonc', '{\n  "voiceName": "edge/zh-CN-XiaoyiNeural",\n  "physics": { "gravity": 1400 }\n}\n'],
  ])
  const dataPorts = {
    readPluginData: async () => {
      const out = {}
      for (const [rel, text] of disk) out[`plugin-data/${rel}`] = text
      return out
    },
    applyPluginData: async (entries) => {
      let n = 0
      for (const [path, text] of Object.entries(entries)) {
        if (!path.startsWith('plugin-data/')) continue
        disk.set(path.slice('plugin-data/'.length), text)
        n += 1
      }
      return n
    },
  }
  const writer = Object.assign(writerWith({}), dataPorts)
  const orc = createOrchestrator({ transport: remote, state, writer, flags, dataPorts })

  const backed = await orc.backup()
  assert.equal(backed.status, 'backed-up')
  assert.equal(state.files.has('plugin-data/dsh-pet/main-config.jsonc'), true)
  const manifest = JSON.parse(state.files.get('manifest.json'))
  const entry = manifest.entries.find((e) => e.path === 'plugin-data/dsh-pet/main-config.jsonc')
  assert.equal(entry.kind, 'pluginData')

  // 另一台机器：同一个仓库，本机没有这个文件。
  const other = memState()
  const otherDisk = new Map()
  const otherPorts = {
    readPluginData: async () => ({}),
    applyPluginData: async (entries) => {
      let n = 0
      for (const [path, text] of Object.entries(entries)) {
        if (!path.startsWith('plugin-data/')) continue
        otherDisk.set(path.slice('plugin-data/'.length), text)
        n += 1
      }
      return n
    },
  }
  const published = Object.fromEntries(
    [...state.files.entries()].filter(([p]) => !p.startsWith('local/snapshots/')),
  )
  const remote2 = remoteRepo(published)
  remote2.publish(published)
  const otherOrc = createOrchestrator({
    transport: remote2,
    state: other,
    writer: Object.assign(writerWith({}), otherPorts),
    flags,
    dataPorts: otherPorts,
  })
  const restored = await otherOrc.restore({})
  assert.equal(restored.status, 'restored')
  assert.equal(otherDisk.get('dsh-pet/main-config.jsonc'), disk.get('dsh-pet/main-config.jsonc'))
})

test('restore with equal workspace hashes still writes data categories and advances revision', async () => {
  // 三方哈希相等（manifest rev=2 + 本机镜像同哈希）时 toApply 为空。但插件私有配置
  // 不在工作区哈希里，用户直接改过本机文件时仍要把仓库那份写回；state.revision
  // 也必须推进，否则下次预览仍判成同一版、反复 no-changes。这条曾漏掉两件事。
  const pluginPath = 'plugin-data/dsh-pet/main-config.jsonc'
  const text = '{\n  "voiceName": "edge/zh-CN-XiaoyiNeural"\n}\n'
  const state = memState()
  state.files.set(pluginPath, text)
  await state.set({ revision: 1, fileHashes: { [pluginPath]: sha256(text) } })

  const files = { [pluginPath]: text }
  files['manifest.json'] = manifestFor(files, 2)
  const remote = remoteRepo(files)
  remote.publish(files)

  let appliedPluginData = 0
  const dataPorts = {
    applyPluginData: async (entries) => {
      appliedPluginData += Object.keys(entries).filter((p) => p.startsWith('plugin-data/')).length
      return appliedPluginData
    },
  }
  const orc = createOrchestrator({ transport: remote, state, writer: writerWith({}), flags, dataPorts })

  const restored = await orc.restore({})
  // 数据类真的写回了，就不能再报"无变化"——那会让用户以为本机私有配置没被动过。
  assert.equal(restored.status, 'restored')
  assert.equal(appliedPluginData, 1, 'data categories must still be applied when workspace hashes match')
  assert.equal(state.get().revision, 2, 'revision must advance so the next preview is not the same version')
})

test('a pending entry with no reason still lists, and the panel does not have to invent one', async () => {
  // Older queue records may predate the reason field. They must still be visible:
  // a setting that silently waits forever is the failure mode we are fixing.
  const state = memState()
  state.putPendingSetting('legacy', { config: { a: 1 }, queuedAt: 't', revision: 1 })
  const orc = createOrchestrator({ transport: remoteRepo(), state, writer: writerWith({}), flags, getPolicy: () => 'local' })

  const listed = await orc.listPendingSettings()
  assert.deepEqual(listed.entries, [{ id: 'legacy', reason: null }])
})

test('discarding a queued setting removes it, so the "still waiting" notice can end', async () => {
  // The queue used to have exactly one exit: the plugin shows up and the config
  // lands. If the user never installs that plugin, the list never drains and the
  // panel keeps saying "still waiting". Discarding is that second exit.
  const state = memState()
  state.putPendingSetting('dsh-pet', { config: { theme: 'dark' }, reason: 'missing', queuedAt: 't', revision: 1 })
  const orc = createOrchestrator({ transport: remoteRepo(), state, writer: writerWith({}), flags, getPolicy: () => 'local' })

  assert.equal((await orc.listPendingSettings()).entries.length, 1)
  const dropped = await orc.discardPendingSetting('dsh-pet')
  assert.equal(dropped.discarded, true)
  assert.equal(state._pendingSettings.has('dsh-pet'), false)
  assert.deepEqual((await orc.listPendingSettings()).entries, [])
})

test('discarding an unknown or empty id never claims to have removed something', async () => {
  const state = memState()
  const orc = createOrchestrator({ transport: remoteRepo(), state, writer: writerWith({}), flags, getPolicy: () => 'local' })

  // Nothing there: report it honestly instead of a fake success.
  const missing = await orc.discardPendingSetting('never-queued')
  assert.equal(missing.discarded, false)

  // Empty is a malformed request, not a no-op: guards against a panel bug
  // silently reporting "discarded" while deleting nothing.
  await assert.rejects(() => orc.discardPendingSetting(''), (e) => e.code === 'MISSING_PLUGIN_ID')
})

test('a restore killed mid-flight can still put the enable switches back', async () => {
  // The crash path: the process died between writeJournal and the end of the
  // restore, so no catch handler ever ran and only the journal row survived.
  // The panel then reads listPending() on the next start and offers a rollback.
  const state = memState()
  const path = 'settings/plugins/dsh-pet.json'
  const syncId = 'crashed-restore'
  await state.writeRollback(syncId, {
    kind: 'restore',
    data: {
      plugins: { 'dsh-pet': { theme: 'light' } },
      installed: [],
      connections: [],
      enabled: { bundles: [{ name: 'b1', enabled: false }], plugins: [{ id: 'p1', enabled: false }] },
    },
  })
  await state.writeJournal(syncId, [path])

  // A fresh process. The crash left the switches exactly as the restore set
  // them (on), while the snapshot remembers they were off.
  const writer = writerWith({ 'dsh-pet': { theme: 'dark' } })
  writer.listEnabledState = async () => ({ bundles: [{ name: 'b1', enabled: true }], plugins: [{ id: 'p1', enabled: true }] })
  const orc = createOrchestrator({ transport: remoteRepo(), state, writer, flags, getPolicy: () => 'local' })

  assert.deepEqual(await orc.listPending(), [syncId])
  const result = await orc.rollbackPending(syncId)
  assert.equal(result.status, 'rolled-back')

  // Config went back...
  assert.deepEqual(writer.calls.find((c) => c[0] === 'settings'), ['settings', 'dsh-pet', { theme: 'light' }])
  // ...and so did the switches. Without the captured state the journal could
  // undo the config but leave the plugin disabled and still call it rolled back.
  assert.deepEqual(writer.calls.filter((c) => c[0] === 'bundle'), [['bundle', 'b1', false]])
  assert.deepEqual(writer.calls.filter((c) => c[0] === 'plugin'), [['plugin', 'p1', false]])

  // It stops being offered, so the panel stops asking.
  assert.deepEqual(await orc.listPending(), [])
})

test('a restore records the enable switches in its rollback snapshot', async () => {
  // The crash test above only proves the reader; this proves the writer. If the
  // snapshot never carried the switches, rollbackPending would silently have
  // nothing to restore.
  const state = memState()
  const path = 'settings/plugins/dsh-pet.json'
  const payload = normalizeJson({ id: 'dsh-pet', config: { theme: 'dark' } })
  const base = remoteRepo()
  base.publish({ 'manifest.json': manifestFor({ [path]: payload }, 2), [path]: payload })
  const writer = writerWith({})
  writer.listEnabledState = async () => ({ bundles: [{ name: 'b1', enabled: false }], plugins: [] })
  writer.writePluginConfig = async () => { throw new SyncError('writer', 'APPLY_FAILED', 'boom') }
  const orc = createOrchestrator({ transport: base, state, writer, flags, getPolicy: () => 'local' })

  await assert.rejects(() => orc.restore({ defaultChoice: 'cloud' }))
  const records = [...state._tables.rollback.entries()]
  assert.equal(records.length, 1, 'the failed restore must leave its snapshot behind for the undo')
  assert.deepEqual(records[0][1].payload.enabled, { bundles: [{ name: 'b1', enabled: false }], plugins: [] })
})

test('an old rollback snapshot without enable switches still rolls back', async () => {
  // Snapshots written by earlier versions have no `enabled`. Inventing switches
  // for them would turn "nothing was recorded" into "turn this plugin off".
  const state = memState()
  const syncId = 'legacy-restore'
  await state.writeRollback(syncId, { kind: 'restore', data: { plugins: {}, installed: [], connections: [] } })
  await state.writeJournal(syncId, [])
  const writer = writerWith({})
  const orc = createOrchestrator({ transport: remoteRepo(), state, writer, flags, getPolicy: () => 'local' })

  const result = await orc.rollbackPending(syncId)
  assert.equal(result.status, 'rolled-back')
  assert.deepEqual(writer.calls, [])
})

test('rollbackPending never redoes a journal that already finished', async () => {
  // A finished journal is history, not work. Answering its status instead of
  // running the undo again keeps a stray click from reverting a good restore.
  const state = memState()
  await state.writeJournal('finished-one', ['settings/plugins/dsh-pet.json'])
  await state.updateJournal('finished-one', { status: 'done' })
  const writer = writerWith({})
  const orc = createOrchestrator({ transport: remoteRepo(), state, writer, flags, getPolicy: () => 'local' })

  assert.deepEqual(await orc.listPending(), [], 'only interrupted journals are offered')
  assert.equal((await orc.rollbackPending('finished-one')).status, 'done')
  assert.deepEqual(writer.calls, [])
})

test('a conflict diff shows every changed line, not a truncated excerpt', async () => {
  // The conflict dialog is the only place the user can read what actually differs.
  // A 200-line cap used to hide the tail of a long file — the user could not decide
  // which side to keep. Every line must come back.
  const state = memState()
  const path = 'skills/demo/SKILL.md'
  const localLines = Array.from({ length: 300 }, (_, i) => `local line ${i + 1}`)
  const remoteLines = Array.from({ length: 300 }, (_, i) => `remote line ${i + 1}`)
  const localText = `${localLines.join('\n')}\n`
  const remoteText = `${remoteLines.join('\n')}\n`
  state.files.set(path, localText)
  await state.set({ fileHashes: { [path]: sha256('base\n') } })
  const files = { 'manifest.json': manifestFor({ [path]: remoteText }, 2) }
  files[path] = remoteText
  const remote = remoteRepo(files)
  remote.publish(files)
  const orc = createOrchestrator({ transport: remote, state, writer: writerWith({}), flags, getPolicy: () => 'user' })

  const result = await orc.restore({})
  assert.equal(result.status, 'needs-conflict-choice')
  assert.equal(result.conflictDetails.length, 1)
  const detail = result.conflictDetails[0]
  assert.equal(detail.truncated, false, 'no truncation even past the old 200-line cap')
  const lines = detail.hunks.flatMap((hunk) => hunk.lines)
  assert.equal(lines.filter((line) => line.op === '-').length, 300)
  assert.equal(lines.filter((line) => line.op === '+').length, 300)
  assert.ok(lines.some((line) => line.op === '-' && line.text === 'local line 300'))
  assert.ok(lines.some((line) => line.op === '+' && line.text === 'remote line 300'))
})

test('every conflicting path gets a detail, even past a dozen', async () => {
  // 12 was the old cap; with that many conflicts the rest had no diff at all and
  // the user had to choose blind. All conflicts must carry their differences.
  const state = memState()
  const paths = Array.from({ length: 15 }, (_, i) => `settings/plugins/plugin-${i}.json`)
  const files = {}
  const remoteFiles = {}
  for (const path of paths) {
    const local = normalizeJson({ id: path, config: { side: 'local' } })
    const remote = normalizeJson({ id: path, config: { side: 'remote' } })
    state.files.set(path, local)
    files[path] = remote
    remoteFiles[path] = sha256(normalizeJson({ id: path, config: { side: 'base' } }))
  }
  await state.set({ fileHashes: remoteFiles })
  files['manifest.json'] = manifestFor(Object.fromEntries(paths.map((p) => [p, files[p]])), 3)
  const remote = remoteRepo(files)
  remote.publish(files)
  const orc = createOrchestrator({ transport: remote, state, writer: writerWith({}), flags, getPolicy: () => 'user' })

  const result = await orc.restore({})
  assert.equal(result.status, 'needs-conflict-choice')
  assert.equal(result.conflicts.length, 15)
  assert.equal(result.conflictDetails.length, 15, 'no path is left without a diff')
  for (const detail of result.conflictDetails) {
    assert.equal(detail.oversized, undefined)
    const lines = detail.hunks.flatMap((hunk) => hunk.lines)
    assert.ok(lines.some((line) => line.op === '-' && line.text.includes('local')))
    assert.ok(lines.some((line) => line.op === '+' && line.text.includes('remote')))
  }
})

test('closing the conflict dialog records a failed restore and writes nothing', async () => {
  // Cancelling is a real outcome: the activity timeline must show a failed
  // restore, but nothing on disk may change — the conflict stage never wrote.
  const state = memState()
  const path = 'skills/demo/SKILL.md'
  const localText = 'local\n'
  state.files.set(path, localText)
  await state.set({ fileHashes: { [path]: sha256('base\n') } })
  const files = { 'manifest.json': manifestFor({ [path]: 'remote\n' }, 2) }
  files[path] = 'remote\n'
  const remote = remoteRepo(files)
  remote.publish(files)
  const writer = writerWith({})
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'user' })

  const before = await orc.restore({})
  assert.equal(before.status, 'needs-conflict-choice')
  assert.equal(state.files.get(path), localText)
  assert.deepEqual(writer.calls, [])

  const cancelled = await orc.cancelRestore()
  assert.equal(cancelled.status, 'restore-cancelled')
  const history = await orc.listHistory()
  const failed = history.entries.filter((entry) => entry.kind === 'restore' && entry.ok === false)
  assert.equal(failed.length, 1, 'the cancel is recorded as a failed restore')
  assert.match(failed[0].error, /user closed the conflict dialog/)
  assert.equal(state.files.get(path), localText, 'cancel touched no file')
  assert.deepEqual(writer.calls, [], 'cancel installed or wrote nothing')
})

test('scheduled restore under local-first still applies non-conflicting remote changes', async () => {
  // 「本机优先」只能裁决冲突项。以前 `plugins/` 下的路径会被整层改成 keep-local，
  // 于是定时恢复在 local 策略下永远什么都不写，只在活动里留一条记录。
  // 这里远端改了一个本机没动过的文件（remote-changed）——它必须照常应用。
  const state = memState()
  const writer = writerWith({})
  const enabledPath = `plugins/${MACHINE}.json`
  const localEnabled = normalizeJson({ bundles: [{ name: 'b1', enabled: true }], plugins: [] })
  const remoteEnabled = normalizeJson({ bundles: [{ name: 'b1', enabled: false }], plugins: [] })
  const conflictPath = 'settings/plugins/dsh-pet.json'
  const localPet = normalizeJson({ id: 'dsh-pet', config: { theme: 'local' } })
  const remotePet = normalizeJson({ id: 'dsh-pet', config: { theme: 'remote' } })

  state.files.set(enabledPath, localEnabled)
  state.files.set(conflictPath, localPet)
  await state.set({
    fileHashes: {
      [enabledPath]: sha256(localEnabled), // 本机没动过 → remote-changed
      [conflictPath]: sha256(normalizeJson({ id: 'dsh-pet', config: { theme: 'base' } })), // 双方都改过 → conflict
    },
  })

  const files = {
    'manifest.json': manifestFor({ [enabledPath]: remoteEnabled, [conflictPath]: remotePet }, 5),
    [enabledPath]: remoteEnabled,
    [conflictPath]: remotePet,
  }
  const remote = remoteRepo(files)
  remote.publish(files)
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })

  const result = await orc.restore(undefined, { auto: true })
  assert.equal(result.status, 'restored')
  assert.equal(state.files.get(enabledPath), remoteEnabled, 'remote-changed file is applied under local policy')
  assert.equal(state.files.get(conflictPath), localPet, 'a genuine conflict keeps the local side')
})

test('an unattended restore still runs after a snapshot rollback moved the baseline back', async () => {
  // 用户报的现象：回滚过快照之后，定时恢复"没有任何反应"。
  // 定时恢复认 lastRestoredHead 提前退出。回滚把工作区退回旧版本时必须清掉
  // 它，否则 HEAD 没变，定时恢复会永远判成 up-to-date、一个字节都不恢复。
  // 清掉之后下一次定时恢复要重新把仓库那一版写回来。
  const state = memState()
  const enabledPath = 'settings/plugins/dsh-pet.json'
  const oldEnabled = normalizeJson({ id: 'dsh-pet', config: { theme: 'dark' } })
  const files = { [enabledPath]: oldEnabled, 'manifest.json': manifestFor({ [enabledPath]: oldEnabled }, 3) }
  const remote = remoteRepo(files)
  remote.publish(files)
  const writer = writerWith({ 'dsh-pet': { theme: 'dark' } })
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })

  const first = await orc.restore(undefined, { auto: true })
  assert.equal(first.status, 'restored')
  assert.equal(state.get().lastRestoredHead, remote.head(), '恢复成功要记下远端版本')

  // 先留一份本机快照，再回滚到它：只改基线和工作区，remoteHeadSha 一动不动。
  await orc.snapshot()
  const snapshotId = (await orc.listSnapshots()).snapshots[0].id
  writer.current()['dsh-pet'] = { theme: 'light' }
  await orc.restoreSnapshot(snapshotId)
  assert.equal(state.get().lastRestoredHead, null, '回滚要清掉 lastRestoredHead，让定时恢复能重新执行')
  assert.notEqual(state.get().remoteHeadSha, null, '回滚不能把 remoteHeadSha 清成 null——那是「从未推送」的语义，会让备份误覆盖远端')

  // 此时 HEAD 标记已被回滚清掉：定时恢复必须重新动手。
  const second = await orc.restore(undefined, { auto: true })
  assert.notEqual(second.status, 'up-to-date', '回滚之后定时恢复不能被提前退出挡掉')
  assert.equal(writer.current()['dsh-pet'].theme, 'dark', '仓库那一版被重新写回')
})

test('an unattended restore picks up a real remote change that advances the HEAD', async () => {
  // 远端真的改了内容时（其他机器推了新提交），HEAD 一定会前进。判据认 HEAD，
  // 就能检测到这种变化并重新恢复——这正是"版本落后才同步"的语义。
  const state = memState()
  const enabledPath = 'settings/plugins/dsh-pet.json'
  const oldEnabled = normalizeJson({ id: 'dsh-pet', config: { theme: 'dark' } })
  const newEnabled = normalizeJson({ id: 'dsh-pet', config: { theme: 'light' } })
  const oldFiles = { [enabledPath]: oldEnabled, 'manifest.json': manifestFor({ [enabledPath]: oldEnabled }, 3) }
  const remote = remoteRepo(oldFiles)
  remote.publish(oldFiles)
  const writer = writerWith({ 'dsh-pet': { theme: 'dark' } })
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })

  await orc.restore(undefined, { auto: true })
  const headBefore = state.get().remoteHeadSha
  assert.equal(headBefore, remote.head())

  // 其他机器推了新提交：内容变了，HEAD 也前进了。
  remote.publish({ [enabledPath]: newEnabled, 'manifest.json': manifestFor({ [enabledPath]: newEnabled }, 4) })
  await remote.commitAndPush([enabledPath, 'manifest.json'], 'settings-sync: new revision')
  assert.notEqual(remote.head(), headBefore, '前提：HEAD 前进了')

  const again = await orc.restore(undefined, { auto: true })
  assert.notEqual(again.status, 'up-to-date', 'HEAD 前进了就不能判成已是最新')
  assert.equal(writer.current()['dsh-pet'].theme, 'light', '新内容被写回')
})

test('an unattended restore does nothing at all when the remote head is the one we already synced', async () => {
  // 定时恢复以前每轮都 fetch + 读清单 + 逐文件算哈希，哪怕本机早就同步到同一个
  // HEAD：白跑一趟，还照记一条恢复历史，看起来像"又恢复了一次"。
  // 现在先比 HEAD，没落后就直接说 up-to-date，一个字节都不碰。
  const state = memState()
  const enabledPath = 'settings/plugins/dsh-pet.json'
  const remoteEnabled = normalizeJson({ id: 'dsh-pet', config: { theme: 'dark' } })
  const files = { [enabledPath]: remoteEnabled, 'manifest.json': manifestFor({ [enabledPath]: remoteEnabled }, 3) }
  const remote = remoteRepo(files)
  remote.publish(files)
  const writer = writerWith()
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'prompt' })

  const first = await orc.restore(undefined, { auto: true })
  assert.equal(first.status, 'restored')
  assert.equal(state.get().remoteHeadSha, remote.head())

  const historyBefore = await orc.listHistory()
  const second = await orc.restore(undefined, { auto: true })
  assert.equal(second.status, 'up-to-date', '已同步到同一个 HEAD 时不该再跑一遍')
  assert.equal(second.remoteHead, remote.head())
  const historyAfter = await orc.listHistory()
  assert.equal(historyAfter.entries.length, historyBefore.entries.length, '提前退出不该写一条恢复历史')
})

test('a manual restore still runs even when the remote head matches the baseline', async () => {
  // 提前退出只给无人值守的那条线。用户手点恢复，是想让本机再对齐一次仓库，
  // 不能因为"版本没变"就把他的请求吞掉。
  const state = memState()
  const enabledPath = 'settings/plugins/dsh-pet.json'
  const remoteEnabled = normalizeJson({ id: 'dsh-pet', config: { theme: 'dark' } })
  const files = { [enabledPath]: remoteEnabled, 'manifest.json': manifestFor({ [enabledPath]: remoteEnabled }, 3) }
  const remote = remoteRepo(files)
  remote.publish(files)
  const writer = writerWith()
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'prompt' })

  await orc.restore(undefined, { auto: true })
  const again = await orc.restore()
  assert.notEqual(again.status, 'up-to-date', '手动恢复不能被提前退出挡掉')
})

test('a repeat unattended restore stays up-to-date when the manifest holds paths never written to the workspace', async () => {
  // 回归：mcp/connections.json 这类路径在恢复时走连接器端口，不写工作区；inventory.json
  // 被 writablePaths 明确排除。于是 localFileHashes() 回读不到它们，基线少了这几个键。
  // 下一次定时恢复做内容比对时，manifest 的路径数 > 基线路径数，remoteContentMatches
  // 永远判不一致 -> 每 2 分钟重复恢复同一个版本、记一条历史。基线必须按远端哈希补齐
  // 这些"不落盘"的路径，内容比对才会命中并短路。
  const state = memState()
  const enabledPath = 'settings/plugins/dsh-pet.json'
  const remoteEnabled = normalizeJson({ id: 'dsh-pet', config: { theme: 'dark' } })
  const connectionsPath = 'mcp/connections.json'
  const remoteConnections = normalizeJson({ connections: [] })
  const files = {
    [enabledPath]: remoteEnabled,
    [connectionsPath]: remoteConnections,
    'manifest.json': manifestFor({ [enabledPath]: remoteEnabled, [connectionsPath]: remoteConnections }, 3),
  }
  const remote = remoteRepo(files)
  remote.publish(files)
  const writer = writerWith({ 'dsh-pet': { theme: 'dark' } })
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })

  const first = await orc.restore(undefined, { auto: true })
  assert.equal(first.status, 'restored')
  // 关键断言：基线必须含 mcp/connections.json，即使它没被写进工作区。
  assert.equal(
    state.get().fileHashes[connectionsPath],
    sha256(remoteConnections),
    '未写入工作区的特殊路径也要按远端哈希进基线',
  )

  const historyBefore = await orc.listHistory()
  const second = await orc.restore(undefined, { auto: true })
  assert.equal(second.status, 'up-to-date', '第二次定时恢复必须短路，不再重复恢复')
  const historyAfter = await orc.listHistory()
  assert.equal(historyAfter.entries.length, historyBefore.entries.length, '短路不该再记一条恢复历史')
})

test('local-first with a kept-local conflict stops repeating after one restore', async () => {
  // 用户报的现象：本机优先策略下，冲突路径故意保留本机值，工作区字节永远不等于
  // 远端。若提前退出按内容比对，就永远命中不了"已同步"——每 2 分钟重复恢复同一
  // 版本、每轮记一条历史。判据认 HEAD 才对：恢复过这个版本就不再重复。
  const state = memState()
  const conflictPath = 'settings/plugins/dsh-pet.json'
  const localPet = normalizeJson({ id: 'dsh-pet', config: { theme: 'local' } })
  const remotePet = normalizeJson({ id: 'dsh-pet', config: { theme: 'remote' } })
  // 三方都不同（base=base、local=local、remote=remote）才是真冲突，本机优先保留本机。
  const basePet = normalizeJson({ id: 'dsh-pet', config: { theme: 'base' } })
  await state.set({
    fileHashes: { [conflictPath]: sha256(basePet) },
  })
  state.files.set(conflictPath, localPet)
  const writer = writerWith({ 'dsh-pet': { theme: 'local' } })
  const files = {
    [conflictPath]: remotePet,
    'manifest.json': manifestFor({ [conflictPath]: remotePet }, 15),
  }
  const remote = remoteRepo(files)
  remote.publish(files)
  const orc = createOrchestrator({ transport: remote, state, writer, flags, getPolicy: () => 'local' })

  const first = await orc.restore(undefined, { auto: true })
  assert.equal(state.files.get(conflictPath), localPet, '本机优先保留了本机那份，内容与远端仍然不同')
  assert.equal(state.get().lastRestoredHead, remote.head(), '恢复过这一版后 HEAD 已记进基线')

  const historyBefore = await orc.listHistory()
  // 内容依旧不等——但 HEAD 已经是这一版，必须短路。
  const second = await orc.restore(undefined, { auto: true })
  assert.equal(second.status, 'up-to-date', '内容虽不同，但同一版本不该重复恢复')
  const historyAfter = await orc.listHistory()
  assert.equal(historyAfter.entries.length, historyBefore.entries.length, '重复恢复不该再记历史')
})
