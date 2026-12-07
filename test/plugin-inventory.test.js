import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  buildInventory,
  inventoryToJson,
  isReplayableSpec,
  parseInventory,
  planInstalls,
  sameInventoryEntries,
  unreplayableReason,
  versionDrift,
} from '../src/host/dsh/plugin-inventory.js'
import { INVENTORY_SCHEMA_VERSION, MAX_INVENTORY_ENTRIES } from '../src/host/core/constants.js'

const AT = '2026-12-02T00:00:00.000Z'

test('buildInventory keeps only packages with a replayable source', () => {
  const inventory = buildInventory([
    // Shipped by the installation: present everywhere, nothing to install.
    { name: '@deepseek-ai/dsh-base', version: '1.0.0', enabled: true },
    // Profile-installed: this is what another machine needs.
    { name: 'dsh-pet', version: '0.4.9', source: 'dsh-pet@0.4.9', enabled: true },
    { name: 'dsh-context', version: '0.90.0', source: 'dsh-context@0.90.0', enabled: false },
  ], AT)
  assert.equal(inventory.schemaVersion, INVENTORY_SCHEMA_VERSION)
  assert.equal(inventory.generatedAt, AT)
  assert.deepEqual(inventory.entries.map((entry) => entry.name), ['dsh-context', 'dsh-pet'])
  // Sorted, so an unchanged set always produces byte-identical JSON and never
  // looks like a change to the differ.
  assert.deepEqual(inventoryToJson(inventory), {
    schemaVersion: INVENTORY_SCHEMA_VERSION,
    generatedAt: AT,
    entries: [
      { name: 'dsh-context', version: '0.90.0', source: 'dsh-context@0.90.0', enabled: false },
      { name: 'dsh-pet', version: '0.4.9', source: 'dsh-pet@0.4.9', enabled: true },
    ],
  })
})

test('buildInventory drops duplicate names so one package cannot install twice', () => {
  const inventory = buildInventory([
    { name: 'dsh-pet', version: '0.4.9', source: 'dsh-pet@0.4.9', enabled: true },
    { name: 'dsh-pet', version: '0.4.8', source: 'dsh-pet@0.4.8', enabled: false },
  ], AT)
  assert.equal(inventory.entries.length, 1)
  assert.equal(inventory.entries[0].version, '0.4.9')
})

test('buildInventory refuses an oversized inventory instead of truncating it', () => {
  const many = Array.from({ length: MAX_INVENTORY_ENTRIES + 1 }, (_, index) => ({
    name: `pkg-${index}`,
    version: '1.0.0',
    source: `pkg-${index}@1.0.0`,
    enabled: true,
  }))
  assert.throws(() => buildInventory(many, AT), (error) => error.code === 'TOO_LARGE')
})

test('isReplayableSpec accepts exact and https-git specs, refuses everything else', () => {
  // Accepted: deterministic and safe to hand to pnpm add.
  assert.equal(isReplayableSpec('dsh-pet@0.4.9'), true)
  assert.equal(isReplayableSpec('@scope/pkg@1.2.3'), true)
  assert.equal(isReplayableSpec('pkg@1.2.3-beta.1'), true)
  assert.equal(isReplayableSpec('https://gitee.com/owner/repo.git'), true)
  assert.equal(isReplayableSpec('git+https://github.com/owner/repo.git'), true)

  // Refused: a range would resolve to a different version on every machine.
  assert.equal(isReplayableSpec('dsh-pet@^0.4.0'), false)
  assert.equal(isReplayableSpec('dsh-pet@latest'), false)
  // Refused: a local path exists only on the machine that recorded it.
  assert.equal(isReplayableSpec('link:D:/local/pkg'), false)
  assert.equal(isReplayableSpec('file:../pkg'), false)
  // Refused: plain http and scp-style hosts cannot be verified here, and a
  // repository is shared, so a forged spec would choose what this machine runs.
  assert.equal(isReplayableSpec('http://evil.test/pkg.tgz'), false)
  assert.equal(isReplayableSpec('git@host:owner/repo.git'), false)
  // Refused: malformed or injection-shaped input.
  assert.equal(isReplayableSpec(''), false)
  assert.equal(isReplayableSpec('pkg@1.0.0 --registry=http://evil'), false)
  assert.equal(isReplayableSpec('pkg@1.0.0\nmalicious'), false)
})

test('unreplayableReason explains why instead of silently dropping an entry', () => {
  assert.equal(
    unreplayableReason({ name: 'a', version: '1.0.0', enabled: true }),
    'installed by the DSH installation; nothing to install',
  )
  assert.match(
    String(unreplayableReason({ name: 'a', version: '1.0.0', source: 'link:D:/x', enabled: true })),
    /unsupported install spec/,
  )
  assert.equal(unreplayableReason({ name: 'a', version: '1.0.0', source: 'a@1.0.0', enabled: true }), undefined)
})

test('planInstalls reports only packages missing here, and separates the uninstallable', () => {
  const local = [{ name: 'dsh-pet', version: '0.4.9', source: 'dsh-pet@0.4.9', enabled: true }]
  const remote = [
    { name: 'dsh-pet', version: '0.4.9', source: 'dsh-pet@0.4.9', enabled: true },
    { name: 'dsh-context', version: '0.90.0', source: 'dsh-context@0.90.0', enabled: true },
    { name: 'local-only', version: '1.0.0', source: 'link:D:/dev/local-only', enabled: true },
  ]
  const plan = planInstalls(local, remote)
  assert.deepEqual(plan.installable.map((entry) => entry.name), ['dsh-context'])
  assert.deepEqual(plan.skipped.map((entry) => entry.name), ['local-only'])
})

