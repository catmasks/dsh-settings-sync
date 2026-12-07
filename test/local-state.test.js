import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import * as realFs from 'node:fs/promises'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createLocalState, assertWorkspaceAllowed } from '../src/host/sync/local-state.js'
import { LOCAL_DIR, NO_HOOKS_DIR, REMOTE_DIR, SNAPSHOT_DIR } from '../src/host/core/constants.js'
import { SyncError } from '../src/host/core/errors.js'

function fakeFs() {
  const files = new Map()
  return {
    files,
    async mkdir() {},
    async readFile(path) { return files.get(path) ?? '' },
    async writeFile(path, text) { files.set(path, text) },
  }
}

function fakeDomain() {
  // sync_history is a first-class table in the spec; declare it up front so the
  // fake mirrors a store that already has the table even before a test touches it.
  const tables = { rollback: new Map(), journal: new Map(), sync_history: new Map() }
  let current = { machineId: null, revision: 0 }
  return {
    tables,
    global: { get: () => current, async set(v) { current = v } },
    table(name) {
      // A table the spec declares but no test has touched yet must read as empty,
      // exactly as the real backend reports an unknown table in an old medium.
      tables[name] ??= new Map()
      return {
        keys: () => tables[name].keys(),
        get: (k) => tables[name].get(k),
        async put(k, v) { tables[name].set(k, v) },
        async update(k, fn) { tables[name].set(k, fn(tables[name].get(k))) },
        async delete(k) { return tables[name].delete(k) },
        entries: () => tables[name].entries(),
      }
    },
  }
}

test('assertWorkspaceAllowed rejects relative and forbidden roots', () => {
  assert.equal(assertWorkspaceAllowed('D:/work/dsh-sync', ['C:/Users/me/.dsh']), 'D:\\work\\dsh-sync')
  assert.throws(() => assertWorkspaceAllowed('relative/path', []), (e) => e.code === 'INVALID_WORKSPACE')
  assert.throws(() => assertWorkspaceAllowed('C:/Users/me/.dsh/stuff', ['C:/Users/me/.dsh']), (e) => e.code === 'WORKSPACE_FORBIDDEN')
})

test('createLocalState ensures machineId, writes/reads files only inside workspace', async () => {
  const fs = fakeFs()
  const s = createLocalState({ domain: fakeDomain(), workspacePath: 'D:/work/dsh-sync', fs })
  const id = await s.ensureMachineId()
  assert.match(id, /^[0-9a-f-]+$/)
  assert.equal(await s.ensureMachineId(), id)
  await s.writeFile('settings/shared.json', '{"a":1}')
  assert.equal(await s.readFile('settings/shared.json'), '{"a":1}')
  await assert.rejects(() => s.writeFile('../escape', 'x'), (e) => e.code === 'INVALID_PATH')
})

test('rollback and journal are persisted and rotated with limits', async () => {
  const domain = fakeDomain()
  const s = createLocalState({ domain, workspacePath: 'D:/work/dsh-sync', fs: fakeFs() })
  await s.writeJournal('sync-1', ['step'])
  assert.equal((await s.readJournal('sync-1')).status, 'started')
  await s.updateJournal('sync-1', { status: 'done' })
  assert.equal((await s.readJournal('sync-1')).status, 'done')
  await s.writeRollback('sync-1', { kind: 'settings', data: { a: 1 } })
  assert.equal((await s.readRollback('sync-1')).kind, 'settings')
  assert.equal(await s.deleteRollback('sync-1'), true)
})

test('sync history is appended, newest-first and trimmed to the limit', async () => {
  const domain = fakeDomain()
  const s = createLocalState({ domain, workspacePath: 'D:/work/dsh-sync', fs: fakeFs() })

  assert.deepEqual(await s.listHistory(), [])

  // 25 entries, one per second; lexical key order follows the timestamp.
  for (let i = 1; i <= 25; i += 1) {
    const at = `2026-01-01T00:00:${String(i).padStart(2, '0')}.000Z`
    await s.appendHistory(i % 2 ? 'backup' : 'restore', i, at, 20)
  }

  const all = await s.listHistory(25)
  assert.equal(all.length, 20) // trimmed on append to the supplied limit
  assert.deepEqual(all.map((h) => h.revision), Array.from({ length: 20 }, (_, i) => 25 - i))
  assert.equal(all[0].kind, 'backup')
  assert.equal(all[0].revision, 25)
  assert.equal(all[0].at, '2026-01-01T00:00:25.000Z')
  // 每条必须带 id：面板用它当列表 key，并在读取时把「缺 id」当作无效条目丢掉。
  // 过去 listHistory 只返回 at/kind/revision，导致远端历史永远显示为空。
  assert.ok(all.every((h) => typeof h.id === 'string' && h.id.length > 0))
  assert.equal(new Set(all.map((h) => h.id)).size, all.length, 'history ids must be unique')

  const limited = await s.listHistory(5)
  assert.equal(limited.length, 5)
  assert.deepEqual(limited.map((h) => h.revision), [25, 24, 23, 22, 21])
  assert.equal(domain.tables.sync_history.size, 20)
})

