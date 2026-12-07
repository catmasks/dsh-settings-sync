import test from 'node:test'
import assert from 'node:assert/strict'
import { homedir } from 'node:os'
import { createGitTransport, buildArgv, gitPrefix, repoUrl, scrub } from '../src/host/sync/git-transport.js'
import { SyncError } from '../src/host/core/errors.js'

function fakeSubprocess(overrides = {}) {
  const calls = []
  return {
    calls,
    subprocess: {
      async resolveExecutable(name) { return `/fake/bin/${name}` },
      spawn(spec) {
        calls.push(spec)
        return {
          done: Promise.resolve({ exitCode: 0, signal: null }),
          collected: {
            // Mirrors the real SubprocessOutputReader: readFrom returns a read
            // descriptor, NOT a string. A bare string here would hide the
            // "[object Object]" bug this fake is meant to catch.
            stdout: { readFrom: () => ({ text: overrides.stdout ?? '', nextOffset: 0, lossy: false }) },
            stderr: { readFrom: () => ({ text: overrides.stderr ?? '', nextOffset: 0, lossy: false }) },
          },
        }
      },
    },
  }
}

const opts = (subprocess) => ({ subprocess, workspacePath: 'D:/fake/workspace', repo: 'https://gitee.com/owner/repo.git', branch: 'main' })

test('repoUrl accepts full git URLs verbatim and rejects injection', () => {
  assert.equal(repoUrl('https://gitee.com/owner/repo.git'), 'https://gitee.com/owner/repo.git')
  assert.equal(repoUrl('https://github.com/u/r.git'), 'https://github.com/u/r.git')
  assert.equal(repoUrl('git@github.com:u/r.git'), 'git@github.com:u/r.git')
  assert.equal(repoUrl('ssh://git@gitlab.com/u/r.git'), 'ssh://git@gitlab.com/u/r.git')
  for (const bad of ['owner/repo', 'owner', '../x', 'a@b/c', '', 'ftp://host/x', 'https://u:p@host/x',
    'https://host/x y', 'https://host/x\ncmd', 'https://h/' + 'a'.repeat(600)]) {
    assert.throws(() => repoUrl(bad), (e) => e instanceof SyncError && e.code === 'INVALID_REPO')
  }
})

test('createGitTransport rejects branch names that could be parsed as git options or path escape', () => {
  const { subprocess } = fakeSubprocess()
  for (const bad of ['-x', '--upload-pack=sh', '-', '..', '..foo', 'foo..bar', '.hidden']) {
    assert.throws(
      () => createGitTransport({ ...opts(subprocess), branch: bad }),
      (e) => e instanceof SyncError && e.code === 'INVALID_BRANCH',
      `branch ${bad} should be rejected`,
    )
  }
  // Safe names, including a single interior dot, still work.
  assert.doesNotThrow(() => createGitTransport({ ...opts(subprocess), branch: 'release.1' }))
})

test('buildArgv enforces subcommand whitelist', () => {
  const prefix = gitPrefix('D:/fake/workspace', 'main')
  assert.deepEqual(buildArgv(prefix, 'fetch', ['origin']), [...prefix, 'fetch', 'origin'])
  assert.throws(() => buildArgv(prefix, 'pull'), (e) => e.code === 'SUBCOMMAND_NOT_ALLOWED')
})

test('git prefix has hooksPath to empty dir, no credential.helper/NUL, protocol.version=2', () => {
  const argv = gitPrefix('/workspace', 'main')
  const joined = argv.join(' ')
  assert.ok(joined.includes('core.hooksPath='))
  assert.ok(joined.includes('.settings-sync') && joined.includes('no-hooks'))
  assert.ok(!joined.includes('credential.helper'))
  assert.ok(!joined.includes('NUL'))
  assert.ok(joined.includes('protocol.version=2'))
})

