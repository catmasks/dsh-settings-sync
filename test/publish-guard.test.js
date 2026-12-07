import assert from 'node:assert/strict'
import test from 'node:test'

import { createPublishGuard, signatureOf } from '../src/host/core/publish-guard.js'

test('a payload is never a duplicate before anything was published', () => {
  const guard = createPublishGuard(['checkedAt'])
  assert.equal(guard.isDuplicate({ revision: 1 }), false)
})

test('only the timestamp changing counts as a duplicate', () => {
  // 这是回环的成因：内容一样、时间戳不同。以前每轮都写，于是写下去又触发下一轮。
  const guard = createPublishGuard(['checkedAt'])
  guard.remember({ revision: 14, checkedAt: 1000, pending: [] })
  assert.equal(guard.isDuplicate({ revision: 14, checkedAt: 2000, pending: [] }), true)
})

test('a real content change is still published', () => {
  const guard = createPublishGuard(['checkedAt'])
  guard.remember({ revision: 14, checkedAt: 1000, pending: [] })
  assert.equal(guard.isDuplicate({ revision: 15, checkedAt: 2000, pending: [] }), false)
  assert.equal(guard.isDuplicate({ revision: 14, checkedAt: 2000, pending: ['x'] }), false)
})

test('remember is the only thing that marks a payload published (failed publish retries)', () => {
  // 契约：调用方只在写入成功后才 remember()。守卫自己不猜测写入结果，
  // 所以只要没 remember，同一份内容再来一次仍不算重复——失败后能重试。
  const guard = createPublishGuard(['checkedAt'])
  assert.equal(guard.isDuplicate({ revision: 1, checkedAt: 1 }), false)
  assert.equal(guard.isDuplicate({ revision: 1, checkedAt: 2 }), false)
  guard.remember({ revision: 1, checkedAt: 3 })
  assert.equal(guard.isDuplicate({ revision: 1, checkedAt: 4 }), true)
})

test('several timestamp fields can be dropped at once', () => {
  const guard = createPublishGuard(['at', 'checkedAt'])
  guard.remember({ commits: [], at: 1, checkedAt: 2 })
  assert.equal(guard.isDuplicate({ commits: [], at: 9, checkedAt: 8 }), true)
})

test('signatureOf ignores only the named root keys and keeps the rest', () => {
  assert.equal(
    signatureOf({ at: 1, kind: 'backup' }, new Set(['at'])),
    JSON.stringify({ kind: 'backup' }),
  )
  // 嵌套的同名字段是数据，不能被剔除。commits 的每条记录都带自己的 at，
  // 那是提交时间，不是"这次读于何时"。
  assert.equal(
    signatureOf({ at: 1, commits: [{ at: 9, sha: 'abc' }] }, new Set(['at'])),
    JSON.stringify({ commits: [{ at: 9, sha: 'abc' }] }),
  )
})

test('key order does not change the signature', () => {
  const a = signatureOf({ revision: 1, pending: [], checkedAt: 1 }, new Set(['checkedAt']))
  const b = signatureOf({ checkedAt: 2, pending: [], revision: 1 }, new Set(['checkedAt']))
  assert.equal(a, b)
  const guard = createPublishGuard(['checkedAt'])
  guard.remember({ revision: 1, pending: [], checkedAt: 1 })
  assert.equal(guard.isDuplicate({ checkedAt: 2, pending: [], revision: 1 }), true)
})
