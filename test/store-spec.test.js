import test from 'node:test'
import assert from 'node:assert/strict'
import { createDomainSpec } from '../src/host/core/store-spec.js'

// dsh-storage rejects a domain whose name or table name fails this pattern, and it
// does so from inside defineDomain — i.e. at runtime, on the user's machine, the
// first time the plugin opens storage. A camelCase table name (pendingSettings)
// was written here by mistake and only caught by hand; this test is the guard.
const UNIT_NAME_RE = /^[a-z][a-z0-9_]*$/

test('every domain and table name satisfies the storage naming rule', () => {
  const spec = createDomainSpec()
  assert.equal(UNIT_NAME_RE.test(spec.name), true, `domain name '${spec.name}' would be rejected`)
  for (const table of Object.keys(spec.tables)) {
    assert.equal(UNIT_NAME_RE.test(table), true, `table name '${table}' would be rejected by dsh-storage`)
  }
})

test('the domain declares the state and both recovery tables', () => {
  const spec = createDomainSpec()
  assert.deepEqual(Object.keys(spec.tables).sort(), ['active_action', 'journal', 'panel_channel', 'pending_settings', 'rollback', 'scheduler_state', 'sync_history'])
  // null is the "never written" sentinel, so the global schema must reject it or
  // every fresh domain would look corrupt.
  assert.equal(spec.global.schema.safeParse(null).success, false)
  assert.equal(spec.global.schema.safeParse(spec.global.initial).success, true)
  assert.equal(Number.isInteger(spec.version) && spec.version >= 0, true)
})

test('a queued setting keeps the payload needed to replay it later', () => {
  const spec = createDomainSpec()
  const schema = spec.tables.pending_settings.valueSchema
  const record = { config: { theme: 'dark', nested: { a: 1 } }, reason: 'needs restart', queuedAt: 't', revision: 2 }
  assert.deepEqual(schema.parse(record), record)
  // Unknown keys are refused, so a future field cannot slip in unvalidated.
  assert.equal(schema.safeParse({ ...record, extra: true }).success, false)
  // An empty payload is pointless to keep.
  assert.equal(schema.safeParse({ ...record, config: 'nope' }).success, false)
})

test('a history row accepts snapshots, requires ok and keeps the failure text', () => {
  const spec = createDomainSpec()
  const schema = spec.tables.sync_history.valueSchema

  // 没有老版本要兼容：ok 是必填字段，缺失必须被拒。
  assert.equal(schema.safeParse({ at: 't', kind: 'backup', revision: 2 }).success, false)

  // 首页的时间线要显示快照、回滚，也要能显示失败原因。
  const snapshot = { at: 't', kind: 'snapshot', revision: 3, ok: true }
  assert.deepEqual(schema.parse(snapshot), snapshot)
  const rollback = { at: 't', kind: 'rollback', revision: 3, ok: true }
  assert.deepEqual(schema.parse(rollback), rollback)
  const failed = { at: 't', kind: 'restore', revision: 4, ok: false, error: '[git] GIT_FAILED: boom' }
  assert.deepEqual(schema.parse(failed), failed)

  // 未知 kind 与未知字段仍然被拒——失败记录不是任意负载的垃圾桶。
  assert.equal(schema.safeParse({ at: 't', kind: 'bogus', revision: 1, ok: true }).success, false)
  assert.equal(schema.safeParse({ ...snapshot, extra: true }).success, false)
})

test('a global record requires lastRestoredHead and validates its type', () => {
  const { global } = createDomainSpec()
  const schema = global.schema
  const record = {
    schemaVersion: 1,
    machineId: 'aaaaaaaa-1111-2222-3333-444444444444',
    revision: 15,
    remoteHeadSha: 'head-15',
    lastRestoredHead: null,
    fileHashes: { 'settings/plugins/dsh-pet.json': 'abc' },
    workspacePath: 'D:/ws',
    repo: 'o/r',
    lastSyncAt: '2026-12-06T00:00:00.000Z',
  }
  assert.equal(schema.safeParse(record).success, true)
  assert.equal(schema.safeParse({ ...record, lastRestoredHead: 'head-15' }).success, true)
  // 字段必填且类型受校验：缺失或错误类型都被拒。
  const { lastRestoredHead, ...without } = record
  assert.equal(schema.safeParse(without).success, false)
  assert.equal(schema.safeParse({ ...record, lastRestoredHead: 123 }).success, false)
})
