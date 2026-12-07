import test from 'node:test'
import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { createDetachedScope } from '../src/host/core/async-scope.js'

// Mirrors dsh-hmr's transaction guard: an AsyncLocalStorage flag that makes
// re-entry reject outright.
function transactionGuard() {
  const executing = new AsyncLocalStorage()
  const queued = []
  return {
    /** Run a transaction; nested calls reject exactly like HMR does. */
    async runExclusive(operation) {
      if (executing.getStore()) throw new Error('HMR transactions cannot be nested')
      return executing.run(true, operation)
    },
    /** Attempt a nested transaction from inside the current one. */
    nestedIn(store, operation) {
      return executing.run(store, operation)
    },
  }
}

test('a deferred retry still sees the parent transaction context', async () => {
  const guard = transactionGuard()
  let nestedOutcome

  await guard.runExclusive(async () => {
    // Deferring to a macrotask does NOT escape the transaction.
    await new Promise((resolve) => setTimeout(resolve, 0))
    await guard.runExclusive(async () => {}).catch((error) => { nestedOutcome = error.message })
  })

  assert.equal(nestedOutcome, 'HMR transactions cannot be nested')
})

test('createDetachedScope escapes the transaction context', async () => {
  const guard = transactionGuard()
  const scope = createDetachedScope('test-detached')
  let nestedOutcome
  let innerRan = false

  await guard.runExclusive(async () => {
    await scope.run(async () => {
      await guard.runExclusive(async () => { innerRan = true })
    }).catch((error) => { nestedOutcome = error.message })
  })

  assert.equal(nestedOutcome, undefined, 'detached scope must not be treated as nested')
  assert.equal(innerRan, true)
})

test('createDetachedScope returns the operation result synchronously', () => {
  const scope = createDetachedScope('test-result')
  assert.equal(scope.run(() => 42), 42)
})

test('createDetachedScope propagates a thrown error unchanged', () => {
  const scope = createDetachedScope('test-throw')
  assert.throws(() => scope.run(() => { throw new Error('boom') }), { message: 'boom' })
})

// The auto backup/restore lines are driven by timers that may have been scheduled
// from inside an HMR transaction, so their callbacks inherit that context. This is
// the exact shape of the reported failure: a scheduled restore that writes settings
// re-entered runExclusive() and died with "HMR transactions cannot be nested".
test('a timer scheduled inside a transaction leaks it, and the scope is the way out', async () => {
  const guard = transactionGuard()
  const scope = createDetachedScope('test-timer')

  const runInside = async (escape) => {
    let outcome
    await guard.runExclusive(async () => {
      // Schedule from inside the transaction, then let it fire: the callback still
      // sees the transaction, which is why the bare version must fail.
      await new Promise((resolve) => {
        setTimeout(() => {
          const work = async () => guard.runExclusive(async () => {})
          const attempted = escape ? scope.run(work) : work()
          attempted.then(() => { outcome = undefined }, (error) => { outcome = error.message })
          // Resolve after the attempt settles so the assertion below sees it.
          setTimeout(resolve, 0)
        }, 0)
      })
    })
    return outcome
  }

  assert.equal(await runInside(false), 'HMR transactions cannot be nested')
  assert.equal(await runInside(true), undefined)
})
