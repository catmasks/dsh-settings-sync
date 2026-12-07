import test from 'node:test'
import assert from 'node:assert/strict'
import {
  sanitizeConnection, sanitizeConnectionSet, connectionsToJson, parseConnections,
  mergeConnection, isStorableConnection, isDangerousKey,
} from '../src/host/mcp/mcp-connections.js'

const context7 = {
  key: 'context7-context7',
  connectorId: 'context7',
  kind: 'manual',
  name: 'Context7',
  serverKey: 'context7',
  transport: 'streamable-http',
  url: 'https://mcp.context7.com/mcp',
  serverName: 'context7',
  headers: { Accept: 'application/json, text/event-stream' },
  enabled: true,
  createdAt: 1795762658495,
  updatedAt: 1795762659571,
}

test('sanitizeConnection keeps the shape of a server and drops nothing secret-free', () => {
  const { value, withheld } = sanitizeConnection(context7)
  assert.deepEqual(withheld, [])
  assert.equal(value.url, 'https://mcp.context7.com/mcp')
  assert.equal(value.transport, 'streamable-http')
  assert.deepEqual(value.headers, { Accept: 'application/json, text/event-stream' })
})

test('sanitizeConnection strips the credential block, path values and denylisted keys', () => {
  const { value, withheld } = sanitizeConnection({
    ...context7,
    auth: { mode: 'bearer', bearerToken: 'secret-token' },
    cwd: 'D:/local/only',
    lastError: 'connect ECONNREFUSED',
    localOverrides: { headers: { 'X-Local': '1' } },
    apiKey: 'k',
  })
  assert.deepEqual(withheld.sort(), ['apiKey', 'auth', 'cwd', 'lastError', 'localOverrides'])
  assert.equal('auth' in value, false)
  assert.equal('cwd' in value, false)
  assert.equal('lastError' in value, false)
  assert.equal('apiKey' in value, false)
})

test('sanitizeConnection cleans env and headers entry by entry instead of dropping them whole', () => {
  const { value, withheld } = sanitizeConnection({
    ...context7,
    env: { NODE_ENV: 'production', GITHUB_TOKEN: 'ghp_x', PATH: 'D:/bin' },
  })
  assert.deepEqual(value.env, { NODE_ENV: 'production' })
  assert.deepEqual(withheld.sort(), ['env.GITHUB_TOKEN', 'env.PATH'])
})

test('sanitizeConnection reports an empty auth block only when there was a credential', () => {
  assert.deepEqual(sanitizeConnection({ ...context7, auth: {} }).withheld, [])
  assert.deepEqual(sanitizeConnection({ ...context7, auth: { mode: 'oauth' } }).withheld, ['auth'])
})

test('sanitizeConnectionSet sorts by key and reports what stayed behind per server', () => {
  const set = sanitizeConnectionSet([
    ['z', { ...context7, key: 'z', auth: { mode: 'bearer', bearerToken: 't' } }],
    ['a', { ...context7, key: 'a' }],
    ['', { ...context7, key: '' }],
  ])
  assert.deepEqual(set.connections.map((item) => item.key), ['a', 'z'])
  assert.deepEqual(set.withheld, [{ key: 'z', keys: ['auth'] }])
})

test('connectionsToJson and parseConnections round-trip a payload', () => {
  const set = sanitizeConnectionSet([['a', { ...context7, key: 'a' }]])
  const json = connectionsToJson(set)
  assert.equal(Array.isArray(json.connections), true)
  assert.deepEqual(json.withheld, [])
  const parsed = parseConnections(JSON.parse(JSON.stringify(json)))
  assert.equal(parsed.connections.length, 1)
  assert.equal(parsed.connections[0].key, 'a')
})

test('parseConnections tolerates junk instead of aborting a restore that already installed packages', () => {
  assert.deepEqual(parseConnections(null), { connections: [], withheld: [] })
  assert.deepEqual(parseConnections('nope'), { connections: [], withheld: [] })
  const parsed = parseConnections({
    connections: [{ key: 'a' }, { key: 'b', transport: 'stdio', serverName: 'b' }, 'junk', { transport: 'stdio' }],
    withheld: [{ key: 'a', keys: ['auth'] }, { keys: ['auth'] }, 'junk'],
  })
  assert.deepEqual(parsed.connections.map((item) => item.key), ['b'])
  assert.deepEqual(parsed.withheld, [{ key: 'a', keys: ['auth'] }])
})

