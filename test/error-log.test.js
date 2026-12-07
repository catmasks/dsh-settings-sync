// 错误日志是旁路：它只负责"失败留下可回溯的线索"，不参与同步判定。
// 所以这里测三件事：写出来的东西够不够排查、超上限会不会滚、任何情况下会不会把
// 调用方拖垮。

import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createErrorLog, formatLogLine, formatLogTime } from '../src/host/core/error-log.js';
import { ERROR_LOG_FILE, MAX_ERROR_LOG_BYTES } from '../src/host/core/constants.js';

/** 每条日志都必须带齐排查所需的五个字段。 */
test('a log line carries action, time, message and both versions', () => {
  const line = formatLogLine({
    at: '2026-01-02 03:04:05',
    action: 'backup',
    dshVersion: '0.2.2-rc.5',
    pluginVersion: '0.2.0',
    message: 'git push failed',
  });
  assert.ok(line.endsWith('\n'), '每行以换行结尾，追加时不会粘在一起');
  const parsed = JSON.parse(line);
  assert.deepEqual(parsed, {
    at: '2026-01-02 03:04:05',
    action: 'backup',
    dshVersion: '0.2.2-rc.5',
    pluginVersion: '0.2.0',
    message: 'git push failed',
  });
});

/** 时间给人看：本地时区，`YYYY-MM-DD HH:mm:ss`，不补毫秒、不带时区后缀。 */
test('log time is local, zero padded and without milliseconds', () => {
  // 用本地时间构造，避免测试本身依赖机器时区。
  assert.equal(formatLogTime(new Date(2026, 11, 5, 18, 20, 33, 456).getTime()), '2026-12-05 18:20:33');
  assert.equal(formatLogTime(new Date(2026, 0, 2, 3, 4, 5).getTime()), '2026-01-02 03:04:05');
  assert.equal(formatLogTime(Number.NaN), 'unknown');
});

/** 关掉开关时连目录都不该建——用户关掉日志就是不希望磁盘上多东西。 */
test('a disabled log writes nothing at all', async () => {
  const dir = join(await fs.mkdtemp(join(tmpdir(), 'dsh-log-off-')), 'logs');
  const log = createErrorLog({
    fs,
    getDir: () => dir,
    isEnabled: () => false,
  });
  await log.record('backup', 'boom');
  await assert.rejects(fs.stat(dir), /ENOENT/);
});

/** 落盘前必须脱敏：日志是给人看的，不是凭据副本。 */
test('a log line redacts credentials before it hits the disk', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'dsh-log-redact-'));
  const log = createErrorLog({
    fs,
    getDir: () => dir,
    isEnabled: () => true,
  });
  await log.record('restore', 'failed: https://user:token@gitee.com/a/b.git');
  const text = await fs.readFile(join(dir, ERROR_LOG_FILE), 'utf8');
  assert.ok(!text.includes('token@gitee.com'), '凭据不能落盘');
  assert.ok(text.includes('***'), '被抹掉的部分要留痕迹，否则看不出被脱敏过');
});

/** 超过上限就滚动，单文件不会无限长。 */
test('the log rotates to .1 once it would pass the cap', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'dsh-log-rotate-'));
  const log = createErrorLog({
    fs,
    getDir: () => dir,
    isEnabled: () => true,
    // 小上限让测试不必真的写 5 MB。
    maxBytes: 400,
  });
  for (let i = 0; i < 12; i += 1) {
    await log.record('backup', `failure ${i} `.repeat(5));
  }
  const current = await fs.stat(join(dir, ERROR_LOG_FILE));
  const rolled = await fs.stat(join(dir, `${ERROR_LOG_FILE}.1`));
  assert.ok(current.size <= 400, `当前文件必须守住上限，实际 ${current.size}`);
  assert.ok(rolled.size > 0, '滚动出来的 .1 里应该有上一批记录');
});

/** 只留三份：写再多也只会存在 .log / .1 / .2，更旧的被丢掉。 */
test('rotation keeps exactly three files and drops the oldest', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'dsh-log-keep-'));
  const log = createErrorLog({
    fs,
    getDir: () => dir,
    isEnabled: () => true,
    maxBytes: 200,
  });
  // 每条都撑爆上限，于是每次记录都会滚动一次。
  for (let i = 0; i < 10; i += 1) {
    await log.record('backup', `round ${i} `.repeat(10));
  }
  const names = (await fs.readdir(dir)).sort();
  assert.deepEqual(names, [ERROR_LOG_FILE, `${ERROR_LOG_FILE}.1`, `${ERROR_LOG_FILE}.2`].sort());
  // 最新一轮必须还在当前文件里；最早那轮已经被挤掉。
  const current = await fs.readFile(join(dir, ERROR_LOG_FILE), 'utf8');
  assert.ok(current.includes('round 9'), '当前文件必须是最新的那条');
  const everything = (
    await Promise.all(names.map((name) => fs.readFile(join(dir, name), 'utf8')))
  ).join('');
  assert.ok(!everything.includes('round 0'), '最旧的那条应该已经被丢弃');
});

/** keep 配成 1 时只保留当前文件，滚动等于清空。 */
test('keeping a single file truncates instead of leaving a .1', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'dsh-log-single-'));
  const log = createErrorLog({
    fs,
    getDir: () => dir,
    isEnabled: () => true,
    // 一条记录本身约 150 字节，上限要留得下至少一条，否则测的是"单条超限"
    // 而不是滚动（单条比上限还大时没法再切，只能照写）。
    maxBytes: 300,
    keep: 1,
  });
  for (let i = 0; i < 6; i += 1) {
    await log.record('backup', `entry ${i} `.repeat(5));
  }
  assert.deepEqual(await fs.readdir(dir), [ERROR_LOG_FILE]);
  const current = await fs.stat(join(dir, ERROR_LOG_FILE));
  assert.ok(current.size <= 300, `单份模式也要守住上限，实际 ${current.size}`);
});

/** 写日志失败绝不能冒泡：磁盘满、权限不对都只该丢这条日志。 */
test('a broken filesystem never fails the caller', async () => {
  const log = createErrorLog({
    fs: {
      mkdir: async () => {
        throw new Error('EACCES');
      },
      appendFile: async () => {
        throw new Error('EACCES');
      },
      stat: async () => {
        throw new Error('ENOENT');
      },
    },
    getDir: () => '/nowhere/logs',
    isEnabled: () => true,
  });
  await log.record('backup', 'still fine');
});

/** 并发的两次记录不能交错成半行。 */
test('concurrent records stay on separate lines', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'dsh-log-serial-'));
  const log = createErrorLog({
    fs,
    getDir: () => dir,
    isEnabled: () => true,
  });
  await Promise.all([
    log.record('backup', 'first'),
    log.record('restore', 'second'),
    log.record('snapshot', 'third'),
  ]);
  const lines = (await fs.readFile(join(dir, ERROR_LOG_FILE), 'utf8'))
    .split('\n')
    .filter((line) => line !== '');
  assert.equal(lines.length, 3);
  for (const line of lines) {
    assert.doesNotThrow(() => JSON.parse(line), `不是完整的一行：${line}`);
  }
});

/** 默认上限就是 5 MB，配置错了也不该悄悄变成无限。 */
test('the default cap is five megabytes', () => {
  assert.equal(MAX_ERROR_LOG_BYTES, 5 * 1024 * 1024);
});
