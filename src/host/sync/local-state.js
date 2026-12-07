/**
 * 插件私有状态：存储域句柄 + 工作区文件读写。
 *
 * 不碰网络，不写 DSH 配置。所有文件写入都被锁在 `workspacePath` 之内。
 */
import { randomUUID } from 'node:crypto';
import { isAbsolute, relative, resolve as resolvePath, sep } from 'node:path';
import { DEFAULT_REMOTE_HISTORY_LIMIT, LOCAL_DIR, MAX_JOURNAL_ENTRIES, MAX_PENDING_SETTINGS_ENTRIES, MAX_ROLLBACK_ENTRIES, NO_HOOKS_DIR, REMOTE_DIR, SNAPSHOT_DIR, } from '../core/constants.js';
import { writeFileAtomic } from '../core/atomic-write.js';
import { fail } from '../core/errors.js';
import { safePath } from '../core/manifest.js';
import { ACTIVE_ACTION_KEY, SCHEDULER_STATE_KEY } from '../core/store-spec.js';
/** 机器 id 的形状：UUID 的小写十六进制与连字符。 */
const MACHINE_ID_RE = /^[0-9a-f-]+$/;
/**
 * 快照 id 的形状：ISO 时间戳把冒号换成连字符，再补一个序号。
 *
 * 只放行 `[A-Za-z0-9_.-]`，因为目录名最终要经过 `safePath`（它拒绝冒号等字符），
 * 而 Windows 本来也不允许路径里出现冒号。
 */
const STAMP_RE = /^[A-Za-z0-9_.-]+$/;
/**
 * 校验快照 id。
 *
 * @param {unknown} stamp 调用方给的快照 id。
 * @returns {string} 合法的快照 id。
 */
function assertStamp(stamp) {
    if (typeof stamp !== 'string' || stamp === '' || !STAMP_RE.test(stamp) || stamp === '.' || stamp === '..') {
        fail('snapshot', 'INVALID_SNAPSHOT_ID', `invalid snapshot id: ${String(stamp)}`);
    }
    return stamp;
}
/** path 是否落在 root 之内（含 root 本身）。 */
function isInside(path, root) {
    if (typeof root !== 'string' || root.length === 0)
        return false;
    const rel = relative(resolvePath(root), resolvePath(path));
    return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
}
/** 文件或目录是否存在；没有 `access` 端口的 fs 一律当作不存在。 */
async function exists(fs, path) {
    if (typeof fs.access !== 'function')
        return false;
    try {
        await fs.access(path);
        return true;
    }
    catch {
        return false;
    }
}
/**
 * 校验工作区路径，返回解析后的绝对路径或抛错。
 *
 * 拒绝空、非绝对、位于 node_modules 之内，以及与 DSH 自身目录（受保护目录）
 * 有任何重叠的路径——写错这里等于让插件去动它自己的安装目录。
 *
 * @param {unknown} workspacePath 配置里的工作区路径。
 * @param {string[]} [forbiddenRoots] 受保护目录。
 * @returns {string} 解析后的绝对路径。
 */
export function assertWorkspaceAllowed(workspacePath, forbiddenRoots = []) {
    if (typeof workspacePath !== 'string' || workspacePath.length === 0)
        fail('state', 'INVALID_WORKSPACE', 'workspacePath is required');
    if (!isAbsolute(workspacePath))
        fail('state', 'INVALID_WORKSPACE', 'workspacePath must be absolute');
    const resolved = resolvePath(workspacePath);
    if (resolved.split(sep).includes('node_modules')) {
        fail('state', 'WORKSPACE_FORBIDDEN', 'workspacePath must not be inside node_modules');
    }
    for (const root of forbiddenRoots) {
        if (isInside(resolved, root) || isInside(resolvePath(root), resolved)) {
            fail('state', 'WORKSPACE_FORBIDDEN', 'workspacePath overlaps a protected DSH directory');
        }
    }
    return resolved;
}
/**
 * 构造本地状态读写器。
 *
 * @param {{ domain: object, workspacePath: string, forbiddenRoots?: string[], fs: object }} ports
 *   已打开的存储域、工作区路径、受保护目录与文件系统端口。
 * @returns {object} 状态读写器。
 */
