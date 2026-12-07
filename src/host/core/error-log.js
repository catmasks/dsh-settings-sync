/**
 * 本插件的错误日志。
 *
 * 为什么需要它：面板只在**当前**这一屏显示最近一次失败，用户关掉 DSH 再打开、
 * 或者一次失败发生在无人值守的定时任务里，线索就没了。活动历史记的是"成没成"，
 * 不记失败原因（那是刻意脱敏后的一行），排查时远远不够。
 *
 * 三条硬约束：
 *
 * 1. **有界**。日志文件超过上限就滚动，只保留最近 {@link ERROR_LOG_KEEP} 份
 *    （`.log`、`.log.1`、`.log.2`），更旧的丢弃。没有上限的日志最后一定变成占满
 *    磁盘的东西，而用户从没同意过这件事。
 * 2. **脱敏**。落盘前一律过 `redactError`：仓库地址里可能带 token，git 的 stderr
 *    可能回显认证信息。日志是要给用户看、给作者排查的，不是凭据的副本。
 * 3. **绝不因为日志失败而让动作失败**。写日志是旁路：磁盘满、权限不对、路径被
 *    删掉，都只能让这条日志丢掉，不能把一次成功的恢复说成失败。
 *
 * 每条日志一行 JSON：用户用记事本打开也能读，作者用 `JSON.parse` 逐行解析也方便。
 * 时间写成**本地时间** `YYYY-MM-DD HH:mm:ss`，不是 ISO 的 UTC 串——日志是给人看的，
 * 而人对"18:20:33"的直觉远强于"10:20:33Z"再自己加八小时。
 */

import { dirname, join } from 'node:path';

import { ERROR_LOG_FILE, ERROR_LOG_KEEP, MAX_ERROR_LOG_BYTES } from './constants.js';
import { redactError } from './errors.js';

/**
 * 把毫秒时间戳格式化成 `YYYY-MM-DD HH:mm:ss`（本地时区）。
 *
 * 用本地时区而不是 UTC：日志是给用户看的，用户看到的钟就是本地钟。补零靠
 * `padStart`，不依赖 `toLocaleString`——后者受系统区域设置影响，同一份日志在
 * 不同机器上会长得不一样。
 *
 * @param {number} ms 毫秒时间戳。
 * @returns {string} 形如 `2026-12-05 18:20:33` 的时间。
 */
