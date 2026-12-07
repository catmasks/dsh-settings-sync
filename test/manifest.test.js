import test from 'node:test'
import assert from 'node:assert/strict'
import { sha256, safePath, isTextPath, validateData, validateEntry, validateText, validateManifest, buildManifest, verifyBlob } from '../src/host/core/manifest.js'
import { SyncError } from '../src/host/core/errors.js'
import { MAX_FILE_BYTES, MAX_TEXT_LENGTH, MAX_TOTAL_BYTES, SCHEMA_VERSION } from '../src/host/core/constants.js'

const goodEntry = (path, obj) => {
  const text = JSON.stringify(obj)
  return { kind: 'settings', path, sha256: sha256(text), size: Buffer.byteLength(text, 'utf8') }
}

test('sha256 returns 64 hex chars', () => {
  assert.match(sha256('abc'), /^[0-9a-f]{64}$/)
})

test('safePath accepts a relative path and rejects traversal / absolute / windows separators', () => {
  assert.equal(safePath('settings/shared.json'), 'settings/shared.json')
  for (const bad of ['../x', '/etc/passwd', 'a\\b', 'a/../b', '', 'a\0b', 'a b']) {
    assert.throws(() => safePath(bad), (e) => e instanceof SyncError && e.code === 'INVALID_PATH')
  }
})

test('validateData rejects !!js, denylisted keys, circular refs, unsupported values', () => {
  assert.throws(() => validateData({ x: { y: '!!js process.exit(1)' } }), (e) => e.code === 'JS_EXPRESSION')
  assert.throws(() => validateData({ apiToken: 'x' }), (e) => e.code === 'DENIED_KEY')
  assert.throws(() => validateData({ password: 'x' }), (e) => e.code === 'DENIED_KEY')
  // 键名无害但值里粘了一整块私钥：必须按内容拦住，不能落进仓库。
  assert.throws(() => validateData({ note: 'see -----BEGIN RSA PRIVATE KEY-----\nMIIE...' }), (e) => e.code === 'SECRET_VALUE')
  assert.throws(() => validateText('-----BEGIN OPENSSH PRIVATE KEY-----\nabc', 'skills/x.md'), (e) => e.code === 'SECRET_VALUE')
  assert.throws(() => validateData(JSON.parse('{"__proto__":{}}')), (e) => e.code === 'DENIED_KEY')
  const circular = {}
  circular.self = circular
  assert.throws(() => validateData(circular), (e) => e.code === 'CIRCULAR')
  // A shared child (a JSON DAG, not a cycle) is legitimate and must NOT be
  // rejected just because two sibling fields reference the same object.
  const shared = { k: 'v' }
  assert.doesNotThrow(() => validateData({ a: shared, b: shared }))
  const sharedArray = [1, 2]
  assert.doesNotThrow(() => validateData({ left: sharedArray, right: sharedArray }))
  assert.throws(() => validateData({ fn: () => 1 }), (e) => e.code === 'UNSUPPORTED_VALUE')
  assert.doesNotThrow(() => validateData({ a: 1, b: [true, null, 'x'] }))
})

test('validateManifest rejects version mismatch, invalid hash, duplicate path, empty entries', () => {
  const entry = goodEntry('settings/shared.json', { a: 1 })
  assert.throws(() => validateManifest({ schemaVersion: 999, revision: 1, generatedAt: new Date().toISOString(), entries: [entry] }), (e) => e.code === 'VERSION_MISMATCH')
  assert.throws(() => validateManifest({ schemaVersion: SCHEMA_VERSION, revision: 0, generatedAt: new Date().toISOString(), entries: [entry] }), (e) => e.code === 'INVALID')
  assert.throws(() => validateManifest({ schemaVersion: SCHEMA_VERSION, revision: 1, generatedAt: new Date().toISOString(), entries: [{ ...entry, sha256: 'zz' }] }), (e) => e.code === 'INVALID_HASH')
  assert.throws(() => validateManifest({ schemaVersion: SCHEMA_VERSION, revision: 1, generatedAt: new Date().toISOString(), entries: [entry, entry] }), (e) => e.code === 'DUPLICATE_PATH')
  assert.throws(() => validateManifest({ schemaVersion: SCHEMA_VERSION, revision: 1, generatedAt: new Date().toISOString(), entries: [] }), (e) => e.code === 'INVALID')
})