test('transport spawns fixed argv: no credential.helper, no GIT_ASKPASS, only GIT_TERMINAL_PROMPT=0', async () => {
  const { subprocess, calls } = fakeSubprocess()
  const t = createGitTransport(opts(subprocess))
  await t.fetch()
  assert.equal(calls.length, 1)
  const spec = calls[0]
  assert.deepEqual(spec.env, { GIT_TERMINAL_PROMPT: '0' })
  assert.ok(!spec.env.GIT_ASKPASS)
  assert.ok(!spec.argv.some((a) => String(a).includes('credential.helper')))
  assert.ok(spec.argv.includes('fetch'))
  assert.equal(spec.stdio.stdin, 'ignore')
  assert.equal(typeof spec.stdio.stdout.maxBytes, 'number')
  assert.equal(typeof spec.graceMs, 'number')
})

test('transport read() uses git show with safe path; rejects traversal', async () => {
  const { subprocess, calls } = fakeSubprocess({ stdout: '{"a":1}' })
  const t = createGitTransport(opts(subprocess))
  const text = await t.read('settings/shared.json')
  assert.equal(text, '{"a":1}')
  assert.ok(calls[0].argv.includes('show'))
  assert.ok(calls[0].argv.some((a) => String(a).includes('refs/remotes/origin/main:settings/shared.json')))
  await assert.rejects(() => t.read('../secret'), (e) => e.code === 'INVALID_PATH')
})

test('transport nonzero exit throws GIT_FAILED with scrubbed stderr (no credentials echoed)', async () => {
  const { subprocess } = fakeSubprocess({ stderr: 'fatal: https://user:password@gitee.com/x denied token=abc123' })
  subprocess.spawn = () => ({
    done: Promise.resolve({ exitCode: 128, signal: null }),
    collected: { stdout: { readFrom: () => ({ text: '', nextOffset: 0, lossy: false }) }, stderr: { readFrom: () => ({ text: 'fatal: https://user:password@gitee.com/x denied token=abc123', nextOffset: 0, lossy: false }) } },
  })
  const t = createGitTransport(opts(subprocess))
  await assert.rejects(() => t.fetch(), (e) => {
    assert.equal(e.code, 'GIT_FAILED')
    assert.ok(!e.message.includes('password@gitee.com'))
    assert.ok(!e.message.includes('abc123'))
    return true
  })
})

test('transport commitAndPush writes each file then pushes with whitelisted subcommands only', async () => {
  const { subprocess, calls } = fakeSubprocess({ stdout: ' M settings/shared.json' })
  const t = createGitTransport(opts(subprocess))
  const pushed = await t.commitAndPush(['settings/shared.json'])
  assert.equal(pushed, true)
  const commands = calls.map((c) => c.argv[c.argv.indexOf('fetch') >= 0 ? 7 : 7])
  // argv layout: [exe, -c, path, -c, .., -c,.., -C, workspace, SUBCOMMAND, ...]
  const subcommands = calls.map((c) => c.argv[9])
  assert.deepEqual(subcommands, ['status', 'add', 'commit', 'push'])
  assert.ok(!subcommands.includes('pull'))
})

test('transport aborts a hanging git with GIT_TIMEOUT (no credential prompt hang)', async () => {
  const { subprocess } = fakeSubprocess()
  subprocess.spawn = (spec) => ({
    done: new Promise((resolve) => {
      spec.signal.addEventListener('abort', () => {
        const error = new Error('aborted')
        error.name = 'AbortError'
        rejectDone(error)
      })
      function rejectDone(e) { resolve({ exitCode: null, signal: 'SIGTERM', error: e }) }
    }),
    collected: { stdout: { readFrom: () => ({ text: '', nextOffset: 0, lossy: false }) }, stderr: { readFrom: () => ({ text: '', nextOffset: 0, lossy: false }) } },
  })
  const t = createGitTransport({ ...opts(subprocess), timeoutMs: 15 })
  await assert.rejects(() => t.fetch(), (e) => e.code === 'GIT_TIMEOUT')
})

test('scrub strips userinfo and secret-like query params', () => {
  const clean = scrub('see https://u:p@gitee.com/x?token=abcdef payload')
  assert.ok(!clean.includes('u:p@'))
  assert.ok(!clean.includes('abcdef'))
})

test('hasCredentialHelper reads git config only (never fill), reports true when configured', async () => {
  const { subprocess, calls } = fakeSubprocess({ stdout: 'manager\n' })
  const t = createGitTransport(opts(subprocess))
  assert.equal(await t.hasCredentialHelper(), true)
  // Exactly one git call: config --get-all credential.helper; no `credential` subcommand.
  assert.equal(calls.length, 1)
  const argv = calls[0].argv
  assert.deepEqual(argv.slice(1), ['config', '--get-all', 'credential.helper'])
  assert.ok(!argv.includes('fill'))
})