export function formatLogTime(ms) {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return 'unknown';
  const pad = (value) => String(value).padStart(2, '0');
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    ` ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  );
}

/**
 * 把一条记录序列化成一行文本。
 *
 * 字段顺序固定，方便人眼扫：时间在最前，动作其次，然后才是版本与消息。
 *
 * @param {{ at: string, action: string, message: string,
 *   dshVersion: string, pluginVersion: string }} entry 已脱敏的字段。
 * @returns {string} 以换行结尾的一行 JSON。
 */
export function formatLogLine(entry) {
  return `${JSON.stringify({
    at: entry.at,
    action: entry.action,
    dshVersion: entry.dshVersion,
    pluginVersion: entry.pluginVersion,
    message: entry.message,
  })}\n`;
}

/**
 * 建一个错误日志写入器。
 *
 * @param {object} options
 * @param {object} options.fs 窄 fs 端口，需要 mkdir/appendFile/stat/rename/unlink。
 * @param {() => string} options.getDir 返回日志目录的绝对路径（工作区会变，所以是函数）。
 * @param {() => boolean} options.isEnabled 日志开关；关闭时所有写入都是空操作。
 * @param {() => string} [options.getDshVersion] DSH 版本，缺省 `'unknown'`。
 * @param {() => string} [options.getPluginVersion] 插件版本，缺省 `'unknown'`。
 * @param {number} [options.maxBytes] 单文件上限，缺省 {@link MAX_ERROR_LOG_BYTES}。
 * @param {number} [options.keep] 保留份数（含当前文件），缺省 {@link ERROR_LOG_KEEP}。
 * @param {() => number} [options.now] 时钟，测试用。
 * @returns {{ record: (action: string, message: unknown) => Promise<void>,
 *   path: () => string }}
 */
export function createErrorLog(options) {
  const {
    fs,
    getDir,
    isEnabled,
    getDshVersion = () => 'unknown',
    getPluginVersion = () => 'unknown',
    maxBytes = MAX_ERROR_LOG_BYTES,
    keep = ERROR_LOG_KEEP,
    now = () => Date.now(),
  } = options;

  /** 串行化：两次并发的 append 交错会写出半行，下一行解析就全错位。 */
  let tail = Promise.resolve();

  function filePath() {
    return join(getDir(), ERROR_LOG_FILE);
  }

  /**
   * 滚动：现有内容加上新的一行会超上限时，把当前文件改名成 `.1`，并把已有
   * 的 `.1`、`.2`… 依次往后挪，最旧的一份丢掉。
   *
   * 用 rename 而不是"读出来截断再写回"：日志可能已经接近 5 MB，读进内存再写一遍
   * 既慢又可能在写到一半时被打断。改名是原子的，最坏情况只是这次日志没写进去。
   *
   * @param {string} path 日志文件路径。
   * @param {number} incomingBytes 即将追加的字节数。
   * @returns {Promise<void>}
   */
  async function rotateIfNeeded(path, incomingBytes) {
    let size = 0;
    try {
      const stats = await fs.stat(path);
      size = typeof stats?.size === 'number' ? stats.size : 0;
    } catch {
      // 文件还不存在：没什么可滚动的。
      return;
    }
    if (size + incomingBytes <= maxBytes) return;
    // 只留当前文件：直接清空，没有"更旧的一份"可留。
    if (keep <= 1) {
      try {
        await fs.unlink(path);
      } catch {
        // 删不掉就继续追加，见下面的兜底。
      }
      return;
    }
    /** 删一个文件；不存在是常态，不算失败。 */
    const drop = async (target) => {
      if (typeof fs.unlink !== 'function') return;
      try {
        await fs.unlink(target);
      } catch {
        // 旧滚动文件不存在是常态。
      }
    };
    /**
     * 改名一个滚动文件；源不存在也算正常。
     *
     * 第一次滚动时 `.1`、`.2` 都还不存在，把"源缺失"当失败会让整条链在
     * 第一步就断掉，结果当前文件永远滚不出去——这正是必须逐条容忍的原因。
     */
    const shift = async (from, to) => {
      try {
        await fs.rename(from, to);
        return true;
      } catch {
        return false;
      }
    };
    // 最旧的一份先删掉，否则 rename 到它头上在 Windows 上会失败。
    await drop(`${path}.${keep - 1}`);
    // 从次旧的往新的挪：`.2`→`.3` 之类的链式改名，必须倒着来，
    // 正着改会把刚挪过去的那份又覆盖掉。
    for (let index = keep - 2; index >= 1; index -= 1) {
      await shift(`${path}.${index}`, `${path}.${index + 1}`);
    }
    // 最后才是当前文件 → `.1`。它失败（文件被占用等）时退化成"继续往旧文件
    // 追加"：日志宁可超出一点上限，也不该因为一次 rename 失败就整条丢掉。
    await shift(path, `${path}.1`);
  }

  async function write(action, message) {
    if (!isEnabled()) return;
    const dir = getDir();
    if (typeof dir !== 'string' || dir === '') return;
    const line = formatLogLine({
      at: formatLogTime(now()),
      action,
      dshVersion: getDshVersion(),
      pluginVersion: getPluginVersion(),
      // 这里再脱敏一次：调用方多半已经脱敏过，但日志是最后一道落盘的口子，
      // 不能依赖上游每一处都记得做。
      message: redactError(String(message ?? '')),
    });
    const path = filePath();
    try {
      await fs.mkdir(dir, { recursive: true });
      await rotateIfNeeded(path, Buffer.byteLength(line, 'utf8'));
      await fs.appendFile(path, line, 'utf8');
    } catch {
      // 见文件头第 3 条：写日志失败绝不影响调用方。
    }
  }

  return {
    /**
     * 记一条错误。
     *
     * @param {string} action 动作 id 或 `auto-backup` / `auto-restore` 这类来源。
     * @param {unknown} message 失败原因；会先转成字符串再脱敏。
     * @returns {Promise<void>} 永不拒绝。
     */
    record(action, message) {
      tail = tail.then(
        () => write(action, message),
        () => write(action, message),
      );
      return tail;
    },
    /** 日志文件当前路径（可能还不存在）。 */
    path: filePath,
    /** 日志目录，供「打开日志」定位。 */
    dir: () => dirname(filePath()),
  };
}
