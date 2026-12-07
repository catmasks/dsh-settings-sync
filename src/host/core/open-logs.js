/**
 * 「打开日志」按钮的 Host 侧实现。
 *
 * 面板在浏览器里没有能力打开本地文件，所以这件事必须由 Host 做：它拿得到真实路径，
 * 也拿得到真正能拉起文件管理器的进程入口。
 *
 * 两条路，按可靠性排序：
 *
 * 1. 用系统文件管理器定位到日志文件（Windows 上是 `explorer.exe /select,<file>`），
 *    用户一打开就能看到那一行，不用自己再找。
 * 2. 定位失败（平台不同）就退化成打开日志目录。
 *
 * 为什么不用宿主注入的 `subprocess` 服务：那个服务按"受管子进程"管理，进程树挂在
 * 宿主的 job 上，随调用结束一起收掉。文件管理器是交互式程序，被拉起后必须活过这次
 * 调用，否则用户只会看到一句"已打开"而屏幕上什么都没有。所以这里用 Node 自己的
 * `child_process` 以 detached + unref 方式启动它——启动完就与宿主脱钩，窗口留得住。
 * `spawnDetached` 是注入的，测试里可以替换，不必真的开窗口。
 *
 * 第一次点这个按钮时日志文件往往还不存在（一次失败都没发生过）。这时候先建一个空白
 * 日志文件：定位一个不存在的文件，explorer 会退化成打开父目录，用户还得自己找。
 *
 * 失败一律包成 `SyncError`，面板才能用 `explainHostError` 给出可读提示，而不是
 * 把一句裸的 spawn 错误扔给用户。
 */

import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';

import { ERROR_LOG_FILE } from './constants.js';
import { fail } from './errors.js';

/**
 * 按平台拼出"在文件管理器里定位这个路径"的 argv。
 *
 * @param {string} platform `process.platform` 的值。
 * @param {string} target 要定位的绝对路径。
 * @param {boolean} isFile 目标是文件还是目录。
 * @returns {string[]} 可直接交给子进程的 argv。
 */
export function revealArgv(platform, target, isFile) {
  if (platform === 'win32') {
    // `/select,<path>` 是 explorer 的固定写法，逗号后不能有空格。
    return isFile ? ['explorer.exe', `/select,${target}`] : ['explorer.exe', target];
  }
  if (platform === 'darwin') {
    return isFile ? ['open', '-R', target] : ['open', target];
  }
  // Linux 没有统一的"定位文件"约定；打开所在目录是最不容易出错的做法。
  return ['xdg-open', isFile ? dirname(target) : target];
}

/**
 * 默认的"启动一个与宿主脱钩的进程"实现。
 *
 * `detached: true` + `unref()` 让子进程独立存活：宿主的动作结束、事件循环空下来，
 * 都不会把文件管理器带走。等 `spawn` 事件再 resolve，这样可执行文件不存在这类错误
 * 能被调用方看见，而不是变成一个静默的空操作。
 *
 * @param {string[]} argv 可执行文件加参数。
 * @returns {Promise<void>} 进程成功拉起即 resolve。
 */
export function spawnDetached(argv) {
  return new Promise((resolve, reject) => {
    const child = spawn(argv[0], argv.slice(1), {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

/**
 * 建一个"打开日志"执行器。
 *
 * @param {object} options
 * @param {(argv: string[]) => Promise<void>} [options.spawnDetached] 启动器，测试用。
 * @param {() => string} options.getDir 日志目录（工作区会变，所以是函数）。
 * @param {object} options.fs 窄 fs 端口，用来建目录、确认文件存在、必要时建空文件。
 * @param {string} [options.platform] 平台，测试用。
 * @returns {() => Promise<void>} 打开成功即 resolve；失败抛 `SyncError`。
 */
export function createLogOpener({
  spawnDetached: launch = spawnDetached,
  getDir,
  fs,
  platform = process.platform,
}) {
  return async function openLogs() {
    const dir = getDir();
    if (typeof dir !== 'string' || dir === '') {
      fail('logs', 'NO_LOG_DIR', 'the log folder path is not resolved yet');
    }
    // 先建目录：第一次用、还没失败过的时候日志目录并不存在，
    // 直接让文件管理器打开一个不存在的路径会得到一个空窗口。
    try {
      await fs.mkdir(dir, { recursive: true });
    } catch (error) {
      fail('logs', 'OPEN_FAILED', `cannot create the log folder: ${error?.message ?? 'unknown'}`, error);
    }
    const file = join(dir, ERROR_LOG_FILE);
    // 文件还不存在就先建一个空的：用户点"打开日志"是想看日志，
    // 给他一个不存在的文件名（explorer 会退化成打开父目录）等于什么都没给。
    try {
      await fs.stat(file);
    } catch {
      try {
        await fs.writeFile(file, '', 'utf8');
      } catch (error) {
        fail('logs', 'OPEN_FAILED', `cannot create the log file: ${error?.message ?? 'unknown'}`, error);
      }
    }
    const argv = revealArgv(platform, file, true);
    try {
      await launch(argv);
    } catch (error) {
      fail('logs', 'OPEN_FAILED', `cannot open the log folder: ${error?.message ?? 'unknown'}`, error);
    }
  };
}