// Regression: on a fresh install the workspace directory does not exist yet, and
// `git -C <missing dir> config ...` exits 128 ("cannot change to ..."), which was
// misreported as "no credential helper" on a machine that had one configured.
// The probe must therefore never pass -C and must run in an existing cwd.
test('credential probe never passes -C and runs in an existing cwd', async () => {
  const { subprocess, calls } = fakeSubprocess({ stdout: 'manager\n' })
  const t = createGitTransport(opts(subprocess))
  assert.deepEqual(await t.credentialHelperNames(), ['manager'])
  assert.equal(calls.length, 1)
  const argv = calls[0].argv
  assert.ok(!argv.includes('-C'), 'probe must not use -C')
  assert.ok(!argv.includes('D:/fake/workspace'), 'probe must not reference the workspace')
  assert.equal(calls[0].cwd, homedir())
})

test('credentialHelperNames splits multiple helpers and ignores blank lines', async () => {
  const { subprocess } = fakeSubprocess({ stdout: 'manager\n\nwincred\n' })
  const t = createGitTransport(opts(subprocess))
  assert.deepEqual(await t.credentialHelperNames(), ['manager', 'wincred'])
})

test('hasCredentialHelper returns false when git config exits non-zero (no helper)', async () => {
  const { subprocess } = fakeSubprocess()
  subprocess.spawn = () => ({
    done: Promise.resolve({ exitCode: 1, signal: null }),
    collected: { stdout: { readFrom: () => ({ text: '', nextOffset: 0, lossy: false }) }, stderr: { readFrom: () => ({ text: '', nextOffset: 0, lossy: false }) } },
  })
  const t = createGitTransport(opts(subprocess))
  assert.equal(await t.hasCredentialHelper(), false)
})

// Regression: an empty remote has no refs/heads/<branch>, and `git ls-remote --exit-code`
// exits 2 in that case. verifyReachable must therefore probe reachability only.
test('verifyReachable runs ls-remote origin without --exit-code and without a branch refspec', async () => {
  const { subprocess, calls } = fakeSubprocess()
  const t = createGitTransport(opts(subprocess))
  await t.verifyReachable()
  assert.equal(calls.length, 1)
  const argv = calls[0].argv
  assert.equal(argv[9], 'ls-remote')
  assert.deepEqual(argv.slice(10), ['origin'])
  assert.ok(!argv.includes('--exit-code'))
  assert.ok(!argv.some((a) => String(a).startsWith('refs/heads/')))
})

// Regression: `git fetch origin <branch>` exits 128 ("couldn't find remote ref") on a
// brand-new empty remote, breaking the first push. Fetching without a refspec uses
// remote.origin.fetch and succeeds on an empty remote.
test('fetch asks for the whole remote-tracking set, never a single branch refspec', async () => {
  const { subprocess, calls } = fakeSubprocess()
  const t = createGitTransport(opts(subprocess))
  await t.fetch()
  const argv = calls[0].argv
  assert.equal(argv[9], 'fetch')
  assert.deepEqual(argv.slice(10), ['--no-tags', 'origin'])
  assert.ok(!argv.slice(10).includes('main'))
})

test('hasCredentialHelper propagates unexpected errors, never swallows', async () => {
  const { subprocess } = fakeSubprocess()
  subprocess.resolveExecutable = async () => { throw new Error('no git') }
  const t = createGitTransport(opts(subprocess))
  await assert.rejects(() => t.hasCredentialHelper(), /no git/)
})


// Regression: the reader returns a read descriptor, not a string. Coercing it
// used to publish a credential helper literally named "[object Object]" and
// turned every stderr message into "[object Object]".
test('transport reads stdout/stderr from the read descriptor, never the raw value', async () => {
  const { subprocess } = fakeSubprocess({ stdout: 'manager\n' })
  // A reader that returns an object with a truthy toString trap: any code path
  // that stringifies the descriptor instead of reading `.text` yields garbage.
  const descriptor = { text: 'manager\n', nextOffset: 8, lossy: false }
  subprocess.spawn = () => ({
    done: Promise.resolve({ exitCode: 0, signal: null }),
    collected: {
      stdout: { readFrom: () => descriptor },
      stderr: { readFrom: () => ({ text: '', nextOffset: 0, lossy: false }) },
    },
  })
  const t = createGitTransport(opts(subprocess))
  assert.deepEqual(await t.credentialHelperNames(), ['manager'])
})

