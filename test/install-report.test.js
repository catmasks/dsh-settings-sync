import { test } from 'node:test'
import assert from 'node:assert/strict'

import { sanitizeCommits, sanitizeInstallReport, sanitizePreview, sanitizeSyncGaps } from '../src/host/panel/install-report.js'

test('a well-formed report is passed through unchanged', () => {
  const report = {
    installed: ['dsh-pet'],
    failed: [{ name: 'broken', reason: 'registry unreachable' }],
    skipped: [{ name: 'local-only', reason: 'unsupported install spec' }],
    pendingBuilds: ['esbuild'],
    drift: [{ name: 'dsh-context', local: '0.90.0', remote: '0.91.0' }],
  }
  assert.deepEqual(sanitizeInstallReport(report), report)
})

test('sync gaps keep { name, keys } and drop malformed entries', () => {
  const gaps = sanitizeSyncGaps([
    { id: 'dsh-ops', keys: ['pat', 'secretToken'] },
    { id: '', keys: ['x'] },          // no id: dropped
    null,                             // not an object: dropped
    { id: 'dsh-mcp', keys: 'cwd' },    // keys not an array: kept with empty keys
    { id: 'dsh-x', keys: ['ok', 42] }, // non-string key dropped
  ])
  assert.deepEqual(gaps, [
    { name: 'dsh-ops', keys: ['pat', 'secretToken'] },
    { name: 'dsh-mcp', keys: [] },
    { name: 'dsh-x', keys: ['ok'] },
  ])
  assert.equal(sanitizeSyncGaps(undefined), undefined)
  assert.equal(sanitizeSyncGaps([]), undefined)
  assert.equal(sanitizeSyncGaps('not an array'), undefined)
})

test('a missing report stays missing, so the panel renders no section at all', () => {
  // undefined is meaningful: it means "this action was not about packages".
  // Returning an empty report would make the panel claim nothing happened.
  assert.equal(sanitizeInstallReport(undefined), undefined)
  assert.equal(sanitizeInstallReport(null), undefined)
  assert.equal(sanitizeInstallReport('installed 3'), undefined)
  assert.equal(sanitizeInstallReport(42), undefined)
})

test('non-array and mistyped members are dropped, never rendered', () => {
  const report = sanitizeInstallReport({
    installed: 'dsh-pet',
    failed: [null, 'x', { name: 'ok', reason: 'r' }, { name: 1, reason: 'r' }, { name: 'a' }],
    skipped: undefined,
    pendingBuilds: [1, null, 'esbuild'],
  })
  assert.deepEqual(report, {
    installed: [],
    failed: [{ name: 'ok', reason: 'r' }],
    skipped: [],
    pendingBuilds: ['esbuild'],
    drift: [],
  })
})

test('an object with unknown extra fields yields empty lists rather than leaking them', () => {
  const report = sanitizeInstallReport({ installed: ['a'], somethingElse: 'x', __proto__: { evil: true } })
  assert.deepEqual(report, {
    installed: ['a'],
    failed: [],
    skipped: [],
    pendingBuilds: [],
    drift: [],
  })
})


test('drift rows need all three version fields, so a half-filled row never renders', () => {
  // The panel prints "<name> <local> → <remote>". A row missing a field would
  // render "undefined" at the user, so incomplete rows are dropped outright.
  const report = sanitizeInstallReport({
    drift: [
      { name: 'dsh-pet', local: '0.4.9', remote: '0.5.0' },
      { name: 'dsh-context', local: '0.90.0' },
      { name: 'dsh-mnemon', remote: '0.5.59' },
      { local: '1.0.0', remote: '2.0.0' },
      null,
      'dsh-x 1 -> 2',
    ],
  })
  assert.deepEqual(report.drift, [{ name: 'dsh-pet', local: '0.4.9', remote: '0.5.0' }])
})

test('drift is kept separate from installed, so nothing claims a version changed', () => {
  // drift is reported, never acted on: the same package must not appear in both
  // lists, or the panel would say "installed" for something it left alone.
  const report = sanitizeInstallReport({
    installed: ['brand-new'],
    drift: [{ name: 'already-here', local: '1.0.0', remote: '2.0.0' }],
  })
  assert.deepEqual(report.installed, ['brand-new'])
  assert.deepEqual(report.drift.map((item) => item.name), ['already-here'])
  assert.equal(report.installed.includes('already-here'), false)
})

test('a preview is normalised into the shape the panel renders, and junk is dropped', () => {
  const plan = {
    revision: 7,
    writes: [{ path: 'settings/plugins/dsh-pet.json', plugin: 'dsh-pet' }, { path: '' }, null],
    installs: ['dsh-pet', '', 42],
    conflicts: ['settings/plugins/x.json', null],
    ignored: 'not part of the contract',
  }
  assert.deepEqual(sanitizePreview(plan), {
    revision: 7,
    writes: [{ path: 'settings/plugins/dsh-pet.json', plugin: 'dsh-pet' }],
    installs: ['dsh-pet'],
    conflicts: ['settings/plugins/x.json'],
  })
})

