import test from 'node:test'
import assert from 'node:assert/strict'
import { isFeatureEnabled, isDataEnabled, guardFeature, hasSyncLayer, guardSyncLayers, readFeatureFlags } from '../src/host/core/feature-registry.js'
import { DEFAULT_FEATURE_FLAGS, FEATURE_IDS } from '../src/host/core/constants.js'
import { SyncError } from '../src/host/core/errors.js'
import { Config } from '../src/host/index.js'

// 现在的功能开关是 9 类数据，不再是动作闸门。旧的 join/backup/restore/resolve
// 从面板移除：给它们调用守卫一律放行（按钮永远可用，动作由"至少一层开着"决定）。
test('isFeatureEnabled falls back to defaults and rejects unknown ids', () => {
  assert.equal(isFeatureEnabled({}, 'settings'), true)
  assert.equal(isFeatureEnabled({ plugins: false }, 'plugins'), false)
  assert.equal(isFeatureEnabled({ ui: false }, 'ui'), false)
  assert.throws(() => isFeatureEnabled({}, 'nope'), (e) => e instanceof SyncError && e.code === 'UNKNOWN_FEATURE')
})

test('guardFeature passes action ids and rejects disabled data categories', () => {
  assert.doesNotThrow(() => guardFeature({}, 'join'))
  assert.doesNotThrow(() => guardFeature({}, 'backup'))
  assert.throws(() => guardFeature({ settings: false }, 'settings'), (e) => e.code === 'FEATURE_DISABLED')
})

test('isDataEnabled treats removed action ids as off, unknown as off', () => {
  assert.equal(isDataEnabled({}, 'settings'), true)
  assert.equal(isDataEnabled({ mcp: false }, 'mcp'), false)
  assert.equal(isDataEnabled({}, 'backup'), false)
  assert.equal(isDataEnabled({}, 'nope'), false)
})

test('hasSyncLayer / guardSyncLayers honor every data category', () => {
  assert.equal(hasSyncLayer({}), true) // 9 类默认全开
  const allOff = Object.fromEntries(FEATURE_IDS.map((id) => [id, false]))
  assert.equal(hasSyncLayer(allOff), false)
  assert.throws(() => guardSyncLayers(allOff), (e) => e.code === 'NO_SYNC_LAYER')
  // 任一单独一类开着都算「有事可做」
  for (const id of FEATURE_IDS) {
    assert.doesNotThrow(() => guardSyncLayers({ ...allOff, [id]: true }), id)
  }
})

test('readFeatureFlags reads volatile slots via .get() and falls back', () => {
  const config = { features: { settings: { get: () => false }, plugins: { get: () => true } } }
  const flags = readFeatureFlags(config)
  assert.equal(flags.settings, false)
  assert.equal(flags.plugins, true)
  assert.equal(flags.mcp, DEFAULT_FEATURE_FLAGS.mcp)
  assert.equal(flags.ui, DEFAULT_FEATURE_FLAGS.ui)
})

test('the removed status switch is gone from the schema and the panel', () => {
  assert.equal(FEATURE_IDS.includes('status'), false)
  assert.equal(Object.hasOwn(DEFAULT_FEATURE_FLAGS, 'status'), false)
})

test('every data category defaults to on', () => {
  for (const id of FEATURE_IDS) {
    assert.equal(DEFAULT_FEATURE_FLAGS[id], true, id)
    assert.equal(isFeatureEnabled({}, id), true, id)
  }
})

test('the Host Config schema declares every feature, so a panel write is not dropped', () => {
  const parsed = Config({})
  const declared = Object.keys(parsed.features)
  assert.deepEqual(declared.sort(), [...FEATURE_IDS].sort())
})