test('gitExecutable defaults to auto-detect and resolves through PATH', async () => {
  const { subprocess } = fakeSubprocess()
  const t = createGitTransport(opts(subprocess))
  assert.equal(t.gitExecutable, '')
  assert.equal(await t.resolvedExecutable(), '/fake/bin/git')
})

test('gitExecutable override is used verbatim and skips PATH resolution', async () => {
  const { subprocess, calls } = fakeSubprocess()
  let resolveCalls = 0
  const inner = subprocess.resolveExecutable
  subprocess.resolveExecutable = async (name) => { resolveCalls += 1; return inner(name) }
  const t = createGitTransport({ ...opts(subprocess), gitExecutable: 'D:/DevTools/Git/cmd/git.exe' })
  assert.equal(t.gitExecutable, 'D:/DevTools/Git/cmd/git.exe')
  assert.equal(await t.resolvedExecutable(), 'D:/DevTools/Git/cmd/git.exe')
  assert.equal(resolveCalls, 0)
  await t.fetch()
  assert.equal(calls[0].argv[0], 'D:/DevTools/Git/cmd/git.exe')
})

test('gitExecutable rejects a relative path instead of guessing a cwd', () => {
  const { subprocess } = fakeSubprocess()
  assert.throws(
    () => createGitTransport({ ...opts(subprocess), gitExecutable: 'git' }),
    (e) => e instanceof SyncError && e.code === 'INVALID_GIT_PATH',
  )
  assert.throws(
    () => createGitTransport({ ...opts(subprocess), gitExecutable: './git.exe' }),
    (e) => e instanceof SyncError && e.code === 'INVALID_GIT_PATH',
  )
})

test('gitVersion reports the resolved binary version', async () => {
  const { subprocess, calls } = fakeSubprocess()
  subprocess.spawn = (spec) => {
    calls.push(spec)
    return {
      done: Promise.resolve({ exitCode: 0, signal: null }),
      collected: {
        stdout: { readFrom: () => ({ text: 'git version 2.56.0.windows.2\n', nextOffset: 0, lossy: false }) },
        stderr: { readFrom: () => ({ text: '', nextOffset: 0, lossy: false }) },
      },
    }
  }
  const t = createGitTransport({ ...opts(subprocess), gitExecutable: 'D:/DevTools/Git/cmd/git.exe' })
  assert.equal(await t.gitVersion(), 'git version 2.56.0.windows.2')
  assert.deepEqual(calls[0].argv.slice(1), ['--version'])
  assert.equal(calls[0].cwd, homedir())
})

test('missing git surfaces EXECUTABLE_NOT_FOUND with the underlying reason', async () => {
  const { subprocess } = fakeSubprocess()
  subprocess.resolveExecutable = async () => { throw new Error('not on PATH') }
  const t = createGitTransport(opts(subprocess))
  await assert.rejects(() => t.fetch(), (e) => {
    assert.equal(e.code, 'EXECUTABLE_NOT_FOUND')
    assert.ok(e.message.includes('not on PATH'))
    return true
  })
})

test('an empty repo still allows read-only diagnostics but blocks every remote call', async () => {
  // The environment card must answer "which git runs / is a helper configured"
  // even before the repository field is filled in. Everything that talks to a
  // remote must still refuse, so the failure lands on the sync that needs it.
  const { subprocess } = fakeSubprocess({ stdout: 'git version 2.56.0.windows.2\n' })
  const t = createGitTransport({ ...opts(subprocess), repo: '' })

  assert.equal(t.url, '')
  assert.equal(await t.gitVersion(), 'git version 2.56.0.windows.2')

  for (const call of [() => t.init(), () => t.fetch(), () => t.verifyReachable(), () => t.read('manifest.json')]) {
    await assert.rejects(call, (e) => {
      assert.equal(e.code, 'INVALID_REPO')
      return true
    })
  }
})