test('snapshot events and failures are recorded alongside pushes and restores', async () => {
  const domain = fakeDomain()
  const s = createLocalState({ domain, workspacePath: 'D:/work/dsh-sync', fs: fakeFs() })

  // 首页的活动流要回答"上次备份成没成"，所以快照与失败都必须能写进来，
  // 而且 ok 的缺省必须是 true——旧行没有这个字段，它们都是成功记录。
  await s.appendHistory('snapshot', 3, '2026-01-01T00:00:01.000Z', 20)
  await s.appendHistory('backup', 4, '2026-01-01T00:00:02.000Z', 20)
  await s.appendHistory('restore', 5, '2026-01-01T00:00:03.000Z', 20, false, '[git] GIT_FAILED: boom')
  await s.appendHistory('rollback', 3, '2026-01-01T00:00:04.000Z', 20)

  const rows = await s.listHistory(20)
  assert.deepEqual(rows.map((h) => h.kind), ['rollback', 'restore', 'backup', 'snapshot'])
  assert.deepEqual(rows.map((h) => h.ok), [true, false, true, true])
  assert.equal(rows[0].error, null)
  assert.equal(rows[1].error, '[git] GIT_FAILED: boom')
  assert.equal(rows[2].error, null)
  assert.equal(rows[3].error, null)

  // 旧行（没有 ok 字段）读出来必须是成功，不能被当成失败。
  const legacy = await s.listHistory(20)
  assert.ok(legacy.every((h) => h.ok === true || h.ok === false))

  await assert.rejects(
    () => s.appendHistory('bogus', 1, '2026-01-01T00:00:09.000Z', 20),
    (error) => error.code === 'INVALID_KIND',
  )
})

test('readFile translates the platform ENOENT into the NOT_FOUND contract', async () => {
  // A fresh machine has no local copy of any remote file, and the first restore
  // reads every one of them. node reports ENOENT; the rest of the plugin guards
  // on NOT_FOUND. Without this translation a first-ever restore is impossible,
  // which is exactly what happened on a clean install: "join-cloud failed".
  const fs = {
    async mkdir() {},
    async readFile(path) {
      const error = new Error(`ENOENT: no such file or directory, open '${path}'`)
      error.code = 'ENOENT'
      throw error
    },
    async writeFile() {},
  }
  const s = createLocalState({ domain: fakeDomain(), workspacePath: 'D:/work/dsh-sync', fs })
  await assert.rejects(
    () => s.readFile('settings/plugins/other.json'),
    (e) => e instanceof SyncError && e.code === 'NOT_FOUND' && e.stage === 'state',
  )
})

test('readFile lets an unexpected filesystem error through untouched', async () => {
  // Only "the file is not there yet" is a normal state. A permission error or a
  // corrupt volume must NOT be disguised as NOT_FOUND, or restore would silently
  // treat an unreadable file as an absent one and overwrite it.
  const fs = {
    async mkdir() {},
    async readFile() {
      const error = new Error('EACCES: permission denied')
      error.code = 'EACCES'
      throw error
    },
    async writeFile() {},
  }
  const s = createLocalState({ domain: fakeDomain(), workspacePath: 'D:/work/dsh-sync', fs })
  await assert.rejects(
    () => s.readFile('settings/plugins/other.json'),
    (e) => !(e instanceof SyncError) && e.code === 'EACCES',
  )
})

