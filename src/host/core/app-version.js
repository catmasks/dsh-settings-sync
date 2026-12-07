/**
 * 读出「正在运行的 DSH 版本」。
 *
 * 插件自己不知道宿主版本：DSH 没有向插件暴露 version 服务，而 `process.versions`
 * 只有 Node/Electron。唯一可靠的来源是桌面端安装目录里的 `app.asar/package.json`
 * —— 那是宿主进程自己加载的那份清单，版本号与用户看到的更新提示一致。
 *
 * 读 asar 里的成员对外部工具不可见，但对**宿主进程内**的插件是可读的：Electron
 * 给 `fs` 打了 asar 补丁，`readFile('<...>/app.asar/package.json')` 会直接返回内容。
 * 这条路径因此只在 Host 侧成立，不能挪到独立 worker 里。
 *
 * 任何一步失败都回落到 `null`，由调用方写成 `unknown`：日志里少一个版本号，
 * 远好过因为读不到版本号而让整个错误记录写不进去。
 */

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 桌面端把宿主包放在 resources 下的这两个位置之一（打包态 / 解包态）。 */
const ASAR_MEMBER = 'app.asar';
const UNPACKED_DIR = 'app';

/**
 * 从 argv 里找出桌面端的 resources 目录。
 *
 * Electron 主进程的 `argv[1]` 是 `<...>/resources/app.asar`（或 `app.asar/main.js`）。
 * 开发态没有 asar，返回 undefined，调用方再靠 `process.resourcesPath` 兜底。
 *
 * @param {string[]} argv 进程 argv。
 * @returns {string|undefined} resources 目录；找不到返回 undefined。
 */
export function resourcesDirFromArgv(argv) {
  if (!Array.isArray(argv)) return undefined;
  for (const entry of argv) {
    if (typeof entry !== 'string') continue;
    const index = entry.indexOf(ASAR_MEMBER);
    if (index < 0) continue;
    // 截到 `app.asar` 之前的那一层，就是 resources。
    return entry.slice(0, index).replace(/[\\/]+$/, '');
  }
  return undefined;
}

/**
 * 按候选顺序读 package.json 的 version。
 *
 * @param {{ readJson: (path: string) => any, candidates: string[] }} options
 *   `readJson` 注入成"读不到就抛"，让每个候选独立失败。
 * @returns {string|null} 版本号；全都读不到返回 null。
 */
export function readVersionFromCandidates({ readJson, candidates }) {
  for (const candidate of candidates) {
    if (typeof candidate !== 'string' || candidate === '') continue;
    try {
      const pkg = readJson(candidate);
      const version = pkg?.version;
      if (typeof version === 'string' && version.trim() !== '') {
        return version.trim();
      }
    } catch {
      // 这个候选不存在或不是 JSON：换下一个。清单缺失是正常情况，
      // 例如解包态没有 asar、或用户手动删掉了 resources/app。
    }
  }
  return null;
}

/**
 * 列出所有值得尝试的 package.json 位置。
 *
 * @param {{ resourcesDir?: string, runtimeDir?: string }} options
 * @returns {string[]} 绝对路径候选，按可信度排序。
 */
export function versionCandidates({ resourcesDir, runtimeDir }) {
  const candidates = [];
  if (typeof resourcesDir === 'string' && resourcesDir !== '') {
    candidates.push(join(resourcesDir, ASAR_MEMBER, 'package.json'));
    candidates.push(join(resourcesDir, UNPACKED_DIR, 'package.json'));
  }
  if (typeof runtimeDir === 'string' && runtimeDir !== '') {
    candidates.push(join(runtimeDir, 'package.json'));
    // `runtimeDir` 是 app.asar 本身时，它的上一级就是 resources。
    candidates.push(resolve(dirname(runtimeDir), 'package.json'));
  }
  return candidates;
}

/**
 * 建一个带缓存的版本读取器。
 *
 * 版本在一次进程生命周期里不会变，而日志每写一条都要它，所以读一次就记住。
 * 读失败也缓存：一个装不出清单的环境不该每条日志都重试一遍磁盘。
 *
 * @param {{ env?: Record<string, string|undefined>, argv?: string[],
 *   resourcesPath?: string, readJson?: (path: string) => any }} [options]
 *   全部可注入，好让测试不碰真实安装目录。
 * @returns {() => string} 版本号，读不到返回 `'unknown'`。
 */
export function createDshVersionReader(options = {}) {
  const env = options.env ?? process.env;
  const argv = options.argv ?? process.argv;
  const resourcesPath = options.resourcesPath ?? process.resourcesPath;
  const readJson =
    options.readJson ??
    ((path) => JSON.parse(readFileSync(path, 'utf8')));
  let cached;
  return function dshVersion() {
    if (cached !== undefined) return cached;
    const runtimeEntry = resourcesDirFromArgv(argv);
    const fromResources =
      typeof resourcesPath === 'string' && resourcesPath !== ''
        ? resourcesPath
        : runtimeEntry;
    const version =
      readVersionFromCandidates({
        readJson,
        candidates: versionCandidates({
          resourcesDir: fromResources,
          runtimeDir: runtimeEntry,
        }),
      }) ??
      // 最后一条兜底：更新检查器会把版本塞进这个环境变量，用户若手动设过就用它。
      (typeof env.DSH_UC_APP_VERSION === 'string' &&
      env.DSH_UC_APP_VERSION.trim() !== ''
        ? env.DSH_UC_APP_VERSION.trim()
        : null);
    cached = version ?? 'unknown';
    return cached;
  };
}

/**
 * 读本插件自己的版本。
 *
 * 用 `import.meta.url` 定位仓库根：本文件在 `src/host/core/` 下，上三级就是
 * 包根目录，`package.json` 就在那里。发布包里 `src/host` 是随包发的（见
 * package.json 的 files），所以这条路径在安装后同样成立。
 *
 * @param {() => any} [readJson] 注入给测试用。
 * @returns {string} 插件版本；读不到返回 `'unknown'`。
 */
export function readPluginVersion(readJson = undefined) {
  const read =
    readJson ?? ((path) => JSON.parse(readFileSync(path, 'utf8')));
  try {
    const version = read(
      fileURLToPath(new URL('../../../package.json', import.meta.url)),
    )?.version;
    return typeof version === 'string' && version.trim() !== ''
      ? version.trim()
      : 'unknown';
  } catch {
    return 'unknown';
  }
}
