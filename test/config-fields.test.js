import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Config } from '../src/host/index.js'
import { LEGACY_CONFIG_CHANNELS, PANEL_API_PREFIX, PANEL_CHANNELS } from '../src/host/core/constants.js'
import { FIELD_KEYS, PANEL_API_PREFIX as CLIENT_API_PREFIX } from '../src/client/core/constants.js'

const root = dirname(dirname(fileURLToPath(import.meta.url)))

test('Config declares only user-editable settings, never runtime channels', () => {
  const keys = Object.keys(Config.dict)
  assert.equal(keys.includes('features'), true)
  for (const key of LEGACY_CONFIG_CHANNELS) {
    assert.equal(keys.includes(key), false, `runtime field ${key} must not live in the profile config`)
  }
  for (const key of FIELD_KEYS) {
    assert.equal(keys.includes(key), true, `client field ${key} must exist in host Config`)
  }
  assert.equal(Object.keys(Config.dict.features.dict).length > 0, true)
})

test('panel channels cover every runtime publication and are distinct storage keys', () => {
  const expected = ['syncState', 'syncResult', 'syncProgress', 'credentialState', 'gitEnvironment', 'commits', 'openLogsState']
  assert.deepEqual(Object.keys(PANEL_CHANNELS).sort(), expected.sort())
  assert.equal(new Set(Object.values(PANEL_CHANNELS)).size, expected.length)
  for (const key of Object.values(PANEL_CHANNELS)) {
    assert.match(key, /^[a-z][a-z0-9_]*$/)
  }
  assert.equal(CLIENT_API_PREFIX, PANEL_API_PREFIX)
})

test('bundle patch does not seed runtime channels into the profile', () => {
  const patch = readFileSync(join(root, 'cordis.patch.yml'), 'utf8')
  const config = patch.split('config:')[1] ?? ''
  for (const key of LEGACY_CONFIG_CHANNELS) {
    assert.equal(new RegExp(`^\\s+${key}:`, 'm').test(config), false, `patch must not seed ${key}`)
  }
})