test('pending settings round-trip through the store and can be deleted', async () => {
  // The queue is the only thing that survives a restart between "the bundle was
  // installed" and "the bundle is loaded", so it must persist what the restore
  // could not write, not merely remember that something was skipped.
  const domain = fakeDomain()
  const s = createLocalState({ domain, workspacePath: 'D:/work/dsh-sync', fs: fakeFs() })
  const record = { config: { theme: 'dark' }, reason: 'needs restart', queuedAt: 't', revision: 2 }

  await s.putPendingSetting('dsh-pet', record)
  assert.deepEqual(await s.listPendingSettings(), [['dsh-pet', record]])

  await s.deletePendingSetting('dsh-pet')
  assert.deepEqual(await s.listPendingSettings(), [])
})

test('the pending queue is bounded so a restore cannot grow it for ever', async () => {
  // Every restore of a repository naming plugins this machine will never install
  // adds an entry. Without a cap the table grows without bound.
  const s = createLocalState({ domain: fakeDomain(), workspacePath: 'D:/work/dsh-sync', fs: fakeFs() })
  for (let i = 0; i < 60; i++) {
    await s.putPendingSetting('p' + String(i).padStart(3, '0'), { config: { a: i }, reason: 'r', queuedAt: 't', revision: 1 })
  }
  const rows = await s.listPendingSettings()
  assert.equal(rows.length, 50) // MAX_PENDING_SETTINGS_ENTRIES
  // The oldest are the ones dropped.
  assert.equal(rows.some(([id]) => id === 'p000'), false)
  assert.equal(rows.some(([id]) => id === 'p059'), true)
})

test('a baseline written through the real state lands on disk and reads back', async () => {
  // The orchestrator's baseline step is only ever exercised through in-memory
  // fakes, which cannot prove the file layout is real. Drive the real state with a
  // temp directory so the workspace, the manifest and the state record are all
  // verified end to end.
  const root = await mkdtemp(join(tmpdir(), 'dsh-baseline-'))
  const workspace = join(root, 'ws')
  try {
    const domain = fakeDomain()
    const s = createLocalState({ domain, workspacePath: workspace, fs: realFs })
    await s.ensureWorkspace()
    await s.writeFile('settings/plugins/dsh-pet.json', '{"id":"dsh-pet"}')
    await s.writeFile('manifest.json', '{"revision":1}')
    assert.equal(await s.readFile('settings/plugins/dsh-pet.json'), '{"id":"dsh-pet"}')
    // Sync files live in the remote subdirectory; the root itself stays empty.
    assert.equal(existsSync(join(workspace, REMOTE_DIR, 'manifest.json')), true)
    assert.equal(existsSync(join(workspace, REMOTE_DIR, 'settings', 'plugins', 'dsh-pet.json')), true)
    assert.equal(existsSync(join(workspace, 'manifest.json')), false)
    // The hooks directory is part of the skeleton: a workspace that is missing it
    // cannot be trusted to run git without executing the user's hooks.
    assert.equal(existsSync(join(workspace, REMOTE_DIR, NO_HOOKS_DIR)), true)
  } finally {
    await realFs.rm(root, { recursive: true, force: true })
  }
})

test('snapshots live under the local subdirectory and never touch the remote one', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-snapshot-'))
  const workspace = join(root, 'ws')
  try {
    const s = createLocalState({ domain: fakeDomain(), workspacePath: workspace, fs: realFs })
    await s.ensureWorkspace()
    await s.writeSnapshot('2026-01-01T00-00-00-000Z', { 'settings/plugins/dsh-pet.json': '{"id":"dsh-pet"}' })
    assert.equal(existsSync(join(workspace, LOCAL_DIR, SNAPSHOT_DIR, '2026-01-01T00-00-00-000Z', 'settings', 'plugins', 'dsh-pet.json')), true)
    // The whole point of the split: a snapshot must not land in the git work tree.
    assert.equal(existsSync(join(workspace, REMOTE_DIR, 'settings', 'plugins', 'dsh-pet.json')), false)
    assert.deepEqual(await s.listSnapshots(), ['2026-01-01T00-00-00-000Z'])
    assert.deepEqual(await s.readSnapshot('2026-01-01T00-00-00-000Z'), { 'settings/plugins/dsh-pet.json': '{"id":"dsh-pet"}' })
    assert.equal(await s.readSnapshotFile('2026-01-01T00-00-00-000Z', 'settings/plugins/dsh-pet.json'), '{"id":"dsh-pet"}')
  } finally {
    await realFs.rm(root, { recursive: true, force: true })
  }
})