test('buildManifest enforces the configured byte cap, and validateManifest reads any manifest within the hard cap', () => {
  const entries = [
    goodEntry('settings/a.json', { a: 'x'.repeat(2048) }),
    goodEntry('settings/b.json', { b: 'y'.repeat(2048) }),
  ]
  const total = entries.reduce((n, e) => n + e.size, 0)
  // 写侧用小额度：超过就拒。
  assert.throws(() => buildManifest(1, entries, new Date().toISOString(), undefined, { maxTotalBytes: total - 1 }), (e) => e.code === 'TOO_LARGE')
  assert.doesNotThrow(() => buildManifest(1, entries, new Date().toISOString(), undefined, { maxTotalBytes: total }))
  // 读侧不传额度：硬顶之内一律放行。另一台机器配置更大额度写出的仓库，本机照样能读——
  // 本机的采集额度只管"往仓库里放多少"，不该限制"能从仓库里拿多少"。
  const manifest = buildManifest(1, entries, new Date().toISOString(), undefined, { maxTotalBytes: MAX_TOTAL_BYTES })
  assert.doesNotThrow(() => validateManifest(manifest))
  // 显式传小额度时才按小额度拒（写侧用这个）。
  assert.throws(() => validateManifest(manifest, { maxTotalBytes: total - 1 }), (e) => e.code === 'TOO_LARGE')
  // 比硬顶更大的 manifest 永远被拒——远端不可信输入的最后一道闸。
  // 每个条目仍在单文件上限内，但总量超过硬顶（32 MB / 512 KB = 64 份）。
  const bigEntry = { kind: 'skills', path: 'skills/big.md', sha256: sha256('x'), size: MAX_FILE_BYTES }
  const huge = { ...manifest, entries: Array.from({ length: (MAX_TOTAL_BYTES / MAX_FILE_BYTES) + 1 }, (_, i) => ({ ...bigEntry, path: `skills/${i}.md` })) }
  assert.throws(() => validateManifest(huge), (e) => e.code === 'TOO_LARGE')
})

test('isTextPath marks the hand-written layers and plugin-data files', () => {
  for (const path of ['skills/onemore/agents/onemore-analyze.md', 'agent-presets/a.yml', 'agent-instructions/AGENTS.md', 'plugin-data/dsh-pet/main-config.jsonc']) {
    assert.equal(isTextPath(path), true, path)
  }
  for (const path of ['settings/plugins/x.json', 'plugins/a.json', 'mcp/connections.json', 'prompts/prompts.json', 'ui/namespaces.json', 'inventory.json', 'manifest.json']) {
    assert.equal(isTextPath(path), false, path)
  }
  assert.equal(isTextPath(undefined), false)
})
test('validateText sizes a document by file bytes, not by the config field limit', () => {
  // The reported failure: a 35 KB skill document was rejected because the config
  // validator caps every single string at MAX_TEXT_LENGTH.
  const doc = '# skill\n' + 'x'.repeat(MAX_TEXT_LENGTH * 2)
  assert.equal(validateText(doc, 'skills/big.md'), doc)
  assert.throws(() => validateData(doc, 'skills/big.md'), (e) => e.code === 'TOO_LARGE')
  // 文本通道仍然走路径安全检查，越界路径不能借它溜过去。
  assert.throws(() => validateText(doc, 'skills/../escape.md'), (e) => e.code === 'INVALID_PATH')
  assert.throws(() => validateText('x'.repeat(MAX_FILE_BYTES + 1), 'skills/too-big.md'), (e) => e.code === 'TOO_LARGE')
  assert.throws(() => validateText('a\n!!js/function >\n', 'skills/evil.md'), (e) => e.code === 'JS_EXPRESSION')
  assert.throws(() => validateText(42, 'skills/n.md'), (e) => e.code === 'UNSUPPORTED_VALUE')
})
test('validateEntry routes text paths to the text channel and JSON paths to the data channel', () => {
  const doc = '# skill\n' + 'x'.repeat(MAX_TEXT_LENGTH * 2)
  assert.equal(validateEntry(doc, 'skills/a.md'), doc)
  assert.deepEqual(validateEntry({ a: 1 }, 'settings/shared.json'), { a: 1 })
})
test('verifyBlob returns raw text for text entries and parsed data for JSON entries', () => {
  const doc = '# skill\n' + 'y'.repeat(MAX_TEXT_LENGTH * 3)
  const entry = { kind: 'skills', path: 'skills/deep.md', sha256: sha256(doc), size: Buffer.byteLength(doc, 'utf8') }
  assert.equal(verifyBlob(doc, entry), doc)
  const obj = { a: 1 }
  const text = JSON.stringify(obj)
  assert.deepEqual(verifyBlob(text, goodEntry('settings/shared.json', obj)), obj)
})
test('buildManifest + verifyBlob round-trip and hash mismatch detection', () => {
  const obj = { a: 1, b: [true, null] }
  const entry = goodEntry('settings/shared.json', obj)
  const manifest = buildManifest(2, [entry], '2026-01-01T00:00:00.000Z')
  assert.equal(manifest.revision, 2)
  const text = JSON.stringify(obj)
  assert.deepEqual(verifyBlob(text, manifest.entries[0]), obj)
  assert.throws(() => verifyBlob(JSON.stringify({ a: 2 }), manifest.entries[0]), (e) => e.code === 'HASH_MISMATCH')
  assert.throws(() => verifyBlob('not json', { ...manifest.entries[0], sha256: sha256('not json'), size: Buffer.byteLength('not json') }), (e) => e.code === 'INVALID_JSON')
})
test('safePath refuses whole-file secret stores before any content is read', () => {
  // A .pem or a vault directory is the secret itself; field-level redaction
  // cannot help, so the path is rejected outright.
  for (const bad of ['vault/state.json', 'a/vault/b.json', 'secrets/x.json', 'credentials/y.json', 'keys/server.pem', 'a/b.key', 'x.p12', 'y.pfx', 'z.keystore', 'w.jks']) {
    assert.throws(() => safePath(bad, 'backup'), (e) => e instanceof SyncError && e.code === 'SECRET_PATH', bad)
  }
  for (const ok of ['settings/plugins/dsh-pet.json', 'mcp/connections.json', 'plugins/machine.json', 'inventory.json']) {
    assert.equal(safePath(ok, 'backup'), ok)
  }
})

