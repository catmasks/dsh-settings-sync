import test from 'node:test'
import assert from 'node:assert/strict'
import { mcpStorePath, readMcpConnections, writeMcpConnections, connectionsFromSnapshot } from '../src/host/mcp/mcp-store.js'
import { SyncError } from '../src/host/core/errors.js'

const HOME = 'D:/fake/home'
// Resolved through the module under test: `join` produces the platform's
// separator, and a hard-coded forward-slash path would silently address a
// different key than the code reads on Windows.
const PATH = mcpStorePath(HOME)

const document = (connections) => JSON.stringify({
  unit: { name: 'mcp_connector', version: 1 },
  global: null,
  tables: {
    connections,
    grants: { 'grant-1': { scope: 'x' } },
    catalog: { fetchedAt: 1 },
  },
}, null, 2)

const fakeFs = (files) => {
  const writes = []
  return {
    writes,
    readFile: async (p) => {
      if (!files.has(p)) {
        const error = new Error(`ENOENT: ${p}`)
        error.code = 'ENOENT'
        throw error
      }
      return files.get(p)
    },
    writeFile: async (p, text) => { writes.push([p, text]); files.set(p, text) },
  }
}

test('mcpStorePath points at the connector unit under the DSH home', () => {
  assert.equal(mcpStorePath('D:/fake/home').replace(/\\/g, '/'), 'D:/fake/home/storages/mcp_connector.json')
})

test('readMcpConnections returns the connection table and keeps other tables out of it', async () => {
  const files = new Map([[PATH, document({ a: { key: 'a' }, b: { key: 'b' } })]])
  const { records, present } = await readMcpConnections({ homeDir: HOME, fs: fakeFs(files) })
  assert.equal(present, true)
  assert.deepEqual(records.map(([key]) => key).sort(), ['a', 'b'])
})

test('readMcpConnections treats a missing unit as "connector never ran here"', async () => {
  const { records, present } = await readMcpConnections({ homeDir: HOME, fs: fakeFs(new Map()) })
  assert.deepEqual(records, [])
  assert.equal(present, false)
})

test('readMcpConnections degrades to nothing on a corrupt unit instead of failing the backup', async () => {
  // One corrupt file must not block every other layer of the backup: the
  // connector reports its own damage, we simply have nothing to record.
  const files = new Map([[PATH, '{not json']])
  const { records, present } = await readMcpConnections({ homeDir: HOME, fs: fakeFs(files) })
  assert.deepEqual(records, [])
  assert.equal(present, true)
})

test('readMcpConnections propagates a real read failure', async () => {
  const fs = {
    readFile: async () => { const error = new Error('denied'); error.code = 'EACCES'; throw error },
  }
  await assert.rejects(() => readMcpConnections({ homeDir: HOME, fs }), (error) => error instanceof SyncError && error.code === 'READ_FAILED')
})

test('writeMcpConnections replaces only the connection table and preserves the rest', async () => {
  const files = new Map([[PATH, document({ old: { key: 'old' } })]])
  const fs = fakeFs(files)
  const result = await writeMcpConnections({ homeDir: HOME, fs, records: [['a', { key: 'a' }]] })
  assert.equal(result.written, 1)
  const written = JSON.parse(files.get(PATH))
  assert.deepEqual(Object.keys(written.tables.connections), ['a'])
  assert.deepEqual(written.tables.grants, { 'grant-1': { scope: 'x' } })
  assert.deepEqual(written.tables.catalog, { fetchedAt: 1 })
  assert.deepEqual(written.unit, { name: 'mcp_connector', version: 1 })
})

test('writeMcpConnections refuses to invent a unit when the connector is not installed', async () => {
  const fs = fakeFs(new Map())
  await assert.rejects(
    () => writeMcpConnections({ homeDir: HOME, fs, records: [['a', { key: 'a' }]] }),
    (error) => error instanceof SyncError && error.code === 'CONNECTOR_NOT_INSTALLED',
  )
  // Rolling back to "no connections" on such a machine has nothing to undo.
  const empty = await writeMcpConnections({ homeDir: HOME, fs, records: [] })
  assert.equal(empty.written, 0)
})

test('writeMcpConnections refuses to overwrite a corrupt unit', async () => {
  const files = new Map([[PATH, '{not json']])
  await assert.rejects(
    () => writeMcpConnections({ homeDir: HOME, fs: fakeFs(files), records: [['a', { key: 'a' }]] }),
    (error) => error instanceof SyncError && error.code === 'INVALID_STORE',
  )
  assert.equal(files.get(PATH), '{not json')
})

test('writeMcpConnections refuses dangerous keys without wiping the existing store', async () => {
  const original = document({ keep: { key: 'keep' } })
  const files = new Map([[PATH, original]])
  const fs = fakeFs(files)
  await assert.rejects(
    () => writeMcpConnections({ homeDir: HOME, fs, records: [['__proto__', { key: '__proto__' }]] }),
    (error) => error instanceof SyncError && error.code === 'INVALID_RECORD',
  )
  assert.equal(files.get(PATH), original)
})

test('connectionsFromSnapshot drops prototype-pollution keys', () => {
  assert.deepEqual(
    connectionsFromSnapshot([
      { key: '__proto__', record: { key: '__proto__' } },
      { key: 'constructor', record: { key: 'constructor' } },
      { key: 'safe', record: { key: 'safe' } },
    ]),
    [['safe', { key: 'safe' }]],
  )
})

test('connectionsFromSnapshot keeps only usable pairs', () => {
  assert.deepEqual(connectionsFromSnapshot(undefined), [])
  assert.deepEqual(
    connectionsFromSnapshot([{ key: 'a', record: { key: 'a' } }, { key: '' }, 'junk', { key: 'b', record: 'x' }]),
    [['a', { key: 'a' }]],
  )
})
