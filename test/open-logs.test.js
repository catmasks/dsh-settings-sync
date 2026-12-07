// 「打开日志」只有一件事要做对：把正确的路径交给正确的程序。
// 打不开是常态（没有文件管理器），所以它必须给出可读的失败，
// 而不是静默什么都不发生。
//
// 它启动的是交互式程序，必须活过这次调用：所以用 detached + unref 的
// child_process，而不是宿主那个随动作结束就被收掉的受管 subprocess。

import test from 'node:test';
import assert from 'node:assert/strict';

import { createLogOpener, revealArgv } from '../src/host/core/open-logs.js';

/** 记录启动参数的假启动器。 */
function fakeLauncher({ throws = null } = {}) {
  const calls = [];
  return {
    calls,
    async spawnDetached(argv) {
      calls.push(argv);
      if (throws !== null) throw throws;
    },
  };
}

/** 内存里的假 fs：只关心目录、日志文件是否存在，以及有没有被建出来。 */
function fakeFs({ hasFile = true, mkdirError = null, writeError = null } = {}) {
  const written = [];
  return {
    written,
    mkdir: async () => {
      if (mkdirError !== null) throw mkdirError;
    },
    stat: async () => {
      if (!hasFile) throw new Error('ENOENT');
      return { isFile: () => true, size: 10 };
    },
    writeFile: async (path, data) => {
      if (writeError !== null) throw writeError;
      written.push({ path, data });
    },
  };
}

test('windows selects the log file in explorer', () => {
  assert.deepEqual(revealArgv('win32', 'D:\\ws\\local\\logs\\settings-sync.log', true), [
    'explorer.exe',
    '/select,D:\\ws\\local\\logs\\settings-sync.log',
  ]);
});

test('windows opens the folder when asked for a directory', () => {
  assert.deepEqual(revealArgv('win32', 'D:\\ws\\local\\logs', false), [
    'explorer.exe',
    'D:\\ws\\local\\logs',
  ]);
});

test('macOS reveals the file and Linux opens its folder', () => {
  assert.deepEqual(revealArgv('darwin', '/ws/local/logs/a.log', true), [
    'open',
    '-R',
    '/ws/local/logs/a.log',
  ]);
  assert.deepEqual(revealArgv('linux', '/ws/local/logs/a.log', true), [
    'xdg-open',
    '/ws/local/logs',
  ]);
});

test('an existing log is revealed in the file manager', async () => {
  const launcher = fakeLauncher();
  const open = createLogOpener({
    spawnDetached: launcher.spawnDetached,
    getDir: () => 'D:\\ws\\local\\logs',
    fs: fakeFs({ hasFile: true }),
    platform: 'win32',
  });
  await open();
  assert.deepEqual(launcher.calls, [
    ['explorer.exe', '/select,D:\\ws\\local\\logs\\settings-sync.log'],
  ]);
});

test('a missing log file is created before it is revealed', async () => {
  // 一次失败都没发生过的时候日志文件并不存在。定位一个不存在的文件，
  // explorer 会退化成打开父目录，用户还得自己找——所以先建一个空文件。
  const launcher = fakeLauncher();
  const fs = fakeFs({ hasFile: false });
  const open = createLogOpener({
    spawnDetached: launcher.spawnDetached,
    getDir: () => 'D:\\ws\\local\\logs',
    fs,
    platform: 'win32',
  });
  await open();
  assert.equal(fs.written.length, 1);
  assert.equal(fs.written[0].path, 'D:\\ws\\local\\logs\\settings-sync.log');
  assert.equal(fs.written[0].data, '');
  assert.deepEqual(launcher.calls[0], [
    'explorer.exe',
    '/select,D:\\ws\\local\\logs\\settings-sync.log',
  ]);
});

test('an unresolvable log directory is a readable failure', async () => {
  const open = createLogOpener({
    spawnDetached: fakeLauncher().spawnDetached,
    getDir: () => '',
    fs: fakeFs(),
    platform: 'win32',
  });
  await assert.rejects(open(), (error) => error.code === 'NO_LOG_DIR');
});

test('a folder that cannot be created is a readable failure', async () => {
  const open = createLogOpener({
    spawnDetached: fakeLauncher().spawnDetached,
    getDir: () => 'D:\\ws\\local\\logs',
    fs: fakeFs({ mkdirError: new Error('EPERM') }),
    platform: 'win32',
  });
  await assert.rejects(open(), (error) => error.code === 'OPEN_FAILED');
});

test('a launcher that throws becomes OPEN_FAILED, not a raw error', async () => {
  const open = createLogOpener({
    spawnDetached: fakeLauncher({ throws: new Error('ENOENT') }).spawnDetached,
    getDir: () => 'D:\\ws\\local\\logs',
    fs: fakeFs(),
    platform: 'win32',
  });
  await assert.rejects(open(), (error) => error.code === 'OPEN_FAILED');
});