test('buildManifest records one section row per sync layer, including empty ones', () => {
  const entry = goodEntry('settings/plugins/dsh-pet.json', { a: 1 })
  const enabled = {
    settings: true, plugins: false, mcp: true, prompts: false,
    skills: true, agentPresets: false, agentInstructions: true, ui: false,
    pluginData: true,
  }
  const manifest = buildManifest(1, [entry], '2026-01-01T00:00:00.000Z', enabled)
  assert.deepEqual(manifest.sections, [
    { id: 'settings', on: true, files: 1, bytes: entry.size },
    { id: 'plugins', on: false, files: 0, bytes: 0 },
    { id: 'mcp', on: true, files: 0, bytes: 0 },
    { id: 'prompts', on: false, files: 0, bytes: 0 },
    { id: 'skills', on: true, files: 0, bytes: 0 },
    { id: 'agentPresets', on: false, files: 0, bytes: 0 },
    { id: 'agentInstructions', on: true, files: 0, bytes: 0 },
    { id: 'ui', on: false, files: 0, bytes: 0 },
    { id: 'pluginData', on: true, files: 0, bytes: 0 },
  ])
})

test('a manifest without sections still validates, and a bad section is rejected', () => {
  const entry = goodEntry('settings/plugins/dsh-pet.json', { a: 1 })
  const base = { schemaVersion: SCHEMA_VERSION, revision: 1, generatedAt: '2026-01-01T00:00:00.000Z', entries: [entry] }
  // Written before sections existed: readable forever, or every old repository
  // would become un-restorable.
  assert.doesNotThrow(() => validateManifest(base))
  assert.throws(() => validateManifest({ ...base, sections: {} }), (e) => e.code === 'INVALID')
  assert.throws(() => validateManifest({ ...base, sections: [{ id: 'nope', on: true, files: 0, bytes: 0 }] }), (e) => e.code === 'INVALID')
  assert.throws(() => validateManifest({ ...base, sections: [{ id: 'settings', on: 'yes', files: 0, bytes: 0 }] }), (e) => e.code === 'INVALID')
  assert.throws(() => validateManifest({ ...base, sections: [{ id: 'settings', on: true, files: -1, bytes: 0 }] }), (e) => e.code === 'INVALID')
})