test('planInstalls never reinstalls a package that is already here at another version', () => {
  // Downgrading a working package would restart plugins and could break the
  // profile; drift is reported separately for the user to decide.
  const local = [{ name: 'dsh-pet', version: '0.5.0', source: 'dsh-pet@0.5.0', enabled: true }]
  const remote = [{ name: 'dsh-pet', version: '0.4.9', source: 'dsh-pet@0.4.9', enabled: true }]
  const plan = planInstalls(local, remote)
  assert.deepEqual(plan.installable, [])
  assert.deepEqual(plan.skipped, [])
  // And with an empty local set, the same entry IS an install.
  assert.equal(planInstalls([], remote).installable.length, 1)
})

test('versionDrift reports differences and ignores entries with no version', () => {
  const local = [
    { name: 'a', version: '1.0.0', source: 'a@1.0.0', enabled: true },
    { name: 'b', version: '2.0.0', source: 'b@2.0.0', enabled: true },
    { name: 'c', version: '', source: 'c', enabled: true },
  ]
  const remote = [
    { name: 'a', version: '1.1.0', source: 'a@1.1.0', enabled: true },
    { name: 'b', version: '2.0.0', source: 'b@2.0.0', enabled: true },
    { name: 'c', version: '3.0.0', source: 'c@3.0.0', enabled: true },
    { name: 'd', version: '4.0.0', source: 'd@4.0.0', enabled: true },
  ]
  assert.deepEqual(versionDrift(local, remote), [{ name: 'a', local: '1.0.0', remote: '1.1.0' }])
})

test('parseInventory round-trips what buildInventory produced', () => {
  const built = buildInventory([
    { name: 'dsh-pet', version: '0.4.9', source: 'dsh-pet@0.4.9', enabled: true },
  ], AT)
  const parsed = parseInventory(JSON.parse(JSON.stringify(inventoryToJson(built))))
  assert.deepEqual(parsed, built)
})

test('parseInventory rejects malformed content instead of returning a partial set', () => {
  const ok = { schemaVersion: INVENTORY_SCHEMA_VERSION, generatedAt: AT, entries: [] }
  assert.doesNotThrow(() => parseInventory(ok))
  const bad = (mutate) => {
    const copy = JSON.parse(JSON.stringify(ok))
    mutate(copy)
    return copy
  }
  assert.throws(() => parseInventory(null), (e) => e.code === 'INVALID')
  assert.throws(() => parseInventory([]), (e) => e.code === 'INVALID')
  assert.throws(() => parseInventory(bad((v) => { v.schemaVersion = 99 })), (e) => e.code === 'VERSION_MISMATCH')
  assert.throws(() => parseInventory(bad((v) => { v.generatedAt = 'not-a-date' })), (e) => e.code === 'INVALID')
  assert.throws(() => parseInventory(bad((v) => { v.entries = 'nope' })), (e) => e.code === 'INVALID')
  assert.throws(
    () => parseInventory(bad((v) => { v.entries = [{ name: '../evil', version: '1.0.0' }] })),
    (e) => e.code === 'INVALID_NAME',
  )
  assert.throws(
    () => parseInventory(bad((v) => { v.entries = [{ name: 'a', version: '^1.0.0' }] })),
    (e) => e.code === 'INVALID_VERSION',
  )
  assert.throws(
    () => parseInventory(bad((v) => { v.entries = [{ name: 'a', version: '1.0.0' }, { name: 'a', version: '2.0.0' }] })),
    (e) => e.code === 'DUPLICATE_NAME',
  )
})

test('an inventory records no credential-shaped fields', () => {
  // The file lands in a possibly-shared repository, so its recorded shape must
  // stay name/version/source/enabled only.
  const built = buildInventory([
    { name: 'pkg', version: '1.0.0', source: 'pkg@1.0.0', enabled: true },
  ], AT)
  const json = inventoryToJson(built)
  assert.deepEqual(Object.keys(json).sort(), ['entries', 'generatedAt', 'schemaVersion'])
  assert.deepEqual(Object.keys((json.entries)[0]).sort(), ['enabled', 'name', 'source', 'version'])
})


test('sameInventoryEntries ignores order but not version, source or enabled', () => {
  const a = [
    { name: 'dsh-pet', version: '0.4.9', source: 'dsh-pet@0.4.9', enabled: true },
    { name: 'dsh-context', version: '0.90.0', source: 'dsh-context@0.90.0', enabled: false },
  ]
  const reversed = [a[1], a[0]]
  assert.equal(sameInventoryEntries(a, reversed), true, 'a registry may list the same set in another order')
  assert.equal(sameInventoryEntries(a, a.map((e) => ({ ...e }))), true, 'equal copies compare equal')

  assert.equal(
    sameInventoryEntries(a, [{ ...a[0], version: '0.4.10' }, a[1]]),
    false,
    'a version bump counts as a change, otherwise the recorded version would go stale',
  )
  assert.equal(
    sameInventoryEntries(a, [{ ...a[0], source: 'dsh-pet@0.4.10' }, a[1]]),
    false,
    'the source is what a restore installs from, so it must trigger a rewrite',
  )
  assert.equal(
    sameInventoryEntries(a, [{ ...a[0], enabled: false }, a[1]]),
    false,
    'the enabled flag is restored too, so flipping it is a change',
  )
  assert.equal(sameInventoryEntries(a, [a[0]]), false, 'a removed package is a change')
  assert.equal(sameInventoryEntries(a, [...a, a[0]]), false, 'an added package is a change')
  assert.equal(sameInventoryEntries([], []), true, 'two empty sets are the same set')
})
