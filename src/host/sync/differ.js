/**
 * 纯三方比对：只比哈希，不碰 I/O，也不写配置。
 *
 * 基准是上次同步时记录的状态，本地是当前工作区，远端是仓库最新一次提交。
 * 三个哈希两两比较，就能说清"谁改了、要不要冲突"。
 */
import { safePath } from '../core/manifest.js';
/** 两个哈希是否相同（含都为 null 的情况）。 */
function same(a, b) {
    return a === b;
}
/**
 * 判断单个文件的三方状态。
 *
 * @param {string | null} baseHash 基准哈希。
 * @param {string | null} localHash 本地哈希。
 * @param {string | null} remoteHash 远端哈希。
 * @param {string} path 文件路径（会先做安全校验）。
 * @returns {'equal' | 'remote-changed' | 'local-changed' | 'conflict'}
 */
export function compareFile(baseHash, localHash, remoteHash, path) {
    safePath(path, 'differ');
    if (same(localHash, remoteHash))
        return 'equal';
    if (same(localHash, baseHash))
        return 'remote-changed';
    if (same(remoteHash, baseHash))
        return 'local-changed';
    return 'conflict';
}
/**
 * 为每个文件算出恢复时该怎么做。
 *
 * @param {{ base?: Record<string, string>, local?: Record<string, string>, remote?: Record<string, string> }} hashes
 *   三方哈希表。
 * @param {Record<string, 'cloud' | 'local'>} [decision] 用户逐条选择的冲突处理方式。
 * @param {{ defaultChoice?: 'cloud' | 'local' }} [options]
 * @returns {Array<{ path: string, status: string, action: 'skip' | 'take-remote' | 'keep-local' | 'conflict' }>}
 */
export function planRestore({ base = {}, local = {}, remote = {} } = {}, decision = {}, options = {}) {
    const paths = new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)]);
    const planned = [];
    for (const rawPath of paths) {
        const path = safePath(rawPath, 'differ');
        const baseHash = base[path] ?? null;
        const localHash = local[path] ?? null;
        const remoteHash = remote[path] ?? null;
        const status = compareFile(baseHash, localHash, remoteHash, path);
        const choice = decision[path];
        let action;
        if (status === 'equal')
            action = 'skip';
        else if (status === 'remote-changed')
            action = 'take-remote';
        else if (status === 'local-changed')
            action = 'keep-local';
        else {
            // 冲突只由用户逐项选择或调用方给的默认值决定：
            // - 手动恢复两者都不给 → 返回 conflict，面板弹窗逐项裁决；
            // - 定时恢复在「本机优先」下传 defaultChoice:'local' → 自动保留本机。
            const effective = choice ?? options.defaultChoice;
            if (effective === 'cloud')
                action = 'take-remote';
            else if (effective === 'local')
                action = 'keep-local';
            else
                action = 'conflict';
        }
        planned.push({ path, status, action });
    }
    // 未解决的冲突只"报出"，不抛异常。规划器不能替用户做决定，而在这里抛错就
    // 连问都没法问了：调用方需要这份冲突路径清单，才能让用户逐条选择。真正要求
    // 有决定的调用方（restore）会在写任何东西之前先查 `unresolvedConflicts`。
    return planned;
}
/** 仍在等待决定的路径；为空表示计划可以直接执行。 */
export function unresolvedConflicts(planned) {
    return planned.filter((item) => item.action === 'conflict');
}
/**
 * 计划里是否有需要从远端取的内容。
 *
 * @param {Array<{ action: string }>} planned 规划结果。
 * @returns {boolean}
 */
export function hasChanges(planned) {
    return planned.some((item) => item.action === 'take-remote');
}
/**
 * 把 manifest 的条目列表压成 path -> sha256 的表。
 *
 * @param {{ entries: Array<{ path: string, sha256: string }> }} manifest
 * @returns {Record<string, string>}
 */
export function hashMapFromManifest(manifest) {
    const result = {};
    for (const entry of manifest.entries)
        result[entry.path] = entry.sha256;
    return result;
}
