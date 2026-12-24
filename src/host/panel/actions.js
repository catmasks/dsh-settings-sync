/**
 * 面板动作分发。
 *
 * 设置面板是唯一入口（插件不注册斜杠命令），所以用户能启动的每个编排操作都在
 * 这里点名。纯函数：不碰服务、不做 I/O，白名单因此能脱离 Host 单测。
 */
import { SAFE_PATH_RE } from '../core/constants.js';
import { fail } from '../core/errors.js';
/** 面板可以发送的全部动作 id；其余一律拒绝。 */
export const ACTION_IDS = Object.freeze([
    // 把本机推到仓库。
    'backup',
    // 把仓库拉到本机。
    'restore',
    // 只读：这次恢复会改什么，好让面板先给用户看。
    // 与 'restore' 分开命名，预览永远不会被误当成真正写入的动作。
    'preview',
    // 首次采纳：以本机数据为基线。
    'join-local',
    // 首次采纳：以仓库数据为基线。
    'join-cloud',
    // 冲突处理：参数是 path -> 'cloud' | 'local' 的 JSON 映射，在用户为每个
    // 冲突文件选边之后发送。故意没有"全部选同一边"的动作：批量默认正是过去悄悄
    // 覆盖对方的元凶；用户真想那样时，面板可以在客户端一次性填满所有行。
    'resolve-paths',
    // 崩溃恢复：按 journal id 回滚一次被中断的恢复。
    'rollback',
    // 本地快照路线：纯本地历史，不联网、不需要仓库地址。
    // 'snapshot' 立刻存一份；'snapshots' 只读列出；'restore-snapshot' 参数是快照 id。
    'snapshot',
    'snapshots',
    'restore-snapshot',
    // 恢复/回滚之后原本有一条"让宿主重载插件条目"的收尾动作，已经删掉了。
    // 理由：它靠 HMR 只换模块，换不掉那些持有旧代码的插件——用户按下按钮、
    // 看到"已重新加载"，插件行为却没变，那是比没有按钮更糟的结果。插件也没有
    // 能力真的重启进程（桌面版单实例锁 + launcher 生命周期，见 README）。
    // 现在面板直接把"请手动重启 DSH"说清楚，不再提供一个假装有用的按钮。
    // 放弃一条排队等插件的设置。队列原本只有"插件装上"这一个出口；用户不打算
    // 装那个插件时，它需要一个明确的终点，否则面板上的提示永远不会消失。
    // 参数是插件配置的 entry id。
    'discard-pending',
    // 历史分叉的裁决。新机器的工作区仓库是各自 init 的，首个提交是无父的根提交，
    // 与远端已有历史没有共同祖先，直接推必然被 non-fast-forward 拒绝。备份在那里
    // 停下并把选择交回面板；这个动作就是用户的选择本身。
    'resolve-divergence',
    // 回退到某个提交。参数是提交 sha，只改本机，不动远端。
    'restore-commit',
    // 关闭冲突弹窗 = 放弃这次恢复：记一条恢复失败历史，本机一个字节都不改。
    'cancel-restore',
]);
/**
 * 校验已解析的面板动作请求。
 *
 * 任何不可用的输入（非对象、非正 nonce、非字符串 id）都返回 null：
 * 一次畸形请求绝不能把通道搞崩，也不能触发动作。
 *
 * `id` 故意不在这里校验——白名单归 resolveAction 管，这样坏 id 也会在同一个
 * nonce 下产生一条可读的错误。
 *
 * @param {unknown} parsed 已解析的请求对象。
 * @returns {{ nonce: number, id: string, arg: string } | null}
 */
export function parseActionPayload(parsed) {
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed))
        return null;
    const candidate = parsed;
    for (const key of Object.keys(candidate)) {
        if (key !== 'nonce' && key !== 'id' && key !== 'arg')
            return null;
    }
    const nonce = candidate.nonce;
    if (typeof nonce !== 'number' || !Number.isFinite(nonce) || nonce <= 0)
        return null;
    if (typeof candidate.id !== 'string')
        return null;
    return {
        nonce,
        id: candidate.id,
        arg: typeof candidate.arg === 'string' ? candidate.arg : '',
    };
}
/**
 * 解析面板发来的 JSON 请求字符串（兼容旧调用方）。
 *
 * @param {unknown} raw 原始字符串。
 * @returns {{ nonce: number, id: string, arg: string } | null}
 */
export function parseActionRequest(raw) {
    if (typeof raw !== 'string' || raw.trim() === '')
        return null;
    let parsed;
    try {
        parsed = JSON.parse(raw);
    }
    catch {
        return null;
    }
    return parseActionPayload(parsed);
}
/**
 * 解析面板的逐路径决策表。
 *
 * 只接受 `cloud` 与 `local` 两种选择，被篡改或过期的负载无法引入第三种冲突
 * 解释。空参数或解析失败必须是用户看得见的错误：替用户默默做决定，正是这个功能
 * 要避免的事。
 *
 * @param {unknown} raw 决策表的 JSON 字符串。
 * @returns {Record<string, 'cloud' | 'local'>}
 */