test('a whitespace-only repo is treated as unset, not as a URL', () => {
  const { subprocess } = fakeSubprocess()
  const t = createGitTransport({ ...opts(subprocess), repo: '   ' })
  assert.equal(t.url, '')
})

// 按调用顺序给出退出码与输出。历史探测的答案完全由"第几次 git 调用返回什么"
// 决定，所以这里必须能逐次回放，而不是一个全局的 overrides。
function scriptedSubprocess(script) {
  const calls = []
  let index = 0
  return {
    calls,
    subprocess: {
      async resolveExecutable(name) { return `/fake/bin/${name}` },
      spawn(spec) {
        calls.push(spec)
        const step = script[index] ?? { exitCode: 0 }
        index += 1
        const stdout = step.stdout ?? ''
        const stderr = step.stderr ?? ''
        return {
          done: Promise.resolve({ exitCode: step.exitCode ?? 0, signal: null }),
          collected: {
            stdout: { readFrom: () => ({ text: stdout, nextOffset: 0, lossy: false }) },
            stderr: { readFrom: () => ({ text: stderr, nextOffset: 0, lossy: false }) },
          },
        }
      },
    },
  }
}

const subcommandOf = (spec) => spec.argv[spec.argv.indexOf('-C') + 2]

test('historyState reports no-remote when the remote branch has no commit yet', async () => {
  // rev-parse 失败 = 远端还没有这个分支，怎么推都是快进。
  const { subprocess } = scriptedSubprocess([{ exitCode: 128, stderr: 'fatal: bad revision' }])
  const t = createGitTransport(opts(subprocess))
  assert.equal(await t.historyState(), 'no-remote')
})

test('historyState reports unrelated when this machine has no commit at all', async () => {
  // 刚 init 完、还没 commit：HEAD 不存在，即将造出一个根提交，与远端必然无关。
  const { subprocess } = scriptedSubprocess([
    { exitCode: 0, stdout: 'aaaaaaaaaaaaaaaa\n' }, // rev-parse refs/remotes/origin/main
    { exitCode: 128, stderr: 'fatal: Not a valid object name HEAD' }, // rev-parse HEAD
  ])
  const t = createGitTransport(opts(subprocess))
  assert.equal(await t.historyState(), 'unrelated')
})

test('historyState reports fast-forward when the remote is an ancestor of HEAD', async () => {
  const { subprocess, calls } = scriptedSubprocess([
    { exitCode: 0, stdout: 'aaaa\n' },
    { exitCode: 0, stdout: 'bbbb\n' },
    { exitCode: 0, stdout: '' }, // merge-base --is-ancestor: exit 0 = 祖先
  ])
  const t = createGitTransport(opts(subprocess))
  assert.equal(await t.historyState(), 'fast-forward')
  assert.equal(subcommandOf(calls[2]), 'merge-base')
  assert.deepEqual(calls[2].argv.slice(-3), ['--is-ancestor', 'aaaa', 'bbbb'])
})

test('historyState separates diverged from unrelated by asking for a merge base', async () => {
  // exit 1 = "不是快进"，这是有答案的探测而不是失败：exec 必须接住它。
  const diverged = scriptedSubprocess([
    { exitCode: 0, stdout: 'aaaa\n' },
    { exitCode: 0, stdout: 'bbbb\n' },
    { exitCode: 1 }, // --is-ancestor: 不是祖先
    { exitCode: 0, stdout: 'cccc\n' }, // merge-base: 有共同祖先
  ])
  assert.equal(await createGitTransport(opts(diverged.subprocess)).historyState(), 'diverged')

  const unrelated = scriptedSubprocess([
    { exitCode: 0, stdout: 'aaaa\n' },
    { exitCode: 0, stdout: 'bbbb\n' },
    { exitCode: 1 },
    { exitCode: 1 }, // merge-base: 没有共同祖先
  ])
  assert.equal(await createGitTransport(opts(unrelated.subprocess)).historyState(), 'unrelated')
})

