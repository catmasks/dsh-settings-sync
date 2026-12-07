import test from 'node:test'
import assert from 'node:assert/strict'
import { ACTION_IDS, parseActionRequest, parsePathChoices, resolveAction } from '../src/host/panel/actions.js'

test('parseActionRequest accepts the panel payload shape', () => {
  assert.deepEqual(
    parseActionRequest('{"nonce":1700000000000,"id":"backup","arg":""}'),
    { nonce: 1700000000000, id: 'backup', arg: '' },
  )
})

test('parseActionRequest defaults a missing or non-string arg to empty', () => {
  assert.equal(parseActionRequest('{"nonce":1,"id":"backup"}').arg, '')
  assert.equal(parseActionRequest('{"nonce":1,"id":"backup","arg":42}').arg, '')
})

test('parseActionRequest rejects anything unusable instead of throwing', () => {
  const rejected = [
    undefined,
    null,
    42,
    '',
    '   ',
    'not json',
    '[]',
    '"a string"',
    '{"id":"backup"}',
    '{"nonce":0,"id":"backup"}',
    '{"nonce":-1,"id":"backup"}',
    '{"nonce":"1","id":"backup"}',
    '{"nonce":1}',
    '{"nonce":1,"id":null}',
  ]
  for (const raw of rejected) {
    assert.equal(parseActionRequest(raw), null, `should reject ${JSON.stringify(raw)}`)
  }
})

test('parseActionRequest rejects a non-finite nonce', () => {
  assert.equal(parseActionRequest('{"nonce":null,"id":"backup"}'), null)
})

test('resolveAction maps every whitelisted id to a real orchestrator method', () => {
  const methods = {
    backup: 'backup',
    restore: 'restore',
    'cancel-restore': 'cancelRestore',
    preview: 'preview',
    'join-local': 'join',
    'join-cloud': 'join',
    'resolve-paths': 'resolve',
    rollback: 'rollbackPending',
    snapshot: 'snapshot',
    snapshots: 'listSnapshots',
    'restore-snapshot': 'restoreSnapshot',
    'discard-pending': 'discardPendingSetting',
    'resolve-divergence': 'backup',
    'restore-commit': 'restore',
  }
  for (const id of ACTION_IDS) {
    // Only `rollback` takes a bare id; give `resolve-paths` a map it can parse
    // and `resolve-divergence` one of its two legal sides.
    const arg =
      id === 'resolve-paths'
        ? '{"settings/shared.json":"cloud"}'
        : id === 'resolve-divergence'
          ? 'local'
          : id === 'restore-commit'
            ? 'abcdef12'
            : 'sync-1'
    assert.equal(resolveAction(id, arg).method, methods[id], `${id} maps to ${methods[id]}`)
  }
})

test('join carries its adoption choice as the first argument', () => {
  assert.deepEqual(resolveAction('join-local', '').args, [{ adopt: 'local' }])
  assert.deepEqual(resolveAction('join-cloud', '').args, [{ adopt: 'cloud' }])
})

test('resolve-paths forwards a validated per-path decision map', () => {
  // parsePathChoices 返回 null-prototype 对象，挡住 __proto__/constructor/prototype
  // 这类路径键污染下游普通对象的原型；断言值相等即可，不必拘泥原型。
  const args = resolveAction('resolve-paths', '{"settings/shared.json":"cloud","plugins/a.json":"local"}').args
  assert.equal(Object.getPrototypeOf(args[0]), null)
  assert.deepEqual({ ...args[0] }, { 'settings/shared.json': 'cloud', 'plugins/a.json': 'local' })
})

test('resolve-paths rejects an empty, missing or malformed decision map', () => {
  // Silently resolving for the user is exactly what this action exists to avoid,
  // so every unusable payload is a hard error instead of a no-op.
  for (const bad of ['', '   ', 'not json', '[]', 'null', '{}']) {
    assert.throws(
      () => resolveAction('resolve-paths', bad),
      (e) => e.code === 'MISSING_CONFLICT_CHOICES' || e.code === 'INVALID_CONFLICT_CHOICES',
      `expected rejection for ${JSON.stringify(bad)}`,
    )
  }
})

test('resolve-paths accepts only "cloud" or "local" per path', () => {
  for (const bad of ['{"a.json":"both"}', '{"a.json":true}', '{"a.json":null}', '{"a.json":1}']) {
    assert.throws(
      () => resolveAction('resolve-paths', bad),
      (e) => e.code === 'INVALID_CONFLICT_CHOICES',
      `expected rejection for ${bad}`,
    )
  }
})

