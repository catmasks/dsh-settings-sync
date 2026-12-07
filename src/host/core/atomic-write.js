/**
 * 原子的文件写入：先写同目录的临时文件，再改名覆盖目标。
 *
 * 为什么需要它：`fs.writeFile` 是"打开、截断、写、关"四步。断电或进程被杀如果正好
 * 落在中间，目标文件就停在一个既不是旧值也不是新值的状态——可能半截、可能空。
 * 这个仓库里被这样写的包括技能原文、AGENTS.md、工作区里的每个同步文件，以及 MCP
 * 连接器那张装着 grants 的表（grants 用户无法重新推导，写坏等于永久丢失）。
 *
 * 改名在同一个文件系统内是原子的：目标要么还是旧内容，要么完整变成新内容，没有
 * 第三种可能。所以最坏的结果从"文件损坏"降级成"这次改动没生效"。
 *
 * 两个刻意的取舍：
 *
 * - **临时文件放在同目录**，不放系统和临时目录。跨文件系统的 rename 会退化成
 *   "复制再删除"，那就不再是原子的了。
 * - **端口没有 rename 时退回直接写**。状态层与各类测试注入的窄 fs 端口只保证
 *   mkdir/readFile/writeFile，要求它们实现 rename 会把所有调用方一起拖下水。退化
 *   是显式记录的：这不是"忘了处理"，而是"这个端口无法提供原子性"。
 */
import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path';

/**
 * 同目录临时文件路径。名字里带随机串，避免两次并发写互相踩。
 *
 * 一定以 `.` 开头：`isSyncableFile` 会跳过隐藏文件，采集侧不会把写到一半的临时
 * 文件当成技能资产收进仓库。后缀保留原扩展名——临时文件偶尔要在编辑器里打开看，
 * 没有扩展名谁也不知道它是什么。
 */
function tempPathFor(full) {
    const dot = full.lastIndexOf('.');
    const sep = Math.max(full.lastIndexOf('/'), full.lastIndexOf('\\'));
    // 扩展名必须紧跟在最后一个路径分隔符之后，否则是目录名里的点，不是扩展名。
    const tail = dot > sep ? full.slice(dot) : '';
    const head = dot > sep ? full.slice(0, dot) : full;
    // 目录部分原样保留，文件名换成 `.原名.tmp-<uuid>`，所以临时文件与目标同目录。
    const cut = Math.max(head.lastIndexOf('/'), head.lastIndexOf('\\'));
    const dir = cut >= 0 ? head.slice(0, cut + 1) : '';
    const base = cut >= 0 ? head.slice(cut + 1) : head;
    return `${dir}.${base}.tmp-${randomUUID()}${tail}`;
}

/**
 * 原子地把 `text` 写到 `full`。
 *
 * 调用方负责校验路径（越界、编码），这里只负责"要么全写进去，要么没写"。
 *
 * @param {object} fs 窄 fs 端口，至少要有 `writeFile`；有 `rename` 才真正原子。
 * @param {string} full 目标文件的绝对路径。
 * @param {string} text 内容。
 * @param {{ stage?: string, sync?: boolean }} [options] `stage` 只用于日志语义；
 *   `sync` 为 true 时尽力 fsync（端口有 `open` 才做）。
 * @returns {Promise<boolean>} 是否走了原子路径。false 表示端口不支持 rename。
 */
export async function writeFileAtomic(fs, full, text, options = {}) {
    if (typeof fs?.writeFile !== 'function')
        return false;
    // 端口没有 rename：只能直接写。显式返回 false，让调用方有机会知情。
    if (typeof fs.rename !== 'function') {
        await fs.writeFile(full, text, 'utf8');
        return false;
    }
    const temp = tempPathFor(full);
    try {
        await fs.writeFile(temp, text, 'utf8');
        if (options.sync === true)
            await fsyncBestEffort(fs, temp);
        await fs.rename(temp, full);
        return true;
    }
    catch (error) {
        // 临时文件留在目录里会让下一次采集把它当数据、也会让用户看到垃圾。
        // 清理失败不掩盖真正的错误。
        if (typeof fs.unlink === 'function') {
            try {
                await fs.unlink(temp);
            }
            catch {
                // 已经被 rename 走了、或压根没建出来：都不是要处理的状况。
            }
        }
        throw error;
    }
}

/**
 * 尽力把已写入的内容刷到磁盘。
 *
 * 断电时"rename 成功但数据还在页缓存里"仍可能留下空文件，所以 fsync 才是完整的
 * 加固。但它需要 `open`/`fsync` 两个原语，窄端口不保证有——没有就跳过，原子性
 * 本身不受影响（rename 保证的是"不会看到半截文件"，不是"一定已落盘"）。
 */
async function fsyncBestEffort(fs, path) {
    if (typeof fs.open !== 'function' || typeof fs.fsync !== 'function')
        return;
    let handle;
    try {
        handle = await fs.open(path, 'r+');
        await fs.fsync(handle);
    }
    catch {
        // 刷盘失败不该让一次内容正确的写入变成失败。
    }
    finally {
        if (handle !== undefined && typeof handle?.close === 'function') {
            try {
                await handle.close();
            }
            catch {
                // 同上：关闭失败不影响已经写入的内容。
            }
        }
    }
}

/**
 * 建父目录再原子写。调用方九成都要这两步连着做，分开写容易漏掉前一半。
 *
 * @param {object} fs 窄 fs 端口。
 * @param {string} full 目标文件的绝对路径。
 * @param {string} text 内容。
 * @param {{ sync?: boolean }} [options] 见 {@link writeFileAtomic}。
 * @returns {Promise<boolean>} 是否走了原子路径。
 */
export async function writeFileEnsuringDir(fs, full, text, options = {}) {
    await fs.mkdir(dirname(full), { recursive: true });
    return writeFileAtomic(fs, full, text, options);
}
