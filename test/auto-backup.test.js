import test from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizeIntervalMinutes,
  intervalToMs,
  normalizeAutoSchedules,
  createAutoBackup,
  createAutoRestore,
} from '../src/host/sync/auto-backup.js'

// Deterministic timer fake: captures scheduled callbacks, advances manually.
function fakeTimers() {
  let nextId = 1
  const scheduled = new Map()
  return {
    scheduled,
    setTimeout(fn, ms) {
      const id = nextId++
      scheduled.set(id, { fn, ms })
      return id
    },
    clearTimeout(handle) { scheduled.delete(handle) },
    fireAll() {
      const due = [...scheduled.entries()]
      scheduled.clear()
      for (const [, { fn }] of due) fn()
    },
    count() { return scheduled.size },
    msOf(handle) { return scheduled.get(handle)?.ms },
  }
}

test('normalizeIntervalMinutes accepts only the allowlisted intervals', () => {
  for (const allowed of [0, 2, 60, 180, 360, 720, 1440]) {
    assert.equal(normalizeIntervalMinutes(allowed), allowed)
  }
  // Off-list, non-number, negative and fractional values all degrade to off.
  for (const invalid of [1, 15, 30, 7, -15, 1.5, NaN, Infinity, '15', null, undefined, {}]) {
    assert.equal(normalizeIntervalMinutes(invalid), 0)
  }
})

test('intervalToMs converts minutes to milliseconds', () => {
  assert.equal(intervalToMs(60), 3_600_000)
  assert.equal(intervalToMs(720), 43_200_000)
  assert.equal(intervalToMs(1440), 86_400_000)
  assert.equal(intervalToMs(0), 0)
})

test('scheduler does not schedule when the interval is off', () => {
  const timers = fakeTimers()
  const scheduler = createAutoBackup({
    getIntervalMinutes: () => 0,
    runBackup: async () => {},
    timers,
  })
  scheduler.start()
  assert.equal(timers.count(), 0)
  assert.equal(scheduler.isRunning(), true)
  scheduler.stop()
  assert.equal(scheduler.isRunning(), false)
})

test('scheduler fires backup after the interval and reschedules', async () => {
  const timers = fakeTimers()
  let backups = 0
  const scheduler = createAutoBackup({
    getIntervalMinutes: () => 60,
    runBackup: async () => { backups++ },
    timers,
  })
  scheduler.start()
  assert.equal(timers.count(), 1)
  assert.equal([...timers.scheduled.values()][0].ms, 3_600_000)

  timers.fireAll()
  await new Promise((r) => setImmediate(r)) // let the promise chain settle
  assert.equal(backups, 1)
  assert.equal(timers.count(), 1) // rescheduled, not overlapping
})

test('scheduler never overlaps a slow backup with the next timer', async () => {
  const timers = fakeTimers()
  let backups = 0
  let resolveBackup
  const scheduler = createAutoBackup({
    getIntervalMinutes: () => 60,
    runBackup: () => new Promise((resolve) => { resolveBackup = resolve; backups++ }),
    timers,
  })
  scheduler.start()
  timers.fireAll()
  assert.equal(backups, 1)
  assert.equal(timers.count(), 0) // no reschedule until backup settles
  resolveBackup()
  await new Promise((r) => setImmediate(r))
  assert.equal(timers.count(), 1) // rescheduled only after completion
})

test('scheduler reports backup errors but keeps running', async () => {
  const timers = fakeTimers()
  const errors = []
  let calls = 0
  const scheduler = createAutoBackup({
    getIntervalMinutes: () => 180,
    runBackup: async () => { calls++; if (calls === 1) throw new Error('boom') },
    onError: (e) => errors.push(e),
    timers,
  })
  scheduler.start()
  timers.fireAll()
  await new Promise((r) => setImmediate(r))
  assert.equal(errors.length, 1)
  assert.equal(errors[0].message, 'boom')
  assert.equal(timers.count(), 1) // still rescheduled after an error
})

test('onError throwing never breaks the timer loop', async () => {
  const timers = fakeTimers()
  let calls = 0
  const scheduler = createAutoBackup({
    getIntervalMinutes: () => 180,
    runBackup: async () => { calls++; throw new Error('boom') },
    onError: () => { throw new Error('reporter broke') },
    timers,
  })
  scheduler.start()
  timers.fireAll()
  await new Promise((r) => setImmediate(r))
  assert.equal(calls, 1)
  assert.equal(timers.count(), 1)
})

test('stop cancels a pending timer and prevents further backups', async () => {
  const timers = fakeTimers()
  let backups = 0
  const scheduler = createAutoBackup({
    getIntervalMinutes: () => 60,
    runBackup: async () => { backups++ },
    timers,
  })
  scheduler.start()
  assert.equal(timers.count(), 1)
  scheduler.stop()
  assert.equal(timers.count(), 0)
  timers.fireAll()
  await new Promise((r) => setImmediate(r))
  assert.equal(backups, 0)
})

