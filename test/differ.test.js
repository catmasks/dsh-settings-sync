import test from 'node:test'
import assert from 'node:assert/strict'
import { compareFile, planRestore, hasChanges, hashMapFromManifest, unresolvedConflicts } from '../src/host/sync/differ.js'

test('compareFile classifies four states', () => {
  assert.equal(compareFile('a', 'a', 'a', 'settings/shared.json'), 'equal')
  assert.equal(compareFile('a', 'a', 'b', 'settings/shared.json'), 'remote-changed')
  assert.equal(compareFile('a', 'b', 'a', 'settings/shared.json'), 'local-changed')
  assert.equal(compareFile('a', 'b', 'c', 'settings/shared.json'), 'conflict')
})

test('planRestore takes remote only for remote-changed and skips equal', () => {
  const planned = planRestore(
    { base: { 'settings/shared.json': 'a' }, local: { 'settings/shared.json': 'a' }, remote: { 'settings/shared.json': 'b' } },
  )
  assert.deepEqual(planned, [{ path: 'settings/shared.json', status: 'remote-changed', action: 'take-remote' }])
  assert.equal(hasChanges(planned), true)
  assert.equal(hasChanges(planRestore({ base: {}, local: {}, remote: {} })), false)
})

test('planRestore conflict: decisions come from per-path choices or an explicit default', () => {
  const args = {
    base: { 'plugins/foo.json': 'a', 'settings/shared.json': 'a' },
    local: { 'plugins/foo.json': 'b', 'settings/shared.json': 'b' },
    remote: { 'plugins/foo.json': 'c', 'settings/shared.json': 'c' },
  }
  // 逐条决策优先，两者都给的默认值不覆盖具体条目。
  const chosen = planRestore(args, { 'plugins/foo.json': 'cloud', 'settings/shared.json': 'local' })
  assert.equal(chosen.find((x) => x.path === 'plugins/foo.json').action, 'take-remote')
  assert.equal(chosen.find((x) => x.path === 'settings/shared.json').action, 'keep-local')

  // 定时恢复在「本机优先」下由调用方传 defaultChoice:'local' 自动裁决全部冲突。
  const automatic = planRestore(args, {}, { defaultChoice: 'local' })
  assert.equal(automatic.find((x) => x.path === 'plugins/foo.json').action, 'keep-local')
  assert.equal(automatic.find((x) => x.path === 'settings/shared.json').action, 'keep-local')

  // 手动恢复：没有任何选择时，规划器只报冲突、绝不替用户选边。
  const unresolved = planRestore(args, {})
  assert.deepEqual(
    unresolvedConflicts(unresolved).map((x) => x.path).sort(),
    ['plugins/foo.json', 'settings/shared.json'],
  )
})

test('a fully decided plan reports no unresolved conflicts', () => {
  const planned = planRestore(
    { base: { 'a.json': 'a' }, local: { 'a.json': 'b' }, remote: { 'a.json': 'c' } },
    { 'a.json': 'cloud' },
  )
  assert.deepEqual(unresolvedConflicts(planned), [])
  assert.equal(planned.find((x) => x.path === 'a.json').action, 'take-remote')
})

test('hashMapFromManifest maps path -> sha256', () => {
  const manifest = { entries: [{ path: 'settings/shared.json', sha256: 'abc' }] }
  assert.deepEqual(hashMapFromManifest(manifest), { 'settings/shared.json': 'abc' })
})