test('sanitizePreview keeps the orphan files adopted from the git tree', () => {
  const preview = sanitizePreview({
    revision: 3,
    writes: [],
    installs: [],
    conflicts: [],
    orphans: ['skills/find-skills/SKILL.md', '', 42, null],
  })
  assert.deepEqual(preview.orphans, ['skills/find-skills/SKILL.md'])
})

test('sanitizePreview omits the orphan block when there are none', () => {
  const preview = sanitizePreview({ revision: 1, writes: [], installs: [], conflicts: [] })
  assert.equal('orphans' in preview, false)
})

test('a preview without a plan is undefined, so the panel shows no card at all', () => {
  // undefined means "this action was not a preview". An empty object would open
  // a confirmation card with nothing to confirm.
  assert.equal(sanitizePreview(undefined), undefined)
  assert.equal(sanitizePreview(null), undefined)
  assert.equal(sanitizePreview('nope'), undefined)
})

test('a preview missing its lists degrades to empty lists instead of throwing', () => {
  assert.deepEqual(sanitizePreview({ revision: 2 }), {
    revision: 2,
    writes: [],
    installs: [],
    conflicts: [],
  })
})

test('sanitizePreview keeps the connection count and the fields to re-enter', () => {
  const preview = sanitizePreview({
    revision: 3,
    writes: [],
    installs: [],
    conflicts: [],
    connections: { count: 2, withheld: [{ key: 'a', keys: ['auth'] }, { key: '', keys: ['auth'] }, 'junk'] },
  })
  assert.deepEqual(preview.connections, { count: 2, withheld: [{ key: 'a', keys: ['auth'] }] })
})

test('sanitizePreview omits the connection block when there is none', () => {
  const preview = sanitizePreview({ revision: 1, writes: [], installs: [], conflicts: [] })
  assert.equal('connections' in preview, false)
})

test('sanitizePreview drops a withheld entry with no keys', () => {
  const preview = sanitizePreview({
    revision: 1, writes: [], installs: [], conflicts: [],
    connections: { count: 1, withheld: [{ key: 'a', keys: [] }, { key: 'b', keys: ['auth', ''] }] },
  })
  assert.deepEqual(preview.connections, { count: 1, withheld: [{ key: 'a', keys: [] }, { key: 'b', keys: ['auth'] }] })
})

test('sanitizePreview floors a fractional or negative connection count', () => {
  assert.equal(sanitizePreview({ revision: 1, connections: { count: -3, withheld: [] } }).connections.count, 0)
  assert.equal(sanitizePreview({ revision: 1, connections: { count: 2.7, withheld: [] } }).connections.count, 2)
})

test('a commit list keeps the fields the panel renders and drops anything else', () => {
  const result = sanitizeCommits({
    status: 'commits',
    commits: [
      { sha: 'ABCD1234', at: '2026-12-03T05:00:00+08:00', kind: 'backup', revision: 12, subject: 'settings-sync: backup r12', extra: 'nope' },
      { sha: 'cccc3333', at: '', kind: null, revision: null, subject: 'settings-sync: update sync data' },
    ],
  })
  assert.deepEqual(result, [
    { sha: 'abcd1234', at: '2026-12-03T05:00:00+08:00', kind: 'backup', revision: 12, subject: 'settings-sync: backup r12' },
    { sha: 'cccc3333', at: '', kind: null, revision: null, subject: 'settings-sync: update sync data' },
  ])
})

test('a commit row that is not a plain hex id is dropped, never rendered', () => {
  // sha 会原样回到 Host 当作 `git show` 的参数，这里只放行十六进制。
  const result = sanitizeCommits({
    status: 'commits',
    commits: [
      { sha: 'HEAD', at: '', kind: null, revision: null, subject: '' },
      { sha: 'refs/remotes/origin/main', at: '', kind: null, revision: null, subject: '' },
      { sha: '--upload-pack=x', at: '', kind: null, revision: null, subject: '' },
      { sha: 'aaaa1111', at: '', kind: 'weird', revision: -3, subject: 5 },
      null,
    ],
  })
  assert.deepEqual(result, [
    { sha: 'aaaa1111', at: '', kind: null, revision: null, subject: '' },
  ])
})

test('a missing commit payload yields an empty list, not a crash', () => {
  for (const raw of [undefined, null, 'nope', 42, {}, { commits: 'nope' }]) {
    assert.deepEqual(sanitizeCommits(raw), [])
  }
})