test('historyState never treats an allowed exit code as a git failure', async () => {
  // 回归：exec 过去对任何非 0 一律抛 GIT_FAILED，那会让 merge-base 的 1 变成
  // 用户可见的 "git merge-base exited with 1"。允许的退出码必须原样交回。
  const { subprocess } = scriptedSubprocess([
    { exitCode: 0, stdout: 'aaaa\n' },
    { exitCode: 0, stdout: 'bbbb\n' },
    { exitCode: 1, stderr: '' },
    { exitCode: 1, stderr: '' },
  ])
  const t = createGitTransport(opts(subprocess))
  await assert.doesNotReject(() => t.historyState())
})

test('adoptRemoteHistory resets --mixed onto the remote commit, never --hard', async () => {
  // --mixed 只挪 HEAD 与索引，工作区一个字节都不动。--soft 会把远端已有文件记成
  // 已删除，--hard 会直接抹掉工作区——两者都不能出现在这里。
  const { subprocess, calls } = scriptedSubprocess([{ exitCode: 0, stdout: 'aaaa\n' }])
  const t = createGitTransport(opts(subprocess))
  assert.equal(await t.adoptRemoteHistory(), 'aaaa')
  // 第 0 次是 rev-parse（先问远端在哪），第 1 次才是 reset。
  assert.equal(subcommandOf(calls[0]), 'rev-parse')
  assert.equal(subcommandOf(calls[1]), 'reset')
  assert.deepEqual(calls[1].argv.slice(-2), ['--mixed', 'aaaa'])
  assert.ok(!calls.some((spec) => spec.argv.includes('--hard') || spec.argv.includes('--soft')))
})

test('adoptRemoteHistory refuses when the remote has no commit to build on', async () => {
  const { subprocess } = scriptedSubprocess([{ exitCode: 128, stderr: 'fatal: bad revision' }])
  const t = createGitTransport(opts(subprocess))
  await assert.rejects(() => t.adoptRemoteHistory(), (e) => e.code === 'NO_REMOTE_HEAD')
})

test('the whitelist gains merge-base, reset and rm but still refuses pull/merge/rebase', () => {
  // 接续历史只需要这两个：一个只读探测，一个把 HEAD 挪到远端提交上。
  // pull / merge / rebase 会自己写工作区，必须继续挡在白名单外。
  // rm 只用于 --cached 摘索引，同样不碰工作区。
  const prefix = gitPrefix('D:/fake/workspace', 'main')
  for (const allowed of ['merge-base', 'reset', 'rm']) {
    assert.deepEqual(buildArgv(prefix, allowed), [...prefix, allowed])
  }
  for (const forbidden of ['pull', 'merge', 'rebase', 'checkout', 'clone']) {
    assert.throws(() => buildArgv(prefix, forbidden), (e) => e.code === 'SUBCOMMAND_NOT_ALLOWED')
  }
})

test('trackedPaths reads the index with -z so a path with a space survives', async () => {
  // 差集靠这个列表算。用 -z 而不是按行切：路径里可能有空格或中文，
  // 按行切虽然也能用，但 -z 是 git 推荐的、不会被换行符骗到的形式。
  const { subprocess, calls } = scriptedSubprocess([
    { stdout: 'manifest.json\u0000skills/old skill/SKILL.md\u0000' },
  ])
  const t = createGitTransport(opts(subprocess))
  assert.deepEqual(await t.trackedPaths(), ['manifest.json', 'skills/old skill/SKILL.md'])
  const tail = calls[0].argv.slice(calls[0].argv.indexOf('-C') + 2)
  assert.deepEqual(tail, ['ls-files', '-z'])
})

test('trackedPaths on an empty index is an empty list, not a phantom entry', async () => {
  const { subprocess } = scriptedSubprocess([{ stdout: '' }])
  const t = createGitTransport(opts(subprocess))
  assert.deepEqual(await t.trackedPaths(), [])
})

test('stageRemovals asks git to drop the paths from the index, never from the worktree', async () => {
  const { subprocess, calls } = fakeSubprocess()
  const t = createGitTransport(opts(subprocess))
  const staged = await t.stageRemovals(['skills/old/SKILL.md', 'agent-presets/old.json'])
  assert.deepEqual(staged, ['skills/old/SKILL.md', 'agent-presets/old.json'])
  assert.equal(calls.length, 1)
  const tail = calls[0].argv.slice(calls[0].argv.indexOf('-C') + 2)
  assert.deepEqual(tail, ['rm', '--cached', '--force', '--ignore-unmatch', '--', 'skills/old/SKILL.md', 'agent-presets/old.json'])
  // --cached 是这条命令的全部意义：没有它 rm 会连工作区文件一起删掉。
  assert.ok(tail.includes('--cached'))
})

