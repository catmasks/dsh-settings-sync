import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildCredentialFailureState,
  buildCredentialState,
  parseCredentialState,
} from '../src/host/panel/credential-state.js'

test('buildCredentialState reports ready when at least one helper is configured', () => {
  const state = buildCredentialState(['manager'], 1)
  assert.deepEqual(state, { ready: true, helpers: ['manager'], checkedAt: 1 })
})

test('buildCredentialState reports not ready for an empty helper list', () => {
  const state = buildCredentialState([], 2)
  assert.equal(state.ready, false)
  assert.deepEqual(state.helpers, [])
})

// Regression: the machine may have several helpers configured at different
// scopes (system + global); all names must survive so the panel can show them.
test('buildCredentialState keeps every configured helper name in order', () => {
  assert.deepEqual(buildCredentialState(['manager', 'wincred'], 3).helpers, ['manager', 'wincred'])
})

test('buildCredentialState copies the input array instead of aliasing it', () => {
  const helpers = ['manager']
  const state = buildCredentialState(helpers, 4)
  helpers.push('wincred')
  assert.deepEqual(state.helpers, ['manager'])
})

test('buildCredentialState rejects a non-finite checkedAt', () => {
  assert.throws(() => buildCredentialState([], Number.NaN), RangeError)
  assert.throws(() => buildCredentialState([], Number.POSITIVE_INFINITY), RangeError)
})

// A failed probe must stay distinguishable from "no helper configured": ready
// null means unknown, and the panel shows a neutral note instead of a nag.
test('buildCredentialFailureState reports unknown, never "missing"', () => {
  const state = buildCredentialFailureState(5)
  assert.deepEqual(state, { ready: null, helpers: [], checkedAt: 5 })
})

test('buildCredentialFailureState rejects a non-finite checkedAt', () => {
  assert.throws(() => buildCredentialFailureState(Number.NaN), RangeError)
})

test('parseCredentialState round-trips a published payload', () => {
  const state = buildCredentialState(['manager'], 6)
  assert.deepEqual(parseCredentialState(JSON.stringify(state)), state)
  const unknown = buildCredentialFailureState(7)
  assert.deepEqual(parseCredentialState(JSON.stringify(unknown)), unknown)
})

test('parseCredentialState returns null for anything it cannot trust', () => {
  for (const bad of [
    undefined,
    null,
    42,
    {},
    '',
    'not json',
    '[]',
    'null',
    '{"ready":"yes","helpers":[],"checkedAt":1}',
    '{"ready":true,"helpers":"manager","checkedAt":1}',
    '{"ready":true,"helpers":[1],"checkedAt":1}',
    '{"ready":true,"helpers":[]}',
    '{"ready":true,"helpers":[],"checkedAt":"now"}',
  ]) {
    assert.equal(parseCredentialState(bad), null, `expected null for ${JSON.stringify(bad)}`)
  }
})

test('parseCredentialState accepts an explicit ready:null payload', () => {
  assert.deepEqual(
    parseCredentialState('{"ready":null,"helpers":[],"checkedAt":8}'),
    { ready: null, helpers: [], checkedAt: 8 },
  )
})
