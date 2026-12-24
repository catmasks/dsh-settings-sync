// DSH 版本只能从安装目录里的清单读：宿主没给插件暴露 version 服务。
// 这里测的是"读得到吗、读不到会不会连累调用方"，不碰真实安装目录。

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  createDshVersionReader,
  readPluginVersion,
  readVersionFromCandidates,
  resourcesDirFromArgv,
  versionCandidates,
} from '../src/host/core/app-version.js';

test('resources dir is the parent of app.asar in argv', () => {
  assert.equal(
    resourcesDirFromArgv(['electron.exe', 'D:\\App\\DeepSeek Harness\\resources\\app.asar']),
    'D:\\App\\DeepSeek Harness\\resources',
  );
});

test('resources dir is undefined when argv has no asar', () => {
  assert.equal(resourcesDirFromArgv(['node', 'index.js']), undefined);
  assert.equal(resourcesDirFromArgv(undefined), undefined);
});

test('candidates try the asar manifest first, then the unpacked one', () => {
  const candidates = versionCandidates({ resourcesDir: 'D:/App/resources' });
  assert.equal(candidates[0], 'D:\\App\\resources\\app.asar\\package.json');
  assert.equal(candidates[1], 'D:\\App\\resources\\app\\package.json');
});

test('the first readable candidate wins', () => {
  const seen = [];
  const version = readVersionFromCandidates({
    candidates: ['missing', 'broken', 'good'],
    readJson: (path) => {
      seen.push(path);
      if (path === 'good') return { version: '0.2.2-rc.5' };
      throw new Error('ENOENT');
    },
  });
  assert.equal(version, '0.2.2-rc.5');
  assert.deepEqual(seen, ['missing', 'broken', 'good']);
});

test('an unreadable install reports unknown instead of throwing', () => {
  const read = createDshVersionReader({
    argv: ['electron.exe', 'D:\\App\\resources\\app.asar'],
    resourcesPath: 'D:\\App\\resources',
    env: {},
    readJson: () => {
      throw new Error('EACCES');
    },
  });
  assert.equal(read(), 'unknown');
});

test('the desktop manifest version is used when it is readable', () => {
  const read = createDshVersionReader({
    argv: ['electron.exe', 'D:\\App\\resources\\app.asar'],
    resourcesPath: 'D:\\App\\resources',
    env: {},
    readJson: (path) => {
      assert.equal(path, 'D:\\App\\resources\\app.asar\\package.json');
      return { version: '0.2.2-rc.5' };
    },
  });
  assert.equal(read(), '0.2.2-rc.5');
  // 缓存：第二次不该再读盘。
  assert.equal(read(), '0.2.2-rc.5');
});

test('the env override is the last resort', () => {
  const read = createDshVersionReader({
    argv: ['node', 'index.js'],
    resourcesPath: '',
    env: { DSH_UC_APP_VERSION: '9.9.9' },
    readJson: () => {
      throw new Error('ENOENT');
    },
  });
  assert.equal(read(), '9.9.9');
});

test('the plugin reads its own package version', () => {
  const manifest = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  );
  assert.equal(readPluginVersion(), manifest.version);
});

test('a missing plugin manifest still yields a string', () => {
  assert.equal(
    readPluginVersion(() => {
      throw new Error('ENOENT');
    }),
    'unknown',
  );
});
