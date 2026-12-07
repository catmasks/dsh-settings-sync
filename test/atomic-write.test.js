// 原子写：断电时目标文件要么是旧内容，要么是新内容，绝不会是半截。
//
// 这几条测试守的是「退化」这条边界：端口有 rename 就必须真的走临时文件，
// 没有 rename 就必须老实退回直接写而不是崩掉——状态层与各类测试注入的窄 fs
// 端口只保证 mkdir/readFile/writeFile，要求它们实现 rename 会把所有调用方
// 一起拖下水。

import test from 'node:test'
import assert from 'node:assert/strict'
import { writeFileAtomic, writeFileEnsuringDir } from '../src/host/core/atomic-write.js'

/** 记录每次调用顺序的假 fs。`order` 用来断言"先写临时文件、再改名"。 */
function recordingFs({ rename = true, failRename = false } = {}) {
  const order = []
  const files = new Map()
  const fs = {
    order,
    files,
    async writeFile(p, text) {
      order.push(['writeFile', p])
      files.set(p, text)
    },
  }
  if (rename) {
    fs.rename = async (from, to) => {
      order.push(['rename', from, to])
      if (failRename) throw Object.assign(new Error('EPERM: rename denied'), { code: 'EPERM' })
      // 改名是原子的：源消失、目标变成源的内容。
      if (!files.has(from)) throw Object.assign(new Error(`ENOENT: ${from}`), { code: 'ENOENT' })
      files.set(to, files.get(from))
      files.delete(from)
    }
  }
  fs.mkdir = async (p) => { order.push(['mkdir', p]) }
  fs.unlink = async (p) => { order.push(['unlink', p]); files.delete(p) }
  return fs
}

test('atomic write goes through a temp file and renames over the target', async () => {
  const fs = recordingFs()
  const full = 'D:/ws/remote/skills/demo/SKILL.md'
  const atomic = await writeFileAtomic(fs, full, 'new content')

  assert.equal(atomic, true)
  // 临时文件必须和目标同目录：跨文件系统的 rename 会退化成"复制再删除"，
  // 那就不再是原子的了。
  const write = fs.order.find(([op]) => op === 'writeFile')
  assert.notEqual(write[1], full, '绝不能直接写目标文件')
  // 以点开头：采集侧靠"隐藏文件"把写到一半的临时文件挡在仓库之外。
  assert.equal(write[1].startsWith('D:/ws/remote/skills/demo/.'), true, '临时文件必须是隐藏文件，且与目标同目录')
  assert.equal(write[1].includes('SKILL'), true, '保留原文件名便于识别')
  assert.equal(write[1].endsWith('.md'), true, '后缀要保留，便于按类型识别')
  // 目标最终拿到的是新内容，临时文件不残留。
  assert.equal(fs.files.get(full), 'new content')
  assert.equal(fs.files.size, 1)
})

test('a failed rename cleans up the temp file and reports the original error', async () => {
  // 临时文件留在目录里会被下一次采集当成技能资产收进仓库，也会让用户看到垃圾。
  const fs = recordingFs({ failRename: true })
  const full = 'D:/ws/remote/AGENTS.md'
  await assert.rejects(() => writeFileAtomic(fs, full, 'text'), (e) => e.code === 'EPERM')
  assert.equal(fs.files.size, 0, '目标与临时文件都不该留下新的东西')
})

test('a port without rename falls back to a direct write instead of throwing', async () => {
  // 窄 fs 端口（状态层与测试里的假实现）没有 rename。这里退化是显式的：
  // 返回 false 让调用方知情，而不是把整个插件拒之门外。
  const fs = recordingFs({ rename: false })
  const full = 'D:/ws/remote/settings/plugins/dsh-pet.json'
  const atomic = await writeFileAtomic(fs, full, '{"theme":"dark"}')

  assert.equal(atomic, false)
  assert.equal(fs.files.get(full), '{"theme":"dark"}')
  assert.equal(fs.order.length, 1, '只用 writeFile 一次')
})

test('writeFileEnsuringDir creates the parent before writing', async () => {
  const fs = recordingFs()
  const full = 'D:/home/skills/demo/SKILL.md'
  await writeFileEnsuringDir(fs, full, 'body')

  assert.deepEqual(fs.order[0], ['mkdir', 'D:/home/skills/demo'])
  assert.equal(fs.files.get(full), 'body')
})

test('temp names are unique, so two writes to the same path never collide', async () => {
  // 并发写同一路径时若临时文件名相同，一次写的 rename 会把另一次写的临时文件
  // 一起带走，结果是两次都"成功"却只剩一份内容。
  const fs = recordingFs()
  const full = 'D:/ws/remote/prompts/prompts.json'
  await writeFileAtomic(fs, full, 'a')
  await writeFileAtomic(fs, full, 'b')

  const temps = fs.order.filter(([op]) => op === 'writeFile').map(([, p]) => p)
  assert.equal(temps.length, 2)
  assert.notEqual(temps[0], temps[1])
})