test('parsePathChoices is exported and returns only known choices', () => {
  const choices = parsePathChoices('{"a.json":"local"}')
  assert.equal(Object.getPrototypeOf(choices), null)
  assert.deepEqual({ ...choices }, { 'a.json': 'local' })
  // 危险键被拒绝，不能借决策表污染原型。
  assert.throws(() => parsePathChoices('{"__proto__":"local"}'), (e) => e.code === 'INVALID_CONFLICT_CHOICES')
  assert.throws(() => parsePathChoices(''), (e) => e.code === 'MISSING_CONFLICT_CHOICES')
  assert.throws(() => parsePathChoices('{}'), (e) => e.code === 'MISSING_CONFLICT_CHOICES')
  assert.throws(() => parsePathChoices('{"a.json":"nope"}'), (e) => e.code === 'INVALID_CONFLICT_CHOICES')
})

test('backup and restore ignore the argument field entirely', () => {
  // A stale value left in actionArg must not change what these do.
  assert.deepEqual(resolveAction('backup', 'leftover garbage').args, [])
  assert.deepEqual(resolveAction('restore', 'leftover garbage').args, [])
})

test('rollback requires a non-empty sync id and trims it', () => {
  assert.deepEqual(resolveAction('rollback', '  42-1700000000000  ').args, ['42-1700000000000'])
  assert.throws(() => resolveAction('rollback', ''), (e) => e.code === 'MISSING_SYNC_ID')
  assert.throws(() => resolveAction('rollback', '   '), (e) => e.code === 'MISSING_SYNC_ID')
})

test('an unknown action id is rejected with context, never dispatched', () => {
  assert.throws(() => resolveAction('dropEverything', ''), (e) => {
    assert.equal(e.code, 'UNKNOWN_ACTION')
    assert.match(e.message, /dropEverything/)
    return true
  })
  assert.throws(() => resolveAction('', ''), (e) => e.code === 'UNKNOWN_ACTION')
})

test('no action id can reach an orchestrator method outside the whitelist', () => {
  // Guards against a future id being added that names something dangerous.
  const allowed = new Set(['backup', 'restore', 'cancelRestore', 'preview', 'join', 'resolve', 'rollbackPending', 'snapshot', 'listSnapshots', 'restoreSnapshot', 'discardPendingSetting'])
  for (const id of ACTION_IDS) {
    const arg =
      id === 'resolve-paths'
        ? '{"a.json":"local"}'
        : id === 'resolve-divergence'
          ? 'cloud'
          : id === 'restore-commit'
            ? 'abcdef12'
            : 'x'
    assert.ok(allowed.has(resolveAction(id, arg).method), `${id} -> whitelisted method`)
  }
})

test('resolve-divergence maps each side onto an existing, whitelisted method', () => {
  // 覆盖远端 = 带着 overwriteRemote 再备份一次；恢复到仓库 = 一次以仓库为准的恢复。
  // 两条路都不新增编排方法：用户的选择复用已经存在、已经测过的两条路径。
  assert.deepEqual(resolveAction('resolve-divergence', 'local'), {
    method: 'backup',
    args: [undefined, { overwriteRemote: true }],
  })
  assert.deepEqual(resolveAction('resolve-divergence', 'cloud'), {
    method: 'restore',
    args: [{ defaultChoice: 'cloud' }],
  })
})

test('resolve-divergence refuses anything but its two sides', () => {
  // 这里含糊不得：一个拼错的边只能变成一次"猜"，而两条路都是不可逆的。
  for (const bad of ['', '   ', 'both', 'Local', 'remote', '{"side":"local"}']) {
    assert.throws(
      () => resolveAction('resolve-divergence', bad),
      (e) => e.code === 'INVALID_DIVERGENCE_SIDE',
      `expected rejection for ${JSON.stringify(bad)}`,
    )
  }
})

test('cancel-restore maps onto the cancelRestore method with no argument', () => {
  // Closing the conflict dialog is a real action: Host records a failed restore
  // and the panel returns to idle. No argument is needed or accepted.
  assert.deepEqual(resolveAction('cancel-restore', 'leftover garbage'), {
    method: 'cancelRestore',
    args: [],
  })
})

test('opening the log folder is not an action', () => {
  // 打开日志走 volatile 触发器（openLogsTrigger），不进动作通道：
  // 它不是一次同步，不该锁住面板、发心跳、写活动记录。
  assert.throws(() => resolveAction('open-logs', ''), (e) => e.code === 'UNKNOWN_ACTION')
})

test('discard-pending needs a plugin id and trims it', () => {
  // Dropping a queued setting is how the "still waiting" notice gets to stop
  // waiting for a plugin that is never going to be installed. An empty id would
  // delete nothing and report success, so it is a hard error.
  assert.deepEqual(resolveAction('discard-pending', '  dsh-pet  ').args, ['dsh-pet'])
  assert.throws(() => resolveAction('discard-pending', ''), (e) => e.code === 'MISSING_PLUGIN_ID')
  assert.throws(() => resolveAction('discard-pending', '   '), (e) => e.code === 'MISSING_PLUGIN_ID')
})