test('re-reads the interval each cycle so config changes take effect', async () => {
  const timers = fakeTimers()
  let interval = 180
  const scheduler = createAutoBackup({
    getIntervalMinutes: () => interval,
    runBackup: async () => {},
    timers,
  })
  scheduler.start()
  assert.equal([...timers.scheduled.values()][0].ms, 10_800_000)
  interval = 60
  timers.fireAll()
  await new Promise((r) => setImmediate(r))
  assert.equal([...timers.scheduled.values()][0].ms, 3_600_000)
})

// --- two independent lines ---------------------------------------------------

test('normalizeAutoSchedules reads both directions and allows 0/0', () => {
  assert.deepEqual(normalizeAutoSchedules(0, 0), { backup: 0, restore: 0 })
  assert.deepEqual(normalizeAutoSchedules(60, 0), { backup: 60, restore: 0 })
  assert.deepEqual(normalizeAutoSchedules(0, 180), { backup: 0, restore: 180 })
  // Off-list values degrade to off. That is not an error: both directions off is
  // just "only act on a button press", so no complaint may be raised about it.
  assert.deepEqual(normalizeAutoSchedules(7, 3), { backup: 0, restore: 0 })
})

test('both lines at 0 schedule nothing and report no error', async () => {
  // Button-only mode. The schedulers still report themselves as running (they
  // were started), but no timer exists, so neither direction ever fires.
  const timers = fakeTimers()
  let backups = 0
  let restores = 0
  let errors = 0
  const backup = createAutoBackup({
    getIntervalMinutes: () => 0,
    runBackup: async () => { backups++ },
    onError: () => { errors++ },
    timers,
  })
  const restore = createAutoRestore({
    getIntervalMinutes: () => 0,
    runRestore: async () => { restores++ },
    onError: () => { errors++ },
    timers,
  })
  backup.start()
  restore.start()
  assert.equal(timers.count(), 0)
  timers.fireAll()
  await new Promise((r) => setImmediate(r))
  assert.equal(backups, 0)
  assert.equal(restores, 0)
  assert.equal(errors, 0)
})

test('the restore line runs on its own interval, independent of the backup line', async () => {
  const timers = fakeTimers()
  let backups = 0
  let restores = 0
  const backup = createAutoBackup({
    getIntervalMinutes: () => 0,
    runBackup: async () => { backups++ },
    timers,
  })
  const restore = createAutoRestore({
    getIntervalMinutes: () => 180,
    runRestore: async () => { restores++ },
    timers,
  })
  backup.start()
  restore.start()
  assert.equal(timers.count(), 1) // only the restore line scheduled anything
  assert.equal(backup.isRunning(), true)
  assert.equal(restore.isRunning(), true)

  timers.fireAll()
  await new Promise((r) => setImmediate(r))
  assert.equal(backups, 0)
  assert.equal(restores, 1)
  assert.equal(timers.count(), 1) // restore rescheduled itself
})

test('the two lines keep separate timers and never share an interval', async () => {
  const timers = fakeTimers()
  let backups = 0
  let restores = 0
  const backup = createAutoBackup({
    getIntervalMinutes: () => 60,
    runBackup: async () => { backups++ },
    timers,
  })
  const restore = createAutoRestore({
    getIntervalMinutes: () => 180,
    runRestore: async () => { restores++ },
    timers,
  })
  backup.start()
  restore.start()
  assert.equal(timers.count(), 2)
  const intervals = [...timers.scheduled.values()].map((r) => r.ms).sort((a, b) => a - b)
  assert.deepEqual(intervals, [3_600_000, 10_800_000])

  timers.fireAll()
  await new Promise((r) => setImmediate(r))
  assert.equal(backups, 1)
  assert.equal(restores, 1)
})

test('stopping the restore line leaves the backup line running', async () => {
  const timers = fakeTimers()
  let restores = 0
  const backup = createAutoBackup({
    getIntervalMinutes: () => 60,
    runBackup: async () => {},
    timers,
  })
  const restore = createAutoRestore({
    getIntervalMinutes: () => 180,
    runRestore: async () => { restores++ },
    timers,
  })
  backup.start()
  restore.start()
  assert.equal(timers.count(), 2)
  restore.stop()
  assert.equal(restore.isRunning(), false)
  assert.equal(backup.isRunning(), true)
  assert.equal(timers.count(), 1)

  timers.fireAll()
  await new Promise((r) => setImmediate(r))
  assert.equal(restores, 0)
  assert.equal(timers.count(), 1) // backup still reschedules itself
})