export function parsePathChoices(raw) {
    if (typeof raw !== 'string' || raw.trim() === '') {
        fail('action', 'MISSING_CONFLICT_CHOICES', 'resolve-paths requires a JSON decision map');
    }
    let parsed;
    try {
        parsed = JSON.parse(raw);
    }
    catch {
        fail('action', 'INVALID_CONFLICT_CHOICES', 'conflict decision map is not valid JSON');
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        fail('action', 'INVALID_CONFLICT_CHOICES', 'conflict decision map must be a JSON object');
    }
    // null 原型 + 路径形状校验：__proto__/constructor 这类键不该进决策表，
    // 更不能借普通对象的原型链影响下游裁决。
    const decisions = Object.create(null);
    for (const [path, choice] of Object.entries(parsed)) {
        // SAFE_PATH_RE 允许下划线，__proto__ 会过关；null 原型已使其无害，
        // 但显式拒绝危险键，和 MCP/存储层保持同一套防线。
        if (path === '__proto__' || path === 'constructor' || path === 'prototype'
            || !SAFE_PATH_RE.test(path)) {
            fail('action', 'INVALID_CONFLICT_CHOICES', 'conflict choice path is not a safe relative path');
        }
        if (choice !== 'cloud' && choice !== 'local') {
            fail('action', 'INVALID_CONFLICT_CHOICES', `conflict choice for ${path} must be "cloud" or "local"`);
        }
        decisions[path] = choice;
    }
    if (Object.keys(decisions).length === 0) {
        fail('action', 'MISSING_CONFLICT_CHOICES', 'conflict decision map is empty');
    }
    return decisions;
}
/** 是否属于白名单动作。 */
function isActionId(value) {
    return ACTION_IDS.includes(value);
}
/**
 * 把动作 id 和面板参数映射成一次具体的编排调用。
 *
 * 只有 `rollback` 需要 journal id；其他动作都忽略参数，所以 `actionArg` 里的
 * 残留值不会改变它们的行为。
 *
 * @param {string} id 动作 id。
 * @param {string} arg 面板参数。
 * @returns {{ method: string, args: unknown[] }}
 */
export function resolveAction(id, arg) {
    if (!isActionId(id)) {
        fail('action', 'UNKNOWN_ACTION', `unknown action: ${id === '' ? '(empty)' : id}`);
    }
    switch (id) {
        case 'backup':
            return { method: 'backup', args: [] };
        case 'restore':
            return { method: 'restore', args: [] };
        case 'cancel-restore':
            return { method: 'cancelRestore', args: [] };
        case 'preview':
            return { method: 'preview', args: [] };
        case 'join-local':
            return { method: 'join', args: [{ adopt: 'local' }] };
        case 'join-cloud':
            return { method: 'join', args: [{ adopt: 'cloud' }] };
        case 'resolve-paths':
            return { method: 'resolve', args: [parsePathChoices(arg)] };
        case 'rollback': {
            const syncId = arg.trim();
            if (syncId === '')
                fail('action', 'MISSING_SYNC_ID', 'rollback requires a sync id');
            return { method: 'rollbackPending', args: [syncId] };
        }
        // 本地快照路线：纯本地历史，不联网、不需要仓库地址。
        case 'snapshot':
            return { method: 'snapshot', args: [] };
        case 'snapshots':
            return { method: 'listSnapshots', args: [] };
        case 'restore-snapshot': {
            const id = arg.trim();
            if (id === '')
                fail('action', 'MISSING_SNAPSHOT_ID', 'restore-snapshot requires a snapshot id');
            return { method: 'restoreSnapshot', args: [id] };
        }
        case 'discard-pending': {
            const pluginId = arg.trim();
            if (pluginId === '')
                fail('action', 'MISSING_PLUGIN_ID', 'discard-pending requires a plugin id');
            return { method: 'discardPendingSetting', args: [pluginId] };
        }
        // 历史分叉的两个出口。'local' 是把本机接到远端历史之上再推（本机赢），
        // 'cloud' 是把仓库整份恢复到本机（仓库赢）。参数只有这两个值，别的一律拒绝：
        // 这里含糊不得，含糊就是又悄悄覆盖了某一边。
        case 'resolve-divergence': {
            const side = arg.trim();
            if (side !== 'local' && side !== 'cloud')
                fail('action', 'INVALID_DIVERGENCE_SIDE', `unknown divergence choice: ${side === '' ? '(empty)' : side}`);
            return side === 'local'
                ? { method: 'backup', args: [undefined, { overwriteRemote: true }] }
                : { method: 'restore', args: [{ defaultChoice: 'cloud' }] };
        }
        // 回退到某个提交：只把那个版本恢复到本机，远端不动，也不重写任何历史。
        // sha 只接受十六进制，避免把任意字符串拼进 `git show` 的参数里。
        case 'restore-commit': {
            const sha = arg.trim();
            if (!/^[0-9a-f]{4,64}$/i.test(sha))
                fail('action', 'INVALID_COMMIT', `restore-commit requires a commit id: ${sha === '' ? '(empty)' : sha}`);
            return { method: 'restore', args: [{ defaultChoice: 'cloud' }, { commit: sha.toLowerCase() }] };
        }
    }
}
