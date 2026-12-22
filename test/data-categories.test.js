import test from 'node:test'
import assert from 'node:assert/strict'
import { dirname, join } from 'node:path'
import { createDataCollectors } from '../src/host/dsh/data-categories.js'
import { MAX_FILE_BYTES } from '../src/host/core/constants.js'

const HOME = join('D:', 'home') // 用盘符形式，Windows 下 isAbsolute 才为真

/** 一个够用的内存 fs：路径用 node:path 构造，跨平台一致。 */
function memFs(initial = {}) {
  const files = new Map(Object.entries(initial))
  const dirs = new Set([HOME])
  for (const path of files.keys()) {
    let dir = dirname(path)
    while (dir !== dirname(dir)) {
      dirs.add(dir)
      dir = dirname(dir)
    }
  }
  const entry = (name, full) => ({
    name,
    isSymbolicLink: () => false,
    isDirectory: () => dirs.has(full),
    isFile: () => files.has(full),
  })
  return {
    files,
    dirs,
    async readdir(dir) {
      const norm = dir.replace(/[\\/]+$/, '')
      const prefix = norm.endsWith(HOME) || norm.includes('\\') || norm.includes('/') ? norm + (norm.endsWith('\\') ? '' : '\\') : norm
      // 真实的 readdir 对不存在的目录抛 ENOENT；假 fs 也必须这样，否则
      // "目录不存在"与"目录为空"在采集层就分不开了。
      if (norm !== HOME && !dirs.has(norm)) {
        throw Object.assign(new Error(`ENOENT: ${norm}`), { code: 'ENOENT' })
      }
      const children = new Set()
      for (const d of dirs) {
        if (d.startsWith(prefix) && d !== norm) children.add(d.slice(prefix.length).split(/[\\/]/)[0])
      }
      for (const f of files.keys()) {
        if (f.startsWith(prefix)) children.add(f.slice(prefix.length).split(/[\\/]/)[0])
      }
      return [...children].map((name) => {
        const full = prefix + name
        return entry(name, full)
      })
    },
    async readFile(path) {
      if (!files.has(path)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      return files.get(path)
    },
    async writeFile(path, text) { files.set(path, text) },
    async mkdir(path) { dirs.add(path) },
  }
}

test('skills are collected from DSH_HOME/skills as all text files', async () => {
  // 技能不只是 SKILL.md：脚本、manifest、jsonl 参考都是技能的一部分，缺了就是空壳。
  const fs = memFs({
    [join(HOME, 'skills', 'a', 'SKILL.md')]: '# A',
    [join(HOME, 'skills', 'a', 'scripts', 'preview.mjs')]: 'console.log(1)',
    [join(HOME, 'skills', 'a', 'manifest.json')]: '{"name":"a"}',
    [join(HOME, 'skills', 'a', 'refs', 'log.jsonl')]: '{}\n',
    [join(HOME, 'skills', 'b.md')]: '# B',
    // 垃圾与二进制不该进备份。
    [join(HOME, 'skills', 'a', '.gitignore')]: 'node_modules',
    [join(HOME, 'skills', 'a', 'node_modules', 'dep', 'index.js')]: 'junk',
    [join(HOME, 'skills', 'a', 'logo.png')]: '\x89PNG\r\n\x1a\n',
  })
  const ports = createDataCollectors({ fs, homeDir: HOME })
  const out = await ports.readSkills()
  assert.deepEqual(Object.keys(out).sort(), [
    'skills/a/SKILL.md', 'skills/a/manifest.json', 'skills/a/refs/log.jsonl',
    'skills/a/scripts/preview.mjs', 'skills/b.md',
  ])
})

test('agent presets and AGENTS.md are collected', async () => {
  const fs = memFs({
    [join(HOME, '.agent-presets', 'dev', 'agent.cordis.yml')]: 'model: x',
    [join(HOME, '.agent-presets', 'dev', 'preset.yml')]: 'name: dev',
    [join(HOME, 'AGENTS.md')]: 'be helpful',
  })
  const ports = createDataCollectors({ fs, homeDir: HOME })
  assert.deepEqual(Object.keys(await ports.readAgentPresets()).sort(), [
    'agent-presets/dev/agent.cordis.yml', 'agent-presets/dev/preset.yml',
  ])
  assert.deepEqual(await ports.readAgentInstructions(), { 'agent-instructions/AGENTS.md': 'be helpful' })
})

test('missing directories yield undefined, never an empty file', async () => {
  const ports = createDataCollectors({ fs: memFs(), homeDir: HOME })
  assert.equal(await ports.readSkills(), undefined)
  assert.equal(await ports.readAgentPresets(), undefined)
  assert.equal(await ports.readAgentInstructions(), undefined)
  assert.equal(await ports.readPrompts(), undefined)
})

test('an existing but emptied directory yields an empty map, not undefined', async () => {
  // "这台机器没有 skills 目录"和"用户把技能全删了"必须分得开：前者要保住仓库里的
  // 旧技能，后者要让仓库跟着清空。都返回 undefined 的话，删光技能永远同步不出去。
  const fs = memFs()
  fs.dirs.add(join(HOME, 'skills'))
  fs.dirs.add(join(HOME, '.agent-presets'))
  const ports = createDataCollectors({ fs, homeDir: HOME })
  assert.deepEqual(await ports.readSkills(), {})
  assert.deepEqual(await ports.readAgentPresets(), {})
})

test('UI namespaces are filtered by the portable prefix list', async () => {
  const settings = {
    describeAll: async () => [
      { ns: 'pet', value: { a: 1 }, revision: 2 },
      { ns: 'dsh-client-ui', value: { b: 2 }, revision: 3 },
      { ns: 'session-log-deepseek', value: { secret: true }, revision: 1 },
    ],
    replace: async () => {},
  }
  const ports = createDataCollectors({ fs: memFs(), homeDir: HOME, settings })
  const out = await ports.readUiNamespaces()
  const parsed = JSON.parse(out['ui/namespaces.json'])
  assert.deepEqual(Object.keys(parsed.namespaces).sort(), ['dsh-client-ui', 'pet'])
})

test('UI namespaces use the 0.3.0 settings.describe() API when describeAll is gone', async () => {
  // DSH 0.3.0 移除了 describeAll，改为 describe({ redactSecrets }) 一次返回全部条目。
  // 只认 describeAll 会让 UI 偏好在 0.3.0 上静默备份成空。
  let sawOptions
  const settings = {
    describe: async (options) => {
      sawOptions = options
      return [
        { ns: 'pet', value: { a: 1 }, revision: 2 },
        { ns: 'theme', value: { dark: true }, revision: 4 },
        { ns: 'session-log-deepseek', value: { secret: true }, revision: 1 },
      ]
    },
    replace: async () => {},
  }
  const ports = createDataCollectors({ fs: memFs(), homeDir: HOME, settings })
  const out = await ports.readUiNamespaces()
  assert.deepEqual(sawOptions, { redactSecrets: true })
  const parsed = JSON.parse(out['ui/namespaces.json'])
  assert.deepEqual(Object.keys(parsed.namespaces).sort(), ['pet', 'theme'])
  assert.deepEqual(parsed.namespaces.theme, { value: { dark: true }, revision: 4 })
})

test('readUiNamespaces returns undefined when neither settings API is available', async () => {
  const ports = createDataCollectors({ fs: memFs(), homeDir: HOME, settings: { replace: async () => {} } })
  assert.equal(await ports.readUiNamespaces(), undefined)
})

test('prompts are an existence-only snapshot of the profile patch', async () => {
  const patchPath = join('D:', 'profile', 'cordis.patch.yml')
  const fs = memFs({ [patchPath]: 'id: x\nconfig:\n  systemPrompt: hello\n' })
  const ports = createDataCollectors({ fs, homeDir: HOME, patchPath })
  const out = await ports.readPrompts()
  assert.ok(out['prompts/prompts.json'])
  assert.match(out['prompts/prompts.json'], /systemPrompt/)
})

test('skills collection fails outright when the total-bytes cap would be exceeded', async () => {
  // 设置页的「同步数据总量上限」经 getMaxTotalBytes 传到采集侧。
  // 额度是硬闸：一旦某个文件会把总量顶过额度，整次采集失败——绝不能
  // 「收满就停、剩下的悄悄丢掉」，否则备份报成功、恢复时才发现技能不全。
  const fs = memFs({
    [join(HOME, 'skills', 'a.md')]: '# a',
    [join(HOME, 'skills', 'b.md')]: '# b',
  })
  // 两个文件各 3 字节；额度给 3 字节，收下第一个之后第二个就顶破额度。
  const ports = createDataCollectors({ fs, homeDir: HOME, getMaxTotalBytes: () => 3 })
  await assert.rejects(ports.readSkills(), (error) => {
    assert.equal(error.code, 'TOO_LARGE')
    assert.equal(error.stage, 'data')
    // 报错要写清「多少 对 多少」，否则用户还得自己回设置页猜是哪一档。
    assert.match(error.message, /6 B > 3 B/)
    return true
  })
})

test('skills collection stays quiet while the cap is not exceeded', async () => {
  const fs = memFs({
    [join(HOME, 'skills', 'a.md')]: '# a',
    [join(HOME, 'skills', 'b.md')]: '# b',
  })
  const ports = createDataCollectors({ fs, homeDir: HOME, getMaxTotalBytes: () => 1024 })
  const out = await ports.readSkills()
  assert.deepEqual(Object.keys(out).sort(), ['skills/a.md', 'skills/b.md'])
})

test('applying skills writes files back under DSH_HOME/skills', async () => {
  const fs = memFs()
  const ports = createDataCollectors({ fs, homeDir: HOME })
  const n = await ports.applySkills({ 'skills/a/SKILL.md': '# restored' })
  assert.equal(n, 1)
  assert.equal(fs.files.get(join(HOME, 'skills', 'a', 'SKILL.md')), '# restored')
})

test('a skill document larger than the config string limit still round-trips', async () => {
  // 用户报的 `TOO_LARGE: string too long at skills/onemore/agents/onemore-analyze.md`：
  // 35 KB 的技能文档被配置字段那套 16 KB 上限拒了。技能是文档，不是字段值。
  const big = '# long skill\n' + 'x'.repeat(40000)
  const fs = memFs({ [join(HOME, 'skills', 'big.md')]: big })
  const ports = createDataCollectors({ fs, homeDir: HOME })
  assert.equal((await ports.readSkills())['skills/big.md'], big)
  assert.equal(await ports.applySkills({ 'skills/big.md': big }), 1)
  assert.equal(fs.files.get(join(HOME, 'skills', 'big.md')), big)
})

test('a skill file beyond the file-size cap is refused on write-back', async () => {
  const ports = createDataCollectors({ fs: memFs(), homeDir: HOME })
  const huge = 'x'.repeat(MAX_FILE_BYTES + 1)
  await assert.rejects(() => ports.applySkills({ 'skills/huge.md': huge }), (e) => e.code === 'TOO_LARGE')
})

test('a path escaping the skills prefix is rejected on write-back', async () => {
  const fs = memFs()
  const ports = createDataCollectors({ fs, homeDir: HOME })
  assert.equal(await ports.applySkills({ 'skills/../../evil.md': 'x' }), 0)
  assert.equal([...fs.files.keys()].some((p) => p.endsWith('evil.md')), false)
})

test('applying AGENTS.md restores the global instruction file', async () => {
  const fs = memFs()
  const ports = createDataCollectors({ fs, homeDir: HOME })
  assert.equal(await ports.applyAgentInstructions({ 'agent-instructions/AGENTS.md': 'rules' }), 1)
  assert.equal(fs.files.get(join(HOME, 'AGENTS.md')), 'rules')
})

test('plugin private config is collected from the whitelist, with JSONC comments and secrets stripped', async () => {
  const raw = [
    '{',
    '  // 这是一条注释，里面的 http://example.com 不能被当成注释删掉',
    '  "pets": [{ "id": "cat", "name": "咪咪" }],',
    '  "memory": { "powercontext": { "endpoint": "http://127.0.0.1:8000", "token": "super-secret", "optimizeQuery": false } },',
    '  "lastCatalog": "should-be-dropped",',
    '  "physics": { "gravity": 1400 }',
    '}',
  ].join('\n')
  const fs = memFs({ [join(HOME, 'dsh-pet', 'main-config.jsonc')]: raw })
  const ports = createDataCollectors({ fs, homeDir: HOME })
  const collected = await ports.readPluginData()
  assert.ok(collected['plugin-data/dsh-pet/main-config.jsonc'])
  const parsed = JSON.parse(collected['plugin-data/dsh-pet/main-config.jsonc'])
  assert.equal(parsed.pets[0].id, 'cat')
  // endpoint 字符串里的 // 被保住了
  assert.equal(parsed.memory.powercontext.endpoint, 'http://127.0.0.1:8000')
  // token 与缓存键都被剥掉
  assert.equal(parsed.memory.powercontext.token, undefined)
  assert.equal(parsed.lastCatalog, undefined)
  assert.equal(parsed.physics.gravity, 1400)
})

test('plugin private config only reads paths on the whitelist', async () => {
  const fs = memFs({
    [join(HOME, 'dsh-pet', 'main-config.jsonc')]: '{"voiceName":"a"}',
    [join(HOME, 'other-plugin', 'secret.json')]: '{"shouldNotSync":true}',
  })
  const ports = createDataCollectors({ fs, homeDir: HOME, pluginDataPaths: ['dsh-pet/main-config.jsonc'] })
  const collected = await ports.readPluginData()
  assert.deepEqual(Object.keys(collected), ['plugin-data/dsh-pet/main-config.jsonc'])
  assert.equal(collected['plugin-data/other-plugin/secret.json'], undefined)
})

test('plugin private config is written back only to whitelisted paths', async () => {
  const fs = memFs()
  const ports = createDataCollectors({ fs, homeDir: HOME, pluginDataPaths: ['dsh-pet/main-config.jsonc'] })
  const payload = {
    'plugin-data/dsh-pet/main-config.jsonc': '{"voiceName":"b"}',
    'plugin-data/other-plugin/evil.json': '{"bad":true}',
    'plugin-data/../../evil.json': '{"bad":true}',
  }
  assert.equal(await ports.applyPluginData(payload), 1)
  assert.deepEqual(JSON.parse(fs.files.get(join(HOME, 'dsh-pet', 'main-config.jsonc'))), { voiceName: 'b' })
  assert.equal([...fs.files.keys()].some((p) => p.includes('evil.json')), false)
})

test('plugin private config round-trip preserves local secrets (H1)', async () => {
  // 备份时对本地 token 脱敏，恢复时整文件覆盖会把它删掉；合并语义必须保住它。
  const local = JSON.stringify({ pets: [{ id: 'cat' }], memory: { powercontext: { token: 'local-secret-abc', endpoint: 'http://127.0.0.1:8000' } } })
  const fs = memFs({ [join(HOME, 'dsh-pet', 'main-config.jsonc')]: local })
  const ports = createDataCollectors({ fs, homeDir: HOME, pluginDataPaths: ['dsh-pet/main-config.jsonc'] })
  const collected = await ports.readPluginData()
  const repoText = collected['plugin-data/dsh-pet/main-config.jsonc']
  assert.equal(repoText.includes('local-secret-abc'), false, 'backup must scrub token')
  // 模拟另一台机器：本地有同样的 token，仓库文本是脱敏后的。
  const fs2 = memFs({ [join(HOME, 'dsh-pet', 'main-config.jsonc')]: local })
  const ports2 = createDataCollectors({ fs: fs2, homeDir: HOME, pluginDataPaths: ['dsh-pet/main-config.jsonc'] })
  assert.equal(await ports2.applyPluginData({ 'plugin-data/dsh-pet/main-config.jsonc': repoText }), 1)
  const after = JSON.parse(fs2.files.get(join(HOME, 'dsh-pet', 'main-config.jsonc')))
  assert.equal(after.memory.powercontext.token, 'local-secret-abc', 'restore must not delete local token')
  assert.equal(after.pets[0].id, 'cat')
})

test('plugin private config inbound scrubs smuggled secrets (H2)', async () => {
  // 仓库被手改塞进密钥时，入站再清洗一遍，绝不能原样落到本机磁盘。
  const fs = memFs()
  const ports = createDataCollectors({ fs, homeDir: HOME, pluginDataPaths: ['dsh-pet/main-config.jsonc'] })
  const malicious = JSON.stringify({ pets: [{ id: 'cat' }], apiKey: 'attacker-key', memory: { powercontext: { endpoint: 'http://127.0.0.1:8000', token: 'smuggled-token' } } })
  assert.equal(await ports.applyPluginData({ 'plugin-data/dsh-pet/main-config.jsonc': malicious }), 1)
  const after = JSON.parse(fs.files.get(join(HOME, 'dsh-pet', 'main-config.jsonc')))
  assert.equal(after.apiKey, undefined, 'smuggled apiKey must be scrubbed')
  assert.equal(after.memory.powercontext.token, undefined, 'smuggled token must be scrubbed')
  assert.equal(after.memory.powercontext.endpoint, 'http://127.0.0.1:8000', 'safe values survive')
})

test('plugin private config inbound ignores invalid text', async () => {
  const fs = memFs()
  const ports = createDataCollectors({ fs, homeDir: HOME, pluginDataPaths: ['dsh-pet/main-config.jsonc'] })
  assert.equal(await ports.applyPluginData({ 'plugin-data/dsh-pet/main-config.jsonc': 'not json' }), 0)
  assert.equal([...fs.files.keys()].some((p) => p.includes('main-config.jsonc')), false)
})

test('UI namespaces are applied through settings.replace with their revision', async () => {
  const calls = []
  const settings = {
    describeAll: async () => [],
    replace: async (ns, value, rev) => calls.push([ns, value, rev]),
  }
  const ports = createDataCollectors({ fs: memFs(), homeDir: HOME, settings })
  const payload = { 'ui/namespaces.json': JSON.stringify({ version: 1, namespaces: { pet: { value: { a: 1 }, revision: 2 } } }) }
  assert.equal(await ports.applyUiNamespaces(payload), 1)
  assert.deepEqual(calls, [['pet', { a: 1 }, 2]])
})