test('a restore error is reported and the restore line keeps going', async () => {
  const timers = fakeTimers()
  const errors = []
  let calls = 0
  const restore = createAutoRestore({
    getIntervalMinutes: () => 180,
    runRestore: async () => { calls++; if (calls === 1) throw new Error('unreachable') },
    onError: (e) => errors.push(e.message),
    timers,
  })
  restore.start()
  timers.fireAll()
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(errors, ['unreachable'])
  assert.equal(timers.count(), 1)
})

// --- catch-up on start -------------------------------------------------------
// Starting the app after DSH was closed for a while should run a backup once if
// a whole interval elapsed. Only once, no matter how many intervals were missed.

test('catch-up runs once immediately when a whole interval was missed', async () => {
  const timers = fakeTimers()
  let backups = 0
  const last = new Date(Date.now() - 3_600_000).toISOString() // one 60-min interval ago
  const scheduler = createAutoBackup({
    getIntervalMinutes: () => 60,
    runBackup: async () => { backups++ },
    getLastRunAt: async () => last,
    timers,
  })
  scheduler.start({ catchUp: true })
  await new Promise((r) => setImmediate(r)) // let the async getLastRunAt resolve
  assert.equal(backups, 1) // ran immediately, without firing the timer
  assert.equal(timers.count(), 1) // rescheduled from now, not queued for missed periods
  assert.equal([...timers.scheduled.values()][0].ms, 3_600_000)
})

test('catch-up does not fire when the interval has not elapsed', async () => {
  const timers = fakeTimers()
  let backups = 0
  const last = new Date(Date.now() - 60_000).toISOString() // only 1 minute ago
  const scheduler = createAutoBackup({
    getIntervalMinutes: () => 60,
    runBackup: async () => { backups++ },
    getLastRunAt: async () => last,
    timers,
  })
  scheduler.start({ catchUp: true })
  await new Promise((r) => setImmediate(r))
  assert.equal(backups, 0)
  assert.equal(timers.count(), 1)
})

test('catch-up waits a full interval on a never-backed-up state', async () => {
  // With no prior backup there is no elapsed period to detect, so a fresh install
  // must not fire a backup the moment it opens. It just starts a normal cycle.
  const timers = fakeTimers()
  let backups = 0
  const scheduler = createAutoBackup({
    getIntervalMinutes: () => 60,
    runBackup: async () => { backups++ },
    getLastRunAt: async () => null,
    timers,
  })
  scheduler.start({ catchUp: true })
  await new Promise((r) => setImmediate(r))
  assert.equal(backups, 0)
  assert.equal(timers.count(), 1)
})

test('plain start never catches up, even with an overdue timestamp', async () => {
  const timers = fakeTimers()
  let backups = 0
  const last = new Date(Date.now() - 86_400_000).toISOString() // a day ago
  const scheduler = createAutoBackup({
    getIntervalMinutes: () => 60,
    runBackup: async () => { backups++ },
    getLastRunAt: async () => last,
    timers,
  })
  scheduler.start() // config-change restart: no catchUp flag
  await new Promise((r) => setImmediate(r))
  assert.equal(backups, 0)
  assert.equal(timers.count(), 1)
  timers.fireAll()
  await new Promise((r) => setImmediate(r))
  assert.equal(backups, 1)
})

test('catch-up with the scheduler off schedules nothing', async () => {
  const timers = fakeTimers()
  let backups = 0
  const last = new Date(Date.now() - 86_400_000).toISOString()
  const scheduler = createAutoBackup({
    getIntervalMinutes: () => 0,
    runBackup: async () => { backups++ },
    getLastRunAt: async () => last,
    timers,
  })
  scheduler.start({ catchUp: true })
  await new Promise((r) => setImmediate(r))
  assert.equal(backups, 0)
  assert.equal(timers.count(), 0)
})

test('stop during the async last-run read prevents a catch-up', async () => {
  const timers = fakeTimers()
  let backups = 0
  let resolveRead
  const last = new Date(Date.now() - 86_400_000).toISOString()
  const scheduler = createAutoBackup({
    getIntervalMinutes: () => 60,
    runBackup: async () => { backups++ },
    getLastRunAt: () => new Promise((resolve) => { resolveRead = () => resolve(last) }),
    timers,
  })
  scheduler.start({ catchUp: true })
  scheduler.stop()
  resolveRead()
  await new Promise((r) => setImmediate(r))
  assert.equal(backups, 0)
  assert.equal(timers.count(), 0)
})

test('a failing last-run read falls back to a normal schedule', async () => {
  const timers = fakeTimers()
  let backups = 0
  const scheduler = createAutoBackup({
    getIntervalMinutes: () => 60,
    runBackup: async () => { backups++ },
    getLastRunAt: async () => { throw new Error('domain closed') },
    timers,
  })
  scheduler.start({ catchUp: true })
  await new Promise((r) => setImmediate(r))
  assert.equal(backups, 0)
  assert.equal(timers.count(), 1)
})