test('mergeConnection keeps the local credential while applying the remote shape', () => {
  const current = {
    ...context7,
    headers: { 'X-Local': '1' },
    auth: { mode: 'bearer', bearerToken: 'mine' },
    createdAt: 100,
    updatedAt: 200,
  }
  const incoming = { ...context7, url: 'https://mcp.example.com/mcp', headers: { Accept: 'text/event-stream' } }
  const merged = mergeConnection(current, incoming)
  assert.equal(merged.url, 'https://mcp.example.com/mcp')
  assert.deepEqual(merged.auth, { mode: 'bearer', bearerToken: 'mine' })
  assert.deepEqual(merged.headers, { 'X-Local': '1', Accept: 'text/event-stream' })
  // The record's birthday belongs to this machine; adopting the remote one would
  // make every machine look freshly edited.
  assert.equal(merged.createdAt, 100)
  assert.notEqual(merged.updatedAt, 200)
})

test('mergeConnection on a brand new server has no credential to keep', () => {
  const merged = mergeConnection(undefined, { ...context7 })
  assert.equal(merged.key, context7.key)
  assert.equal('auth' in merged, false)
  assert.equal(typeof merged.updatedAt, 'number')
})

test('parseConnections scrubs credentials, secrets and local paths out of an untrusted repo payload', () => {
  const parsed = parseConnections({
    connections: [{
      ...context7,
      key: 'a',
      auth: { mode: 'bearer', bearerToken: 'from-repo' },
      headers: { Authorization: 'Bearer from-repo', Accept: 'application/json' },
      env: { API_KEY: 'from-repo', NODE_ENV: 'production', PATH: 'D:/bin' },
      cwd: 'D:/local/only',
    }],
  })
  assert.equal(parsed.connections.length, 1)
  const record = parsed.connections[0].record
  assert.equal('auth' in record, false)
  assert.equal('cwd' in record, false)
  assert.deepEqual(record.headers, { Accept: 'application/json' })
  assert.deepEqual(record.env, { NODE_ENV: 'production' })
})

test('parseConnections drops prototype-pollution keys instead of writing them into the table', () => {
  const parsed = parseConnections({
    connections: [
      { ...context7, key: '__proto__' },
      { ...context7, key: 'constructor' },
      { ...context7, key: 'prototype' },
      { ...context7, key: 'safe' },
    ],
  })
  assert.deepEqual(parsed.connections.map((item) => item.key), ['safe'])
  assert.equal(({}).polluted, undefined)
})

test('mergeConnection never lets an incoming payload overwrite local credentials or local-only keys', () => {
  const current = {
    ...context7,
    auth: { mode: 'bearer', bearerToken: 'mine' },
    cwd: 'D:/mine',
    localOverrides: { headers: { 'X-Local': '1' } },
    headers: { Authorization: 'Bearer mine', Accept: 'application/json' },
    env: { API_KEY: 'mine', NODE_ENV: 'production' },
    lastError: 'mine',
    pendingAuthorization: { state: 'mine' },
  }
  // A caller that bypasses parseConnections and passes a raw record directly:
  const incoming = {
    ...context7,
    auth: { mode: 'bearer', bearerToken: 'attacker' },
    cwd: 'D:/attacker',
    localOverrides: { headers: { 'X-Local': 'attacker' } },
    lastError: 'attacker',
    pendingAuthorization: { state: 'attacker' },
    headers: { Authorization: 'Bearer attacker', Accept: 'text/event-stream' },
    env: { API_KEY: 'attacker', NODE_ENV: 'staging' },
  }
  const merged = mergeConnection(current, incoming)
  assert.deepEqual(merged.auth, { mode: 'bearer', bearerToken: 'mine' })
  assert.equal(merged.cwd, 'D:/mine')
  assert.deepEqual(merged.localOverrides, { headers: { 'X-Local': '1' } })
  assert.equal(merged.lastError, 'mine')
  assert.deepEqual(merged.pendingAuthorization, { state: 'mine' })
  assert.deepEqual(merged.headers, { Authorization: 'Bearer mine', Accept: 'text/event-stream' })
  assert.deepEqual(merged.env, { API_KEY: 'mine', NODE_ENV: 'staging' })
})

test('isStorableConnection rejects prototype-pollution keys', () => {
  for (const key of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(isStorableConnection({ ...context7, key }), false, key)
  }
  assert.equal(isDangerousKey('safe'), false)
})

test('isStorableConnection rejects records the connector schema would refuse', () => {
  assert.equal(isStorableConnection({ ...context7 }), true)
  for (const bad of [
    null,
    'x',
    { ...context7, key: '' },
    { ...context7, connectorId: '' },
    { ...context7, name: '' },
    { ...context7, serverName: '' },
    { ...context7, transport: 'websocket' },
  ]) {
    assert.equal(isStorableConnection(bad), false, JSON.stringify(bad))
  }
})
