import test from 'node:test'
import assert from 'node:assert/strict'
import { retryAsync } from '../src/host/core/retry.js'

// Deterministic scheduler: records requested delays and flushes them on demand.
function fakeScheduler() {
  const pending = []
  const delays = []
  return {
    pending,
    delays,
    schedule(callback, ms) { delays.push(ms); pending.push({ callback, ms }) },
    async flush() {
      const due = pending.splice(0)
      for (const { callback } of due) callback()
      await Promise.resolve()
      await Promise.resolve()
    },
  }
}

test('retryAsync returns the first successful result', async () => {
  const calls = []
  const result = await retryAsync(async () => {
    calls.push(1)
    return 'ok'
  }, { attempts: 3, delayMs: 10, schedule: () => { throw new Error('must not schedule') } })

  assert.equal(result, 'ok')
  assert.equal(calls.length, 1)
})

test('retryAsync retries a transient failure and then succeeds', async () => {
  const scheduler = fakeScheduler()
  let attempt = 0
  const promise = retryAsync(async () => {
    attempt += 1
    if (attempt < 3) throw new Error(`transient ${String(attempt)}`)
    return attempt
  }, { attempts: 5, delayMs: 25, schedule: scheduler.schedule })

  await Promise.resolve()
  await scheduler.flush()
  await scheduler.flush()

  assert.equal(await promise, 3)
  assert.equal(attempt, 3)
  assert.equal(scheduler.pending.length, 0)
})

test('retryAsync rethrows the final error once the attempt budget is spent', async () => {
  const scheduler = fakeScheduler()
  let attempt = 0
  const promise = retryAsync(async () => {
    attempt += 1
    throw new Error(`always ${String(attempt)}`)
  }, { attempts: 4, delayMs: 0, schedule: scheduler.schedule })

  // Drain every scheduled retry until the promise settles.
  await Promise.resolve()
  for (let step = 0; step < 10; step += 1) await scheduler.flush()

  await assert.rejects(promise, { message: 'always 4' })
  assert.equal(attempt, 4)
})

test('retryAsync wraps a non-Error rejection after exhausting attempts', async () => {
  const scheduler = fakeScheduler()
  const promise = retryAsync(() => Promise.reject('string failure'),
    { attempts: 2, delayMs: 0, schedule: scheduler.schedule })

  await Promise.resolve()
  for (let step = 0; step < 5; step += 1) await scheduler.flush()

  // 兜底错误要带上脱敏后的失败原因，不要只给一句无上下文的 "retry operation failed"。
  await assert.rejects(promise, { message: 'retry operation failed: string failure' })
})

test('retryAsync rejects a non-positive attempt budget', async () => {
  await assert.rejects(
    retryAsync(() => 'never', { attempts: 0, delayMs: 0, schedule: () => {} }),
    { name: 'RangeError', message: 'attempts must be a positive integer, received 0' },
  )
  await assert.rejects(
    retryAsync(() => 'never', { attempts: -1, delayMs: 0, schedule: () => {} }),
    RangeError,
  )
})

test('retryAsync rejects a negative delay', async () => {
  await assert.rejects(
    retryAsync(() => 'never', { attempts: 1, delayMs: -5, schedule: () => {} }),
    { name: 'RangeError', message: 'delayMs must be a non-negative number, received -5' },
  )
})

test('retryAsync accepts a non-integer attempt budget as invalid', async () => {
  await assert.rejects(
    retryAsync(() => 'never', { attempts: 1.5, delayMs: 0, schedule: () => {} }),
    RangeError,
  )
})

test('retryAsync performs a single attempt without scheduling when it succeeds', async () => {
  const scheduler = fakeScheduler()
  await retryAsync(() => 'ok', { attempts: 1, delayMs: 1000, schedule: scheduler.schedule })
  assert.equal(scheduler.pending.length, 0)
})

test('retryAsync uses exponential backoff capped at maxDelayMs', async () => {
  const scheduler = fakeScheduler()
  let attempt = 0
  const promise = retryAsync(async () => {
    attempt += 1
    if (attempt < 6) throw new Error(`transient ${String(attempt)}`)
    return attempt
  }, { attempts: 6, delayMs: 100, maxDelayMs: 300, schedule: scheduler.schedule })

  await Promise.resolve()
  for (let step = 0; step < 5; step += 1) await scheduler.flush()

  assert.equal(await promise, 6)
  // 100 -> 200 -> 300 (capped) -> 300 -> 300
  assert.deepEqual(scheduler.delays, [100, 200, 300, 300, 300])
})

test('retryAsync validates schedule and maxDelayMs options', async () => {
  await assert.rejects(
    retryAsync(() => 'ok', { attempts: 1, delayMs: 0, schedule: 'not a function' }),
    { name: 'TypeError' },
  )
  await assert.rejects(
    retryAsync(() => 'ok', { attempts: 1, delayMs: 0, maxDelayMs: -1 }),
    RangeError,
  )
  await assert.rejects(
    retryAsync(() => 'ok', { attempts: 1, delayMs: 100, maxDelayMs: 50 }),
    RangeError,
  )
})
