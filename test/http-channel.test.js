import test from 'node:test'
import assert from 'node:assert/strict'
import { createPanelChannel } from '../src/host/panel/http-channel.js'
import { PANEL_API_MAX_BODY_BYTES, PANEL_API_PREFIX, PANEL_CHANNELS } from '../src/host/core/constants.js'
import { createDomainSpec } from '../src/host/core/store-spec.js'

function fakeDomain() {
  const rows = new Map()
  return {
    rows,
    table: () => ({
      get: (key) => rows.get(key),
      put: async (key, row) => { rows.set(key, row) },
    }),
  }
}

function fakeWebServer() {
  const routes = new Map()
  return {
    routes,
    register: (route) => {
      routes.set(`${route.kind}:${route.path}`, route)
      return () => routes.delete(`${route.kind}:${route.path}`)
    },
  }
}

function fakeResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: '',
    setHeader(name, value) { this.headers[name] = value },
    end(body) { this.body = body === undefined ? '' : String(body) },
  }
}

function fakeRequest({ method = 'GET', body = '', headers = {} } = {}) {
  const chunks = body === '' ? [] : [Buffer.from(body, 'utf8')]
  return {
    method,
    headers,
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) yield chunk
    },
  }
}

async function invoke(route, request) {
  const res = fakeResponse()
  await route.handler(request, res)
  return { status: res.statusCode, headers: res.headers, body: res.body === '' ? null : JSON.parse(res.body) }
}

function setup() {
  const webServer = fakeWebServer()
  const domain = fakeDomain()
  const actions = []
  const triggers = []
  const errors = []
  const dispose = createPanelChannel({
    webServer,
    getDomain: async () => domain,
    onAction: async (payload) => { actions.push(payload) },
    onTrigger: async (kind) => { triggers.push(kind) },
    onError: (stage, error) => { errors.push([stage, error.message]) },
  })
  const stateRoute = webServer.routes.get(`exact:${PANEL_API_PREFIX}/state`)
  const actionRoute = webServer.routes.get(`exact:${PANEL_API_PREFIX}/action`)
  const triggerRoute = webServer.routes.get(`exact:${PANEL_API_PREFIX}/trigger`)
  return { webServer, domain, actions, triggers, errors, dispose, stateRoute, actionRoute, triggerRoute }
}

test('registers only exact authenticated routes and releases them on dispose', () => {
  const { webServer, dispose } = setup()
  assert.equal(webServer.routes.size, 3)
  for (const route of webServer.routes.values()) {
    assert.equal(route.kind, 'exact')
    assert.equal(route.auth, 'required')
  }
  dispose()
  assert.equal(webServer.routes.size, 0)
})

test('state returns only published channels from the storage domain', async () => {
  const { domain, stateRoute } = setup()
  assert.deepEqual((await invoke(stateRoute, fakeRequest())).body, { ok: true, value: {} })
  const schema = createDomainSpec().tables.panel_channel.valueSchema
  domain.rows.set(PANEL_CHANNELS.syncState, schema.parse({ value: '{"hasBaseline":true}', at: 1 }))
  domain.rows.set(PANEL_CHANNELS.commits, schema.parse({ value: '{"commits":[]}', at: 2 }))
  const { status, headers, body } = await invoke(stateRoute, fakeRequest())
  assert.equal(status, 200)
  assert.equal(headers['cache-control'], 'no-store')
  assert.equal(headers['x-content-type-options'], 'nosniff')
  assert.deepEqual(body, {
    ok: true,
    value: { syncState: '{"hasBaseline":true}', commits: '{"commits":[]}' },
  })
  assert.equal((await invoke(stateRoute, fakeRequest({ method: 'POST' }))).status, 405)
})

test('action accepts validated requests and rejects malformed or oversized bodies', async () => {
  const { actions, errors, actionRoute } = setup()
  const ok = await invoke(actionRoute, fakeRequest({
    method: 'POST',
    body: JSON.stringify({ nonce: 123, id: 'backup', arg: '' }),
  }))
  assert.equal(ok.status, 200)
  assert.deepEqual(ok.body, { ok: true })
  assert.deepEqual(actions, [{ nonce: 123, id: 'backup', arg: '' }])

  for (const body of ['', 'not-json', '{}', JSON.stringify({ nonce: 0, id: 'backup' }), JSON.stringify({ nonce: 1, id: 5 })]) {
    const res = await invoke(actionRoute, fakeRequest({ method: 'POST', body }))
    assert.equal(res.status, 400, `body ${body} should be rejected`)
    assert.deepEqual(res.body, { ok: false, error: 'bad-request' })
  }
  assert.deepEqual(errors.map(([stage]) => stage), ['panel-action-read', 'panel-action-read'])

  const big = await invoke(actionRoute, fakeRequest({
    method: 'POST',
    body: JSON.stringify({ nonce: 1, id: 'x', arg: 'a'.repeat(PANEL_API_MAX_BODY_BYTES) }),
    headers: { 'content-length': String(PANEL_API_MAX_BODY_BYTES + 100) },
  }))
  assert.equal(big.status, 400)
  assert.equal((await invoke(actionRoute, fakeRequest({ method: 'GET' }))).status, 405)
})

test('trigger accepts only the whitelisted kinds and awaits the host handler', async () => {
  const { triggers, triggerRoute } = setup()
  for (const kind of ['git-probe', 'open-logs']) {
    const res = await invoke(triggerRoute, fakeRequest({
      method: 'POST',
      body: JSON.stringify({ kind }),
    }))
    assert.equal(res.status, 200)
    assert.deepEqual(triggers, [kind])
    triggers.length = 0
  }
  for (const body of ['{}', JSON.stringify({ kind: 'delete-all' }), JSON.stringify({ kind: 'git-probe', extra: 1 })]) {
    assert.equal((await invoke(triggerRoute, fakeRequest({ method: 'POST', body }))).status, 400)
  }
  assert.deepEqual(triggers, [])
})

test('host handler failures become 500 without leaking error text', async () => {
  const webServer = fakeWebServer()
  const errors = []
  const dispose = createPanelChannel({
    webServer,
    getDomain: async () => fakeDomain(),
    onAction: async () => { throw new Error('secret-token-internal-detail') },
    onTrigger: async () => { throw new Error('secret-token-internal-detail') },
    onError: (stage, error) => { errors.push([stage, error.message]) },
  })
  const action = await invoke(webServer.routes.get(`exact:${PANEL_API_PREFIX}/action`), fakeRequest({
    method: 'POST',
    body: JSON.stringify({ nonce: 1, id: 'backup', arg: '' }),
  }))
  assert.equal(action.status, 500)
  assert.equal(action.body.body, undefined)
  assert.equal(JSON.stringify(action.body).includes('secret-token'), false)
  assert.deepEqual(errors[0], ['panel-action', 'secret-token-internal-detail'])
  dispose()
})
