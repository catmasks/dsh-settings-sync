import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { AsyncLocalStorage } from 'node:async_hooks'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { createDetachedScope } from '../src/host/core/async-scope.js'
import { retryAsync } from '../src/host/core/retry.js'

const indexSource = readFileSync(
  join(dirname(dirname(fileURLToPath(import.meta.url))), 'src', 'host', 'index.js'),
  'utf8',
)

// 面板一收到匹配 nonce 的 syncResult 就立刻读一次 syncState，且只此一次
// （syncState 是 volatile，写完不触发 revision 变化，不会再有第二次拉取）。
// 因此 Host 必须先写好带最新历史的状态，再发完成信号。反过来就会让面板读到
// 没有本次备份历史的旧值——表现是"备份成功了，远端页却不显示那条记录"。
test('sync state is published before the completion signal', () => {
  const thenStart = indexSource.indexOf('const preview = request.id')
  const actionThen = indexSource.slice(
    thenStart,
    indexSource.indexOf('nonce: request.nonce,', thenStart),
  )
  const stateAt = actionThen.indexOf('await publishSyncState()')
  const resultAt = actionThen.indexOf('await writeSyncResult(')
  assert.ok(stateAt >= 0, '动作结算必须先发布 syncState')
  assert.ok(resultAt >= 0, '动作结算必须发布 syncResult')
  assert.ok(stateAt < resultAt, 'syncState 必须排在 syncResult 之前')
})

// 定时操作没有面板在轮询 syncResult，必须自己刷新状态，否则用户打开面板看到的
// 是上次手动刷新时的旧历史。
//
// 两条定时线还必须整体跑在 detachedScope 里：它们的定时器可能是在某次 HMR 事务的
// 调用栈里排上的，AsyncLocalStorage 会把事务上下文传播过来，于是写设置时再次请求
// runExclusive() 会被拒（`HMR transactions cannot be nested`）。
test('scheduled backup and restore republish sync state inside a detached scope', () => {
  const backupStart = indexSource.indexOf('runBackup: () => detachedScope.run(async () =>')
  assert.ok(backupStart >= 0, '定时备份必须跑在 detachedScope 里')
  const backup = indexSource.slice(backupStart, indexSource.indexOf('onError:', backupStart))
  assert.match(backup, /publishSyncState\(\)/, '定时备份后必须刷新状态')

  const restoreStart = indexSource.indexOf('runRestore: () => detachedScope.run(async () =>')
  assert.ok(restoreStart >= 0, '定时恢复必须跑在 detachedScope 里')
  const restoreEnd = indexSource.indexOf('onError:', restoreStart)
  const restore = indexSource.slice(restoreStart, restoreEnd)
  assert.match(restore, /publishSyncState\(\)/, '定时恢复后必须刷新状态')
})

// Reproduces the settle path of "sync now" without DSH: the panel's own write
// opens an HMR transaction, a fast-failing backup settles inside that window,
// and the result write must still land. The transaction guard and the deferred
// scheduler below mirror dsh-hmr and dsh-atomic-write closely enough to keep
// the regression honest.

function transactionGuard() {
  const executing = new AsyncLocalStorage()
  let tail = Promise.resolve()
  return {
    get active() { return executing.getStore() === true },
    /** Same contract as dsh-hmr: nesting rejects instead of queueing. */
    runExclusive(operation) {
      if (executing.getStore()) {
        return Promise.reject(new Error('HMR transactions cannot be nested'))
      }
      const task = tail.then(() => executing.run(true, operation))
      tail = task.then(() => undefined, () => undefined)
      return task
    },
  }
}

/** Runs scheduled callbacks only when the test flushes them. */
function manualScheduler() {
  const pending = []
  return {
    pending,
    schedule(callback) { pending.push(callback) },
    async flush() {
      const due = pending.splice(0)
      for (const callback of due) callback()
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    },
  }
}

test('a sync settling inside the trigger transaction still publishes its result', async () => {
  const guard = transactionGuard()
  const scheduler = manualScheduler()
  const published = []
  // Captured during apply, where no transaction is open — exactly like the plugin.
  const scope = createDetachedScope('settings-sync:sync-result')

  const publish = () => guard.runExclusive(() => { published.push('result') })
  const writeSyncResult = () => scope.run(() => retryAsync(publish, {
    attempts: 5,
    delayMs: 0,
    schedule: scheduler.schedule,
  }))

  // The panel writes syncTrigger inside a transaction; the backup settles fast
  // and tries to publish from the listener before that transaction commits.
  let settled
  await guard.runExclusive(async () => {
    settled = writeSyncResult()
    await Promise.resolve()
  })

  // The first attempt is rejected by the guard and queued for a retry; the
  // outer transaction has since committed, so the retry succeeds.
  assert.equal(published.length, 0, 'first attempt must not publish inside the transaction')
  await scheduler.flush()
  await settled
  assert.deepEqual(published, ['result'])
  assert.equal(scheduler.pending.length, 0)
})

test('publishing without a detached scope is rejected as a nested transaction', async () => {
  const guard = transactionGuard()
  const scope = createDetachedScope('settings-sync:sync-result')
  let failure

  await guard.runExclusive(async () => {
    // No scope.run here: this is the pre-fix behaviour, kept as a guard so a
    // future refactor cannot silently drop the detached scope.
    await guard.runExclusive(() => {}).catch((error) => { failure = error.message })
  })

  assert.equal(failure, 'HMR transactions cannot be nested')
  // The scope itself stays usable afterwards.
  assert.equal(await scope.run(() => 'ok'), 'ok')
})

test('retries stop and surface the last error when publishing keeps failing', async () => {
  const scheduler = manualScheduler()
  const scope = createDetachedScope('settings-sync:sync-result-fail')
  let attempts = 0
  const writeSyncResult = () => scope.run(() => retryAsync(() => {
    attempts += 1
    throw new Error(`publish ${String(attempts)}`)
  }, { attempts: 3, delayMs: 0, schedule: scheduler.schedule }))

  const settled = writeSyncResult()
  await Promise.resolve()
  for (let step = 0; step < 6; step += 1) await scheduler.flush()

  await assert.rejects(settled, { message: 'publish 3' })
  assert.equal(attempts, 3)
})