export function createLocalState({ domain, workspacePath, forbiddenRoots = [], fs }) {
    if (domain === undefined || typeof domain.global?.get !== 'function')
        fail('state', 'DOMAIN_UNAVAILABLE', 'an opened storage domain is required');
    if (fs === undefined || typeof fs.mkdir !== 'function' || typeof fs.readFile !== 'function' || typeof fs.writeFile !== 'function') {
        fail('state', 'FS_UNAVAILABLE', 'an fs implementation is required');
    }
    const workspace = assertWorkspaceAllowed(workspacePath, forbiddenRoots);
    // 两个子目录共用同一个根校验：根合法，子目录必然在它之内。
    const remote = resolvePath(workspace, REMOTE_DIR);
    const local = resolvePath(workspace, LOCAL_DIR);
    const rollback = domain.table('rollback');
    const journal = domain.table('journal');
    const pendingSettings = domain.table('pending_settings');
    const syncHistory = domain.table('sync_history');
    // 单行表：键恒为 ACTIVE_ACTION_KEY。见 store-spec.js 里 activeActionSchema 的说明——
    // 它存在的唯一目的是熬过装包触发的宿主 reload。
    const activeAction = domain.table('active_action');
    // 单行表：定时备份的补跑判断要读"上次成功备份"的时间。它和 sync_history、
    // global.lastSyncAt 都分开，见 store-spec.js 里 schedulerStateSchema 的说明。
    const schedulerState = domain.table('scheduler_state');
    /** 把表裁剪到只留最近 maxEntries 条；删不掉就报错，不静默留下垃圾。 */
    async function rotate(table, maxEntries, stage) {
        const keys = [...table.keys()].sort();
        if (keys.length > maxEntries) {
            for (const key of keys.slice(0, keys.length - maxEntries)) {
                const removed = await table.delete(key);
                if (!removed)
                    fail(stage, 'ROTATION_FAILED', `failed to remove old ${stage} record`);
            }
        }
    }
    const state = {
        workspace,
        remoteWorkspace: remote,
        localWorkspace: local,
        get() { return domain.global.get(); },
        async set(patch) {
            const current = domain.global.get();
            await domain.global.set({ ...current, ...patch });
            return domain.global.get();
        },
        /** 取本机 id；没有或格式不对就生成一个并落盘。 */
        async ensureMachineId() {
            const current = domain.global.get();
            if (typeof current.machineId === 'string' && MACHINE_ID_RE.test(current.machineId))
                return current.machineId;
            const machineId = randomUUID();
            await domain.global.set({ ...current, machineId });
            return machineId;
        },
        /** 建出两个子目录的骨架（远端含空 hooks 目录）。 */
        async ensureWorkspace() {
            await fs.mkdir(resolvePath(remote, NO_HOOKS_DIR), { recursive: true });
            await fs.mkdir(local, { recursive: true });
        },
        /**
         * 读工作区里的一个文件。
         *
         * "还没写过"是正常状态而不是失败：全新机器没有任何远端文件的本地副本，
         * 而首次恢复恰恰要逐个读取它们来和远端比对。所以这里把平台码翻译成调用方
         * 统一容忍的 NOT_FOUND。
         *
         * @param {string} path 相对工作区的同步路径。
         * @returns {Promise<string>}
         */
        async readFile(path) {
            const safe = safePath(path, 'state');
            const full = resolvePath(remote, safe);
            if (!isInside(full, remote))
                fail('state', 'PATH_ESCAPE', 'resolved path escapes workspace');
            try {
                return await fs.readFile(full, 'utf8');
            }
            catch (error) {
                // 这里还顺手拆掉一个真实的坑：node 报的是 ENOENT，而测试里注入的
                // 假实现报的是 NOT_FOUND。生产路径从未命中自己的守卫，只有假实现
                // 命中过——把平台码翻译成统一的契约，两边才说同一种语言。
                if (error?.code === 'ENOENT')
                    fail('state', 'NOT_FOUND', `no local file at ${safe}`);
                throw error;
            }
        },
        /**
         * 写工作区里的一个文件（自动建父目录）。
         *
         * @param {string} path 相对工作区的同步路径。
         * @param {string} text 文件内容。
         * @returns {Promise<void>}
         */
        async writeFile(path, text) {
            const safe = safePath(path, 'state');
            const full = resolvePath(remote, safe);
            if (!isInside(full, remote))
                fail('state', 'PATH_ESCAPE', 'resolved path escapes workspace');
            const mkdirTarget = resolvePath(full, '..');
            await fs.mkdir(mkdirTarget, { recursive: true });
            await writeFileAtomic(fs, full, text);
        },
        /**
         * 删掉本插件早先写下的文件。
         *
         * 用于某个插件行不再同步（或被卸载）的时候：它的旧文件不能留在工作区，
         * 否则下一次恢复会把它当成当前状态读进去。文件本来就不在也算成功——
         * 目标就是"它不存在"。
         *
         * @param {string} path 相对工作区的同步路径。
         * @returns {Promise<boolean>} 是否真的删掉了一个文件。
         */
        async removeFile(path) {
            const safe = safePath(path, 'state');
            const full = resolvePath(remote, safe);
            if (!isInside(full, remote))
                fail('state', 'PATH_ESCAPE', 'resolved path escapes workspace');
            // 没有 unlink 的 fs 端口是这次改动之前留下的；当作"删不掉"处理，
            // 备份会把它报成陈旧文件，而不是崩掉。
            if (typeof fs.unlink !== 'function')
                return false;
            try {
                await fs.unlink(full);
                return true;
            }
            catch (error) {
                if (error?.code === 'ENOENT')
                    return false;
                throw error;
            }
        },
        async writeRollback(syncId, payload) {
            await rollback.put(syncId, { createdAt: new Date().toISOString(), kind: payload.kind, payload: payload.data });
            await rotate(rollback, MAX_ROLLBACK_ENTRIES, 'rollback');
        },
        async readRollback(syncId) { return rollback.get(syncId); },
        async deleteRollback(syncId) { return rollback.delete(syncId); },
        async writeJournal(syncId, steps) {
            await journal.put(syncId, { steps, cursor: 0, status: 'started' });
            await rotate(journal, MAX_JOURNAL_ENTRIES, 'journal');
        },
        async updateJournal(syncId, patch) {
            await journal.update(syncId, (current) => {
                const record = (current !== null && typeof current === 'object' && !Array.isArray(current))
                    ? current
                    : {};
                return { ...record, ...patch };
            });
        },
        async readJournal(syncId) { return journal.get(syncId); },
        async listJournals() { return [...journal.entries()]; },
        async deleteJournal(syncId) { return journal.delete(syncId); },
        /**
         * 写下/刷新"有一个面板动作正在跑"这条落盘记录。
         *
         * 只写一条，永远覆盖：并发的面板动作在 Host 里已经被串行化（`actionRun`），
         * 所以任何时刻最多只有一个动作，多行只会让"哪个是真的"变成一道需要推理的题。
         *
         * @param {{ nonce: number, id: string }} record 动作标识。
         * @returns {Promise<void>}
         */
        async writeActiveAction(record) {
            const now = new Date().toISOString();
            await activeAction.put(ACTIVE_ACTION_KEY, {
                nonce: record.nonce,
                id: record.id,
                startedAt: now,
                beatAt: now,
            });
        },
        /** 只更新心跳时间。动作运行时每 `PROGRESS_HEARTBEAT_MS` 调一次。 */
        async touchActiveAction() {
            const beatAt = new Date().toISOString();
            await activeAction.update(ACTIVE_ACTION_KEY, (current) => {
                const record = (current !== null && typeof current === 'object' && !Array.isArray(current))
                    ? current
                    : {};
                return { ...record, beatAt };
            });
        },
        async readActiveAction() {
            const record = await activeAction.get(ACTIVE_ACTION_KEY);
            return record === undefined ? null : record;
        },
        async clearActiveAction() {
            await activeAction.delete(ACTIVE_ACTION_KEY);
        },
        /**
         * 记下"上一次成功备份"的时间，供启动时判断是否要补跑一次。
         *
         * @param {string} at ISO 时间戳。
         * @returns {Promise<void>}
         */
        async writeLastBackupAt(at) {
            const value = typeof at === 'string' && Number.isFinite(Date.parse(at)) ? at : new Date().toISOString();
            await schedulerState.put(SCHEDULER_STATE_KEY, { lastBackupAt: value });
        },
        /**
         * 读上次成功备份的时间；从未备份过返回 null。
         *
         * 存的是单行表，读到的也可能是旧版本写坏的形状，所以逐字段校验：宁可当作
         * "从没备份过"（会补一次），也不要被一条坏记录永久挡住补跑。
         *
         * @returns {Promise<string | null>}
         */
        async readLastBackupAt() {
            const record = await schedulerState.get(SCHEDULER_STATE_KEY);
            if (record === undefined || record === null || typeof record !== 'object')
                return null;
            const at = record.lastBackupAt;
            return typeof at === 'string' && Number.isFinite(Date.parse(at)) ? at : null;
        },
        /**
         * 记下"插件还没加载、暂时写不进去"的设置。
         *
         * 按插件行 id 归类，所以同一插件后来的恢复会替换队列里的旧副本，
         * 而不是层层堆叠。
         *
         * @param {string} id 插件行 id。
         * @param {object} record 待写入的记录。
         * @returns {Promise<void>}
         */
        async putPendingSetting(id, record) {
            await pendingSettings.put(id, record);
            await rotate(pendingSettings, MAX_PENDING_SETTINGS_ENTRIES, 'pending_settings');
        },
        async listPendingSettings() { return [...pendingSettings.entries()]; },
        async deletePendingSetting(id) { return pendingSettings.delete(id); },
        /**
         * 记一条活动历史（推送、恢复或快照）。
         *
         * 键用 `at` 加随机串：既能按字符串排序，又保证同一毫秒内的两条不互相覆盖。
         * 写入后按上限裁剪，超出的最旧记录会被删掉。
         *
         * 失败的操作也会记一条（`ok: false` + `error`）：面板要回答的是"上次备份
         * 什么时候、成没成"，只留成功的记录会让一次失败的推送在时间线上凭空消失，
         * 看起来像从来没跑过。
         *
         * @param {'backup'|'restore'|'snapshot'|'rollback'} kind 操作类型。
         * @param {number} revision 该次操作对应的版本号。
         * @param {string} at ISO 时间戳。
         * @param {number} [limit] 保留条数。
         * @param {boolean} [ok] 这次操作是否成功。
         * @param {string} [error] 失败原因，仅在 ok 为 false 时有意义。
         */
        async appendHistory(kind, revision, at, limit = DEFAULT_REMOTE_HISTORY_LIMIT, ok = true, error) {
            if (kind !== 'backup' && kind !== 'restore' && kind !== 'snapshot' && kind !== 'rollback')
                fail('history', 'INVALID_KIND', `invalid history kind: ${String(kind)}`);
            const key = `${at}-${randomUUID()}`;
            const row = { at, kind, revision, ok: ok !== false };
            // 只有失败才带原因：成功行里留一个空字符串会让面板多一条无意义的字段。
            if (row.ok === false && typeof error === 'string' && error !== '')
                row.error = error;
            await syncHistory.put(key, row);
            const max = Number.isInteger(limit) && limit > 0 ? limit : DEFAULT_REMOTE_HISTORY_LIMIT;
            await rotate(syncHistory, max, 'history');
        },
        /**
         * 列出活动历史，最新的在前。
         *
         * @param {number} [limit] 最多返回多少条。
         * @returns {Promise<Array<{id: string, at: string, kind: string, revision: number, ok: boolean, error: string|null}>>}
         */
        async listHistory(limit = DEFAULT_REMOTE_HISTORY_LIMIT) {
            const rows = [...syncHistory.entries()]
                .map(([key, value]) => ({ key, value }))
                .sort((a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : 0));
            const max = Number.isInteger(limit) && limit > 0 ? limit : DEFAULT_REMOTE_HISTORY_LIMIT;
            // 把表 key（`${at}-${uuid}`）作为 id 一起返回：面板用 id 当列表的 React key、
            // 也用它做归一化时的必填字段。过去只返回 at/kind/revision，客户端因缺 id
            // 把每条都过滤掉，历史永远显示为空。
            return rows.slice(0, max).map(({ key, value }) => ({
                id: key,
                at: value.at,
                kind: value.kind,
                revision: value.revision,
                // 旧行没有 ok 字段，一律当成功——它们本来也只记成功的事件。
                ok: value.ok !== false,
                error: typeof value.error === 'string' && value.error !== '' ? value.error : null,
            }));
        },
        /**
         * 把一份完整副本写进本地快照目录。
         *
         * 快照是纯本地的历史：它不联网、不需要仓库地址、不需要凭据助手，也不进
         * `fileHashes` 基线。所以哪怕远端从来没配置过，用户仍然有一份可以回滚的过去。
         *
         * 时间戳由调用方给（`now()` 的 ISO 串），这里只做文件名安全化：冒号在
         * Windows 上非法，而 `safePath` 只放行 `[A-Za-z0-9_./-]`。
         *
         * @param {string} stamp 快照 id（ISO 时间戳安全化后）。
         * @param {Record<string, string>} files 路径到内容的映射。
         * @returns {Promise<{ id: string, files: number }>}
         */
        async writeSnapshot(stamp, files) {
            const id = assertStamp(stamp);
            const written = Object.keys(files).length;
            for (const [path, text] of Object.entries(files)) {
                // 快照写在本地子目录里，绝不能借道 state.writeFile——那个写的是远端工作区。
                const safe = safePath(path, 'snapshot');
                const full = resolvePath(local, SNAPSHOT_DIR, id, safe);
                if (!isInside(full, local))
                    fail('snapshot', 'PATH_ESCAPE', 'resolved path escapes the local workspace');
                await fs.mkdir(resolvePath(full, '..'), { recursive: true });
                await writeFileAtomic(fs, full, text);
            }
            return { id, files: written };
        },
        /**
         * 列出本地快照，最新的在前。
         *
         * @returns {Promise<string[]>} 快照 id 列表。
         */
        async listSnapshots() {
            if (typeof fs.readdir !== 'function')
                return [];
            const root = resolvePath(local, SNAPSHOT_DIR);
            let entries;
            try {
                entries = await fs.readdir(root, { withFileTypes: true });
            }
            catch (error) {
                // 还没写过任何快照：目录不存在是正常状态，不是失败。
                if (error?.code === 'ENOENT' || error?.code === 'NOT_FOUND')
                    return [];
                throw error;
            }
            return entries
                .filter((entry) => entry.isDirectory())
                .map((entry) => entry.name)
                .filter((entry) => STAMP_RE.test(entry))
                .sort()
                .reverse();
        },
        /**
         * 读一份快照里的单个文件。
         *
         * 列表页只需要 manifest 这一份元数据，为它把整份快照读进内存是浪费。
         *
         * @param {string} stamp 快照 id。
         * @param {string} path 快照内的相对路径。
         * @returns {Promise<string>}
         */
        async readSnapshotFile(stamp, path) {
            const id = assertStamp(stamp);
            const safe = safePath(path, 'snapshot');
            const full = resolvePath(local, SNAPSHOT_DIR, id, safe);
            if (!isInside(full, local))
                fail('snapshot', 'PATH_ESCAPE', 'resolved path escapes the local workspace');
            try {
                return await fs.readFile(full, 'utf8');
            }
            catch (error) {
                if (error?.code === 'ENOENT')
                    fail('snapshot', 'NOT_FOUND', `no snapshot file at ${safe}`);
                throw error;
            }
        },
        /**
         * 读回一份快照的全部文件。
         *
         * @param {string} stamp 快照 id。
         * @returns {Promise<Record<string, string>>} 路径到内容的映射。
         */
        async readSnapshot(stamp) {
            const id = assertStamp(stamp);
            if (typeof fs.readdir !== 'function')
                fail('snapshot', 'FS_UNAVAILABLE', 'this Host cannot list snapshots');
            const files = {};
            const walk = async (relative) => {
                const full = resolvePath(local, SNAPSHOT_DIR, id, relative);
                for (const entry of await fs.readdir(full, { withFileTypes: true })) {
                    const next = relative === '' ? entry.name : `${relative}/${entry.name}`;
                    if (entry.isDirectory()) {
                        await walk(next);
                    }
                    else if (entry.isFile()) {
                        const safe = safePath(next, 'snapshot');
                        const file = resolvePath(local, SNAPSHOT_DIR, id, safe);
                        if (!isInside(file, local))
                            fail('snapshot', 'PATH_ESCAPE', 'resolved path escapes the local workspace');
                        files[next] = await fs.readFile(file, 'utf8');
                    }
                }
            };
            await walk('');
            return files;
        },
        /**
         * 只保留最近 `keep` 份快照，更旧的删掉。
         *
         * 删不掉不算失败：磁盘上多留一份旧历史远好过让一次备份因为清理失败而报错。
         *
         * @param {number} keep 保留份数。
         * @returns {Promise<string[]>} 实际删掉的快照 id。
         */
        async pruneSnapshots(keep) {
            if (typeof fs.rm !== 'function')
                return [];
            const ids = await state.listSnapshots();
            const stale = ids.slice(Math.max(0, keep));
            const removed = [];
            for (const id of stale) {
                try {
                    await fs.rm(resolvePath(local, SNAPSHOT_DIR, id), { recursive: true, force: true });
                    removed.push(id);
                }
                catch {
                    // 见上：清理是尽力而为。
                }
            }
            return removed;
        },
    };
    return state;
}