test('stageRemovals short-circuits on an empty list instead of running git', async () => {
  const { subprocess, calls } = fakeSubprocess()
  const t = createGitTransport(opts(subprocess))
  assert.deepEqual(await t.stageRemovals([]), [])
  assert.deepEqual(await t.stageRemovals(['', null, 7]), [])
  assert.equal(calls.length, 0)
})

test('stageRemovals refuses a path that escapes the workspace', async () => {
  const { subprocess, calls } = fakeSubprocess()
  const t = createGitTransport(opts(subprocess))
  await assert.rejects(() => t.stageRemovals(['../outside.txt']))
  assert.equal(calls.length, 0)
})

test('log reads the remote branch newest-first with a field separator, never the worktree', async () => {
  const { subprocess, calls } = scriptedSubprocess([
    {
      stdout:
        'aaaa1111\u001f2026-12-03T05:00:00+08:00\u001fsettings-sync: restore r3\n' +
        'cccc3333\u001f2026-12-03T03:45:08+08:00\u001fsettings-sync: backup r3\n' +
        '\n',
    },
  ])
  const t = createGitTransport(opts(subprocess))
  assert.deepEqual(await t.log({ limit: 2 }), [
    { sha: 'aaaa1111', at: '2026-12-03T05:00:00+08:00', subject: 'settings-sync: restore r3' },
    { sha: 'cccc3333', at: '2026-12-03T03:45:08+08:00', subject: 'settings-sync: backup r3' },
  ])
  const tail = calls[0].argv.slice(calls[0].argv.indexOf('-C') + 2)
  assert.equal(tail[0], 'log')
  assert.ok(tail.includes('--max-count=2'))
  // 只看远端分支：本机那条历史与仓库无关时，混进来会让列表对不上真正推上去的版本。
  assert.equal(tail[tail.length - 1], 'refs/remotes/origin/main')
})

test('log on a repository with no commits is an empty list, not a failure', async () => {
  const { subprocess } = scriptedSubprocess([{ exitCode: 128, stderr: 'fatal: your current branch does not have any commits yet' }])
  const t = createGitTransport(opts(subprocess))
  assert.deepEqual(await t.log(), [])
})

test('log clamps an absurd limit instead of passing it to git', async () => {
  const { subprocess, calls } = scriptedSubprocess([{ stdout: '' }])
  const t = createGitTransport(opts(subprocess))
  await t.log({ limit: 100000 })
  const tail = calls[0].argv.slice(calls[0].argv.indexOf('-C') + 2)
  assert.ok(tail.includes('--max-count=500'))
})

test('readAt reads a blob out of one specific commit', async () => {
  const { subprocess, calls } = scriptedSubprocess([{ stdout: '{"revision":3}' }])
  const t = createGitTransport(opts(subprocess))
  assert.equal(await t.readAt('aaaa1111', 'manifest.json'), '{"revision":3}')
  const tail = calls[0].argv.slice(calls[0].argv.indexOf('-C') + 2)
  assert.deepEqual(tail, ['show', 'aaaa1111:manifest.json'])
})

test('readAt refuses anything that is not a commit id', async () => {
  const { subprocess, calls } = fakeSubprocess()
  const t = createGitTransport(opts(subprocess))
  for (const bad of ['', 'HEAD', 'main', 'refs/remotes/origin/main', '--upload-pack=x']) {
    await assert.rejects(() => t.readAt(bad, 'manifest.json'), (e) => e.code === 'INVALID_COMMIT')
  }
  assert.equal(calls.length, 0)
})

test('readAt still validates the path it reads', async () => {
  const { subprocess, calls } = fakeSubprocess()
  const t = createGitTransport(opts(subprocess))
  await assert.rejects(() => t.readAt('aaaa1111', '../outside.json'))
  assert.equal(calls.length, 0)
})
