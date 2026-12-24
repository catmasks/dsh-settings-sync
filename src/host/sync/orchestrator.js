/**
 * 同步流程编排：status / join / backup / restore / resolve。
 * 纯逻辑 + 注入端口（transport、state、writer、flag reader）。
 * 这里不直接 import 服务、不碰网络、不写 DSH——那些都在端口里。
 */
import { COMMIT_MESSAGE, COMMIT_PREFIX, DATA_PATHS, DEFAULT_MAX_SNAPSHOTS, DEFAULT_MAX_TOTAL_MEGABYTES, DEFAULT_REMOTE_HISTORY_LIMIT, ENABLE_TIMEOUT_MS, PLUGIN_ID, AGENT_INSTRUCTIONS_PATH, CREDENTIAL_HELPER_HINT, EXCLUDED_SETTINGS_PATH, FOREIGN_SETTINGS_PREFIX, INVENTORY_PATH, MANIFEST_PATH, MAX_CONFLICT_PAYLOAD_BYTES, MAX_FILE_BYTES, MAX_TOTAL_BYTES, MCP_CONNECTIONS_PATH, PLUGIN_DATA_PREFIX, PROMPTS_PATH, UI_NAMESPACE_PATH, LEGACY_SHARED_PATH, LEGACY_MACHINE_PREFIX, commitMessageFor, } from '../core/constants.js';
import { fail, redactError } from '../core/errors.js';
import { hashMapFromManifest, planRestore, unresolvedConflicts } from './differ.js';
import { connectionsToJson, isStorableConnection, mergeConnection, parseConnections, sanitizeConnectionSet, } from '../mcp/mcp-connections.js';
import { buildManifest, isTextPath, normalizeJson, safePath, sha256, validateData, validateEntry, validateManifest, validateText, verifyBlob, } from '../core/manifest.js';
import { diffText } from '../core/text-diff.js';
import { guardFeature, guardSyncLayers, isDataEnabled } from '../core/feature-registry.js';
import { describeMissingSettings, missingConnectionSettings } from '../core/setup-check.js';
import { buildInventory, inventoryToJson, isReplayableSpec, parseInventory, planInstalls, sameInventoryEntries, versionDrift, } from '../dsh/plugin-inventory.js';
const isRecord = (value) => (typeof value === 'object' && value !== null && !Array.isArray(value));
// 插件行 id 由用户自选，可能含路径不允许的字符。所以 id 原样存在文件**内容**里
// （见 FOREIGN_SETTINGS_PREFIX），这里只做扁平化：文件名是标签，负载才是真相。
//
// 扁平化有损：`a/b` 与 `a_b` 会撞成同名，两个插件就会无声地互相覆盖备份。
// 因此撞名的会追加原 id 的短哈希，既保持区分，常见情况下文件名又可读。
/**
 * 把插件行 id 映射成仓库里的文件名，撞名时追加短哈希。
 *
 * @param {string} id 插件行 id。
 * @param {Set<string>} [taken] 本轮已占用的文件名。
 * @returns {string} `settings/plugins/<flat>.json`。
 */
function settingsFileName(id, taken = new Set()) {
    const flat = id.replace(/[^A-Za-z0-9_.-]/g, '_');
    const plain = `${FOREIGN_SETTINGS_PREFIX}${flat}.json`;
    if (!taken.has(plain))
        return plain;
    const digest = sha256(id).slice(0, 8);
    return `${FOREIGN_SETTINGS_PREFIX}${flat}-${digest}.json`;
}
/**
 * 计算每个文件的 sha256。
 *
 * @param {Record<string, string>} files 路径到内容的映射。
 * @returns {Record<string, string>} 路径到哈希的映射。
 */
function fileHashes(files) {
    const result = {};
    for (const [path, value] of Object.entries(files))
        result[path] = sha256(value);
    return result;
}
/**
 * 远端清单描述的内容是否与本机这次采集的内容逐字节一致。
 *
 * 只比内容文件：manifest 自身是元数据，两端必然不同。路径多一个、少一个、
 * 或哈希不同都算不一致——那种远端提交是另一台机器的真实改动，绝不能在
 * "本机内容没变"的短路里被当成 no-changes 悄悄对齐掉。
 *
 * @param {object} manifest 已通过校验的远端 manifest。
 * @param {Record<string,string>} newHashes 本机采集内容 path -> sha256。
 * @returns {boolean}
 */
function remoteContentMatches(manifest, newHashes) {
    const remoteHashes = hashMapFromManifest(manifest);
    delete remoteHashes[MANIFEST_PATH];
    const remotePaths = Object.keys(remoteHashes);
    const localPaths = Object.keys(newHashes);
    if (remotePaths.length !== localPaths.length)
        return false;
    return localPaths.every((path) => remoteHashes[path] === newHashes[path]);
}
/**
 * 算出「回滚落地之后」应该记成本机基线的哈希表。
 *
 * 三方比对（base / 工作区 / 仓库）里，基线代表「本机当前认定的起点」。回滚把工作区
 * 镜像改成了快照那一版，基线却留在回滚之前，下一步预览就会把仓库判成没变、把工作区
 * 判成本机有意改过，于是恢复什么都不写。所以回滚结束必须把基线一起推进。
 *
 * 哈希取自**回读**的工作区文件，而不是手上这份内存数据：只有与 `localFileHashes()`
 * 读到的字节完全一致，基线与工作区才不会自相矛盾。
 *
 * @param {object} state 状态端口（要 `get()` 与 `readFile()`）。
 * @param {ReadonlyArray<{path: string, data: unknown}>} applied 本次回滚写过的文件。
 * @param {Record<string, unknown>} entries 快照里的原始条目。
 * @returns {Promise<Record<string, string>>} 新的基线哈希表。
 */
async function revertBaseline(state, applied, entries) {
    const baseline = state.get().fileHashes;
    const result = {};
    if (baseline !== null && typeof baseline === 'object') {
        for (const [path, hash] of Object.entries(baseline))
            result[path] = hash;
    }
    for (const item of applied) {
        let text;
        try {
            text = typeof state.readFile === 'function' ? await state.readFile(item.path) : undefined;
        }
        catch {
            // 回读失败（文件被外部删掉、端口没实现）时退回"我们刚写进去的内容"。
            // 宁可基线略微乐观，也不要因为一次读盘异常让整次回滚前功尽弃。
            text = undefined;
        }
        // 回读失败时退回"我们刚写进去的内容"。文本类路径刚写进去的是原文，
        // 不能再用 `normalizeJson()` 序列化一次——那会得到不同字节，基线随之算错。
        const raw = entries[item.path];
        const fallback = isTextPath(item.path)
            ? typeof raw === 'string' ? raw : String(raw ?? '')
            : normalizeJson(raw);
        result[item.path] = sha256(text ?? fallback);
    }
    return result;
}
// 每个 manifest 条目声明自己属于哪个同步层。文件名按层前缀命名，所以这里是
// 纯映射，不依赖配置。
/**
 * 判断一个路径属于哪个同步层。
 *
 * @param {string} path 仓库内路径。
 * @returns {'settings'|'plugins'|'mcp'|'prompts'|'skills'|'agentPresets'|'agentInstructions'|'ui'|'pluginData'}
 */
function kindForPath(path) {
    if (path === MCP_CONNECTIONS_PATH)
        return 'mcp';
    if (path === PROMPTS_PATH)
        return 'prompts';
    if (path === UI_NAMESPACE_PATH)
        return 'ui';
    if (path === AGENT_INSTRUCTIONS_PATH)
        return 'agentInstructions';
    if (path.startsWith(PLUGIN_DATA_PREFIX))
        return 'pluginData';
    if (path.startsWith('skills/'))
        return 'skills';
    if (path.startsWith('agent-presets/'))
        return 'agentPresets';
    if (path.startsWith('plugins/') || path === INVENTORY_PATH)
        return 'plugins';
    return 'settings';
}
// settingsFileName 的逆操作：只有外来设置前缀下的文件才带插件配置，且以负载里
// 的 id 为准，因为文件名可能已被扁平化。
/**
 * 从外来设置文件里取出插件配置；不是该形状则返回 undefined。
 *
 * @param {string} path 仓库内路径。
 * @param {unknown} data 解析后的负载。
 * @returns {{ id: string, config: object } | undefined}
 */
function pluginConfigFrom(path, data) {
    if (!path.startsWith(FOREIGN_SETTINGS_PREFIX) || !isRecord(data))
        return undefined;
    if (typeof data.id !== 'string' || data.id === '' || !isRecord(data.config))
        return undefined;
    return { id: data.id, config: data.config };
}
/**
 * 把文件集合转成 manifest 条目。
 *
 * @param {Record<string, string>} files 路径到内容的映射。
 * @returns {Array<{ kind: string, path: string, sha256: string, size: number }>}
 */
function manifestEntries(files) {
    return Object.entries(files).map(([path, text]) => ({
        kind: kindForPath(path),
        path,
        sha256: sha256(text),
        size: Buffer.byteLength(text, 'utf8'),
    }));
}
/**
 * 某个路径是否落在本次真正采集过的模块里。
 *
 * @param {string[]|null|undefined} owned 模块前缀（以 / 结尾的是目录前缀）。
 * @param {string} path 仓库里的相对路径。
 * @returns {boolean}
 */
function ownedPath(owned, path) {
    if (!Array.isArray(owned) || owned.length === 0)
        return false;
    return owned.some((prefix) => (prefix.endsWith('/') ? path.startsWith(prefix) : path === prefix));
}
/**
 * 仓库里有、本机这次没有产出的路径：它们必须一起从仓库里消失。
 *
 * 差集必须拿**索引里的真实文件列表**来算，不能拿 manifest 算，也不能拿本机基线算：
 * - manifest 只列"当前版本认为该有的文件"，旧版本写过、后来不再列的孤儿文件
 *   （典型就是一整棵旧机器的 skills/）在 manifest 里完全看不见；
 * - 新机器的本地基线只记录本机自己有什么，同样看不见远端。
 *
 * 但"仓库里有、本机没有"并不等于"该删"：那台机器可能根本没启用这个模块，
 * 或者这个模块在它上面由别的机器负责。所以只清理 `owned` 里的前缀——本次备份
 * 真正采集过的模块。`owned` 为空表示调用方没说明自己管哪些模块，这时一个字节都不删。
 *
 * 排除两类：`manifest.json` 自己（每次重写），以及别的机器的 `plugins/<machineId>.json`
 * ——那是那台机器的插件启用状态，删掉会让它下次恢复时凭空少掉自己的记录。
 *
 * @param {string[]|null|undefined} trackedPaths 索引里的真实路径。
 * @param {Record<string, string>} files 本次产出的文件。
 * @param {string} machineId 本机 id。
 * @param {string[]} owned 本次真正采集过的模块前缀（以 / 结尾的是目录前缀）。
 * @returns {string[]} 需要从仓库移除的路径。
 */
function staleRepoPaths(trackedPaths, files, machineId, owned) {
    if (!Array.isArray(trackedPaths) || trackedPaths.length === 0)
        return [];
    if (!Array.isArray(owned) || owned.length === 0)
        return [];
    const keep = new Set([MANIFEST_PATH, ...Object.keys(files)]);
    const ownPluginFile = `plugins/${machineId}.json`;
    const stale = [];
    for (const path of trackedPaths) {
        if (typeof path !== 'string' || path === '')
            continue;
        if (keep.has(path))
            continue;
        if (!ownedPath(owned, path))
            continue;
        // 别的机器的插件启用记录属于那台机器，不是"旧数据"。
        if (path.startsWith('plugins/') && path !== ownPluginFile)
            continue;
        stale.push(path);
    }
    return stale;
}
/**
 * 孤儿路径的发现、读取与校验：manifest 没列、但 git 树里确实存在的文件。
 *
 * 背景（用户实际踩到的坑）：某台机器备份时本机没有 skills 目录，readTree() 返回
 * undefined，collectFiles() 于是不认领 skills/ 前缀，manifest 里 skills 段为 0。
 * 可远端 git 树里还留着上一版写下的 119 个技能文件。恢复只按 manifest 列路径写，
 * 于是这些技能永远回不到本机；下次备份又因为本机没目录而继续不认领——成了既不被
 * 恢复、也不被更新的僵尸数据。
 *
 * 修法分三步，全部限定在**文件形态**类别（skills / agent-presets / plugin-data /
 * agent-instructions），因为只有这些类别"仓库里的文件"与"DSH 里生效的内容"是同一份：
 * 1. 取远端提交的真实文件列表（git ls-tree），减去 manifest 已列路径，得到孤儿候选；
 * 2. 只保留当前开启的类别前缀，过 safePath / isTextPath / 大小上限，逐个读原文并验哈希
 *    与文本安全（私钥、!!js 一律拒收）；
 * 3. 把这些文件并进恢复条目，走与 manifest 条目完全相同的三方比对、冲突处理、回滚与
 *    数据写回端口。这样预览看到的就是恢复真正会写的，不会出现"预览没列却写了"。
 *
 * 明确不认领 settings/、plugins/、mcp/：那些是插件配置与机器启用状态，仓库文件不等于
 * 本机生效值，跨机器镜像会写出错误的东西；而且它们的历史孤儿本就有 owned 语义在
 * backup 侧处理。
 */
/** 某个路径落在哪个文件形态类别里（只认文件形态的四类；否则 undefined）。 */
function orphanCategoryFor(path) {
    if (path.startsWith('skills/'))
        return 'skills';
    if (path.startsWith('agent-presets/'))
        return 'agentPresets';
    if (path.startsWith(PLUGIN_DATA_PREFIX))
        return 'pluginData';
    if (path === AGENT_INSTRUCTIONS_PATH)
        return 'agentInstructions';
    return undefined;
}
/**
 * 从 git 树路径里挑出应该补进恢复的孤儿文件（纯函数，不做 I/O）。
 *
 * @param {string[]} treePaths git ls-tree 列出的路径。
 * @param {Record<string,unknown>} remoteHashes manifest 已列 path -> sha256。
 * @param {Record<string,boolean>} flags 当前数据类开关。
 * @returns {string[]} 需要读取的孤儿路径（已过 safePath 与类别开关）。
 */
function selectOrphanPaths(treePaths, remoteHashes, flags) {
    if (!Array.isArray(treePaths))
        return [];
    const candidates = [];
    for (const path of treePaths) {
        if (typeof path !== 'string' || path === '' || Object.hasOwn(remoteHashes, path))
            continue;
        const category = orphanCategoryFor(path);
        if (category === undefined || isDataEnabled(flags, category) === false)
            continue;
        try {
            safePath(path, 'restore');
        }
        catch {
            continue; // 仓库里的怪路径：不猜、不读、不写。
        }
        candidates.push(path);
    }
    return candidates;
}
/**
 * 计算从 git 树补进来的孤儿文件哈希，用 sha256 现算（manifest 里没有它的条目）。
 *
 * @param {string[]} paths 孤儿路径。
 * @param {(path: string) => Promise<string>} readFile 读远端原文。
 * @param {number} maxTotalBytes 本轮剩余的总量额度（含已列条目的字节）。
 * @returns {Promise<{ hashes: Record<string,string>, entries: Record<string,unknown>, skipped: string[] }>}
 */
async function readOrphanEntries(paths, readFile, maxTotalBytes) {
    const hashes = {};
    const entries = {};
    const skipped = [];
    let total = 0;
    for (const path of paths) {
        let text;
        try {
            text = await readFile(path);
        }
        catch {
            skipped.push(path); // 读不到就跳过，绝不让一条孤儿拖垮整次恢复。
            continue;
        }
        const bytes = Buffer.byteLength(text, 'utf8');
        if (bytes > MAX_FILE_BYTES || total + bytes > maxTotalBytes) {
            skipped.push(path); // 孤儿是补充，超额度就跳过而不是让恢复失败。
            continue;
        }
        try {
            validateText(text, path); // 私钥块、!!js、路径安全都在这里拦。
        }
        catch {
            skipped.push(path);
            continue;
        }
        total += bytes;
        hashes[path] = sha256(text);
        entries[path] = text;
    }
    return { hashes, entries, skipped };
}
/**
 * 把一条 git 提交翻译成面板能直接渲染的形状。
 *
 * 提交信息是本插件唯一可靠的"这次提交是什么"的来源，所以这里按 `commitMessageFor`
 * 的格式反解出 kind 与 revision。解析不出来的一律标成未标注，而不是猜：
 * 早期版本所有提交都写着同一句 "update sync data"，把它们硬说成备份，
 * 会让"回退到这一版"看起来比实际更可信。
 *
 * @param {{ sha: string, at: string, subject: string }} commit transport 给出的原始提交。
 * @returns {{ sha: string, at: string, kind: string | null, revision: number | null, subject: string }}
 */
function describeCommit(commit) {
    const subject = typeof commit.subject === 'string' ? commit.subject : '';
    let kind = null;
    let revision = null;
    if (subject.startsWith(COMMIT_PREFIX)) {
        const parsed = /^(backup|restore) r(\d+)$/.exec(subject.slice(COMMIT_PREFIX.length));
        if (parsed !== null) {
            kind = parsed[1];
            revision = Number(parsed[2]);
        }
    }
    return {
        sha: commit.sha,
        at: typeof commit.at === 'string' ? commit.at : '',
        kind,
        revision: Number.isInteger(revision) && revision >= 0 ? revision : null,
        subject,
    };
}
const codeOf = (error) => error?.code;
/**
 * 构造同步编排器。
 *
 * @param {{
 *   transport: object,
 *   state: object,
 *   writer: object,
 *   flags: () => Record<string, boolean>,
 *   getPolicy?: () => 'local'|'prompt',
 *   getDecision?: () => Record<string, 'cloud'|'local'>,
 *   now?: () => string,
 *   onProgress?: (phase: string, detail?: object) => void,
 *   mcp?: { read: () => Promise<object>, write: (records: any[]) => Promise<object> },
 *   dataPorts?: object, 五类新数据的采集/写回端口（见 src/host/dsh/data-categories.js）。
 * }} ports 全部外部能力都由调用方注入，便于用替身测试。
 * @returns {object} 含 status/join/backup/restore/preview/resolve/rollbackPending/
 *   applyPendingSettings/listPending/ensureLocalBaseline 的编排器。
 *   注意没有 reloadPlugins：HMR 重载换不掉持有旧代码的插件，已随按钮一起删除。
 */
export function createOrchestrator({ transport, state, writer, flags, getPolicy = () => 'local', getDecision = () => ({}), now = () => new Date().toISOString(), onProgress = () => { }, mcp = undefined, dataPorts = undefined, settleHost = async () => { }, getMaxSnapshots = () => DEFAULT_MAX_SNAPSHOTS, getHistoryLimit = () => DEFAULT_REMOTE_HISTORY_LIMIT, getMaxTotalBytes = () => DEFAULT_MAX_TOTAL_MEGABYTES * 1024 * 1024, }) {
    if (transport === undefined || state === undefined || writer === undefined) {
        fail('orchestrator', 'MISSING_PORTS', 'transport, state and writer are required');
    }
    // 恢复稳住基线时读取本地 HEAD。git rev-parse 失败会返回 null；直接把它写进
    // remoteHeadSha 会抹掉上一次已知的远端 HEAD，让下次备份从过期基线重新判断。
    // 读不到时保留基线里已有的值（下一次备份会再校验），不制造假的"无远端"。
    async function restoredRemoteHeadSha() {
        const head = await transport.localHead();
        return head === null || head === undefined ? (state.get().remoteHeadSha ?? null) : head;
    }
    const currentFlags = () => (typeof flags === 'function' ? flags() : flags ?? {});
    // 写侧额度：设置页给的 MB 数换算成字节，硬顶仍以 MAX_TOTAL_BYTES 为准。
    const maxTotalBytes = () => {
        const value = Number(getMaxTotalBytes());
        return Number.isFinite(value) && value > 0 ? Math.min(value, MAX_TOTAL_BYTES) : DEFAULT_MAX_TOTAL_MEGABYTES * 1024 * 1024;
    };
    // 进度只是提示性的。上报函数抛错绝不能中止一次本来能成功的恢复，所以每次上报
    // 都吞掉异常：面板少一次心跳是外观问题，恢复做一半不是。
    function report(phase, detail = {}) {
        try {
            onProgress({ phase, ...detail });
        }
        catch {
            /* a broken progress sink must not fail the action */
        }
    }
    /**
     * 记一条活动历史（推送、恢复或快照）。
     *
     * 历史是面板的展示数据，写失败绝不能让一次已经成功的操作看起来失败，所以这里
     * 吞掉一切异常。
     *
     * @param {'backup'|'restore'|'snapshot'|'rollback'} kind 操作类型。
     * @param {number} revision 该次操作对应的版本号。
     * @param {boolean} [ok] 这次操作是否成功；失败时由调用方在 catch 里补记。
     * @param {string} [error] 失败原因。
     */
    async function recordHistory(kind, revision, ok = true, error) {
        if (typeof state.appendHistory !== 'function')
            return;
        try {
            await state.appendHistory(kind, revision, now(), getHistoryLimit(), ok, error);
        }
        catch {
            /* 历史只是记录，操作本身已完成 */
        }
    }
    // 失败即拒绝的预检。真实 transport 一定实现它，测试替身可能省略。缺助手意味着
    // git 无法向私有仓库认证。优先用不依赖 -C 的助手名探测，免得工作区目录不存在
    // 被误判成没有助手。
    async function guardCredentialHelper() {
        if (transport.credentialHelperNames !== undefined) {
            if ((await transport.credentialHelperNames()).length > 0)
                return;
            fail('git', 'CREDENTIAL_HELPER_MISSING', CREDENTIAL_HELPER_HINT);
        }
        if (transport.hasCredentialHelper === undefined)
            return;
        if (await transport.hasCredentialHelper())
            return;
        fail('git', 'CREDENTIAL_HELPER_MISSING', CREDENTIAL_HELPER_HINT);
    }
    /**
     * 冲突两侧的内容差异，只用于展示。
     *
     * 判定谁是冲突仍然是 `differ.js` 的哈希三方比对说了算——这里不参与决策，也不
     * 改变任何 action。它只回答用户看着一个路径和一对按钮时最想问的那句："两边
     * 到底差在哪"。因此**每条冲突都附完整差异**：不按条数截断，也不按行数截断，
     * 否则用户看不到被藏起来的那部分，就没法真正决定保留哪一边。
     *
     * 唯一的兜底是总量：一份异常大的文件不该把 syncResult 载荷撑爆、拖死面板。
     * 累计正文超过 MAX_CONFLICT_PAYLOAD_BYTES 时，后续项标记 `oversized`、只回传
     * 路径（仍可逐条选边），并在面板上明确说"内容过大未展示"——不静默隐藏。
     *
     * 读不到本机文件、或两侧都是二进制时，交给 diffText 留下对应标记。
     *
     * @param {Array<{ path: string }>} conflicts 未决冲突项。
     * @param {Record<string, string>} entries 远端各路径的全文。
     * @returns {Promise<Array<object>>} 逐路径的差异描述。
     */
    async function conflictDetails(conflicts, entries) {
        const details = [];
        let payloadBytes = 0;
        let oversized = false;
        for (const item of conflicts) {
            let localText;
            try {
                localText = await state.readFile(item.path);
            }
            catch (error) {
                if (codeOf(error) !== 'NOT_FOUND')
                    throw error;
            }
            // `readRemoteEntries` 对 JSON 路径返回的是**解析后的对象**，只有文本通道
            // （技能、预设、AGENTS.md）才原样返回字符串。差异比对要的是两边原文，
            // 所以对象先按仓库里的写法序列化回去，否则远端一侧会被当成"没有内容"。
            const remoteRaw = entries[item.path];
            const remoteText = typeof remoteRaw === 'string'
                ? remoteRaw
                : (remoteRaw === undefined ? undefined : normalizeJson(remoteRaw));
            if (oversized) {
                details.push({
                    path: item.path,
                    missing: null,
                    binary: false,
                    added: 0,
                    removed: 0,
                    truncated: false,
                    hunks: [],
                    oversized: true,
                });
                continue;
            }
            // maxLines: Infinity = 完整差异。text-diff 内部仍保留 LCS 格子上限，
            // 超出时退化为"整段替换"，但那仍输出每一行、不丢内容。
            const diff = diffText(localText, remoteText, { maxLines: Infinity });
            const bytes = typeof Buffer !== 'undefined'
                ? Buffer.byteLength(JSON.stringify(diff.hunks), 'utf8')
                : JSON.stringify(diff.hunks).length;
            if (payloadBytes + bytes > MAX_CONFLICT_PAYLOAD_BYTES) {
                oversized = true;
                details.push({
                    path: item.path,
                    missing: diff.missing,
                    binary: diff.binary,
                    added: diff.added,
                    removed: diff.removed,
                    truncated: false,
                    hunks: [],
                    oversized: true,
                });
                continue;
            }
            payloadBytes += bytes;
            details.push({ path: item.path, ...diff });
        }
        return details;
    }
    async function localFileHashes(paths) {
        const result = {};
        for (const path of paths) {
            try {
                result[path] = sha256(await state.readFile(path));
            }
            catch (error) {
                if (codeOf(error) !== 'NOT_FOUND')
                    throw error;
            }
        }
        return result;
    }
    /**
     * 恢复成功后应该记进基线的哈希表。
     *
     * 不能直接用 localFileHashes()：它只回读工作区文件，而远端清单里有一批路径
     * 按设计**从不落工作区**——mcp/connections.json 走连接器端口应用、inventory.json
     * 被 writablePaths 排除、非本机 machineId 的 plugins/ 文件也不写。若基线缺了
     * 这些键，下一次定时恢复做 remoteContentMatches() 比对时路径数就对不上，永远判
     * "内容不同"，于是每 2 分钟重复恢复同一个版本、记一条历史。
     *
     * 对策：以远端清单的内容路径为准，逐个定哈希——实际写进工作区的用回读字节
     * （和 localFileHashes 一致，覆盖写入时的规范化差异）；没写进工作区的用远端
     * 哈希（本机已通过端口/安装按远端内容应用）。这样基线代表"本机已同步到这一版"，
     * 内容比对才能正确命中短路。
     *
     * @param {Record<string,string>} remoteHashes 远端清单 path -> sha256（含 manifest，会跳过）。
     * @returns {Promise<Record<string,string>>}
     */
    async function restoredBaselineHashes(remoteHashes) {
        const result = {};
        for (const [path, remoteHash] of Object.entries(remoteHashes)) {
            if (path === MANIFEST_PATH)
                continue;
            try {
                result[path] = sha256(await state.readFile(path));
            }
            catch (error) {
                if (codeOf(error) !== 'NOT_FOUND')
                    throw error;
                // 没写进工作区的特殊路径：本机已按远端内容应用，记远端哈希。
                result[path] = remoteHash;
            }
        }
        return result;
    }
    /**
     * 包集合，以及要一并记录的时间戳。
     *
     * `generatedAt` 刻意不是每次调用都取 `now()`。inventory 是一份内容文件，
     * 要与基线哈希比对来决定是否真的需要备份；一个永远推进的时间戳会让每次备份
     * 都看起来有变化，从而推出一个空提交（还报告成功）。所以时间戳只在包集合
     * 与工作区里记录的那份确实不同时才推进。
     */
    async function collectInventory() {
        if (typeof writer.listInventory !== 'function') {
            fail('inventory', 'UNAVAILABLE', 'this Host cannot list installed packages');
        }
        const observed = buildInventory(await writer.listInventory(), now());
        const previous = await readWorkspaceInventory();
        if (previous !== undefined && sameInventoryEntries(previous.entries, observed.entries)) {
            // 保留原先记录的观测时间：字节一致，backup() 才会判定内容没变，而不是推一个空提交。
            return { ...observed, generatedAt: previous.generatedAt };
        }
        return observed;
    }
    /** The inventory recorded in the workspace, or undefined if absent/unreadable. */
    async function readWorkspaceInventory() {
        try {
            return parseInventory(JSON.parse(await state.readFile(INVENTORY_PATH)));
        }
        catch {
            return undefined;
        }
    }
    /**
     * 采集本机当前应当出现在仓库里的全部内容。
     *
     * 返回值里的 `owned` 是这次**确实由本机说了算**的仓库前缀：某个模块开着、
     * 而且真的采到了（目录存在即算采到，哪怕里面是空的），它的前缀才进 `owned`。
     * 备份要靠它来判定"仓库里有、本机这次没有"的文件是该删掉的旧数据，还是
     * 属于一个本机根本没开启的模块——后者绝不能删。
     *
     * @returns {Promise<{ files: Record<string, string>, owned: string[] }>}
     */
    async function collectFiles() {
        const files = {};
        const owned = [];
        // 被安全策略挡在仓库之外的键，随 backup 结果一并回给面板展示"同步缺口"。
        // 数据本身仍写进 settings/excluded.json 供审计，这里只是把它带出去显示。
        const excluded = [];
        // 1. 设置：其他插件的显式配置。本插件自己那一行由 writer 排除：它的 repo、
        //    工作区路径和分支都是本机专属，把 A 机的工作区路径恢复到 B 机，会让正在执行
        //    恢复的那个工作区被悄悄搬走。
        if (isDataEnabled(currentFlags(), 'settings')) {
            owned.push(FOREIGN_SETTINGS_PREFIX, EXCLUDED_SETTINGS_PATH);
            const collected = writer.readPluginConfigs();
            const taken = new Set();
            for (const [id, config] of Object.entries(collected.configs)) {
                const path = settingsFileName(id, taken);
                taken.add(path);
                files[path] = normalizeJson({ id, config });
            }
            if (collected.excluded.length > 0) {
                // 被挡在仓库之外的键要上报，绝不静默丢弃：token 被跳过的插件不能看起来像已完整备份。
                files[EXCLUDED_SETTINGS_PATH] = normalizeJson(collected.excluded);
                excluded.push(...collected.excluded);
            }
        }
        // 2. 插件：清单 + 本机启用状态。
        if (isDataEnabled(currentFlags(), 'plugins')) {
            owned.push(INVENTORY_PATH, 'plugins/');
            if (typeof writer.listInventory === 'function') {
                const inventory = await collectInventory();
                validateData(inventoryToJson(inventory), 'inventory');
                files[INVENTORY_PATH] = normalizeJson(inventoryToJson(inventory));
            }
            const enabled = await writer.listEnabledState();
            validateData(enabled, 'enabled-state');
            const machineId = await state.ensureMachineId();
            files[`plugins/${machineId}.json`] = normalizeJson(enabled);
        }
        // 3. MCP 连接定义。凭据在离开本机前就被剥掉。
        if (isDataEnabled(currentFlags(), 'mcp') && mcp !== undefined) {
            const stored = await mcp.read();
            // `present === false` 表示这台 Host 根本没有连接表可读（不是"一条都没有"），
            // 那种情况下本机对仓库里的旧连接定义没有发言权。
            if (stored.present) {
                owned.push(MCP_CONNECTIONS_PATH);
                const set = sanitizeConnectionSet(stored.records);
                validateData(connectionsToJson(set), MCP_CONNECTIONS_PATH);
                files[MCP_CONNECTIONS_PATH] = normalizeJson(connectionsToJson(set));
            }
        }
        // 4-8. 新增的数据类别。每个 collector 返回 { 仓库路径: 文件内容 }，由 writer 端口提供；
        //      Host 没接上时静默跳过，绝不伪造空文件——manifest 的 sections 表会记 `on: false`。
        const optionalCollectors = [
            ['prompts', 'readPrompts'],
            ['skills', 'readSkills'],
            ['agentPresets', 'readAgentPresets'],
            ['agentInstructions', 'readAgentInstructions'],
            ['ui', 'readUiNamespaces'],
            ['pluginData', 'readPluginData'],
        ];
        for (const [category, method] of optionalCollectors) {
            if (!isDataEnabled(currentFlags(), category) || typeof writer[method] !== 'function')
                continue;
            const collected = await writer[method]();
            // `undefined` 表示这一层这次不归本机管（Host 没接上、文件读不出来）；
            // `{}` 才是"本机确实没有内容"，两者绝不能混为一谈：前者要保住仓库里的
            // 旧数据，后者要把它清掉。
            if (collected === undefined || collected === null)
                continue;
            owned.push(DATA_PATHS[category]);
            for (const [entryPath, text] of Object.entries(collected)) {
                // 技能与 Agent 预设是文件原文，按文本上限校验；其余是 JSON。
                validateEntry(text, entryPath);
                files[entryPath] = typeof text === 'string' ? text : normalizeJson(text);
            }
        }
        return { files, owned, excluded };
    }
    /**
     * 在本机记录一份基线，不推送、不联网、不要求配置仓库。
     *
     * 为什么需要它：面板过去把"首次基线"做成一个二选一（以本机为准 / 以仓库为准），
     * 而全新安装时仓库通常是空的，用户很容易点错，把远端已有备份覆盖掉。改成安装后
     * 直接按本机现状写一份本地基线后，默认路径不再需要用户做任何选择：备份按钮立刻
     * 可用，`hasBaseline` 也不再是 false。
     *
     * 刻意绕开 `ensureRepo()`：那条路要求 repo 已填、会 `transport.init()` 并校验凭据，
     * 而这里正发生在用户还没配置任何东西的时候。所以只做纯本地动作——写工作区文件、
     * 写 manifest、写状态，`remoteHeadSha` 保持 null（首次推送时 CAS 不会误判成 HEAD_CHANGED）。
     *
     * 幂等且绝不抛：已经建立过基线就原样返回；某个层全关导致没有任何条目可写时也静默跳过
     * （基线建不起来不是启动错误）。
     *
     * @returns {Promise<{status: string, revision?: number, reason?: string}>}
     */
    async function ensureLocalBaseline() {
        const baseline = state.get();
        if (baseline.revision > 0)
            return { status: 'exists', revision: baseline.revision };
        let files;
        try {
            ({ files } = await collectFiles());
        }
        catch (error) {
            // 采集失败原因会进启动状态与面板，原始错误可能带连接器/安装器的凭据，先脱敏。
            return { status: 'skipped', reason: redactError(error instanceof Error ? error.message : String(error)) };
        }
        // manifest 要求 entries 非空。所有层都关掉的机器没有可记录的内容，
        // 这不是错误，只是还没有基线可建。
        if (Object.keys(files).length === 0)
            return { status: 'skipped', reason: 'nothing to record' };
        await state.ensureWorkspace();
        await Promise.all(Object.entries(files).map(([path, text]) => state.writeFile(path, text)));
        const manifestText = normalizeJson(buildManifest(1, manifestEntries(files), now(), currentFlags(), { maxTotalBytes: maxTotalBytes() }));
        await state.writeFile(MANIFEST_PATH, manifestText);
        await state.set({
            revision: 1,
            // 没有推送过，所以没有远端提交。null 也让首次 backup 的 CAS 检查放行。
            remoteHeadSha: null,
            fileHashes: fileHashes({ ...files, [MANIFEST_PATH]: manifestText }),
            // 基线是"本机此刻的现状"，不是一次与远端的同步，所以 lastSyncAt 保持 null：
            // 面板会显示"尚未同步"而不是一个从没发生过的同步时间。
            lastSyncAt: null,
        });
        // 基线落盘后顺手留一份本地快照：此时"安装完成、还没做任何事"的机器状态，
        // 正是用户日后最想退回去的那个点。失败无所谓——基线本身已经建好了。
        if (typeof state.writeSnapshot === 'function') {
            try {
                const stamp = await snapshotStamp();
                const revision = 1;
                const snapManifest = normalizeJson(buildManifest(revision, manifestEntries(files), now(), currentFlags(), { maxTotalBytes: maxTotalBytes() }));
                await state.writeSnapshot(stamp, { ...files, [MANIFEST_PATH]: snapManifest });
                if (typeof state.pruneSnapshots === 'function')
                    await state.pruneSnapshots(getMaxSnapshots());
            }
            catch {
                // 快照只是附加历史，建不起来不该让基线也失败。
            }
        }
        return { status: 'created', revision: 1 };
    }
    /**
     * 生成一个不重复的快照 id。
     *
     * 用时间戳而不是随机串，因为面板要按时间倒序列出历史；同一毫秒内连点两次
     * 就追加序号，保证目录名唯一。
     *
     * @returns {Promise<string>} 只含 `[A-Za-z0-9_.-]` 的快照 id。
     */
    async function snapshotStamp() {
        // 冒号与点号在 Windows 路径里非法（`safePath` 也不放行冒号），换成连字符。
        const base = now().replace(/[:.]/g, '-');
        const existing = typeof state.listSnapshots === 'function' ? await state.listSnapshots() : [];
        let stamp = base;
        let index = 1;
        while (existing.includes(stamp))
            stamp = `${base}-${index++}`;
        return stamp;
    }
    /**
     * 把当前状态存成一份本地快照。
     *
     * 这是"本地备份"路线：不联网、不需要仓库地址、不需要凭据助手，也不改基线。
     * 与 `backup()` 的区别正是参考插件两条路线的区别——远端同步回答"怎么在机器
     * 之间搬"，本地快照回答"我上一步改坏了，怎么退回去"。
     *
     * @returns {Promise<object>} 快照 id、文件数与清理结果。
     */
    async function snapshot() {
        guardFeature(currentFlags(), 'backup');
        guardSyncLayers(currentFlags());
        if (typeof state.writeSnapshot !== 'function')
            fail('snapshot', 'UNAVAILABLE', 'this Host cannot write local snapshots');
        const { files } = await collectFiles();
        if (Object.keys(files).length === 0)
            return { status: 'skipped', reason: 'nothing to record' };
        await state.ensureWorkspace();
        const stamp = await snapshotStamp();
        const revision = Math.max(1, state.get().revision);
        const manifestText = normalizeJson(buildManifest(revision, manifestEntries(files), now(), currentFlags(), { maxTotalBytes: maxTotalBytes() }));
        const written = await state.writeSnapshot(stamp, { ...files, [MANIFEST_PATH]: manifestText });
        // 清理是尽力而为：留一份旧历史远好过让一次备份因为删目录失败而报错。
        const pruned = typeof state.pruneSnapshots === 'function' ? await state.pruneSnapshots(getMaxSnapshots()) : [];
        // 快照也是用户想回溯的一件事，同样进活动时间线。它不联网，所以记的是本机
        // 当前的 revision——那一版正是这份快照对应的工作副本。
        await recordHistory('snapshot', revision);
        return {
            status: 'snapshotted',
            id: written.id,
            // 只数配置本身；manifest 是快照的目录，不是内容。
            files: Object.keys(files).length,
            ...(pruned.length === 0 ? {} : { pruned: pruned.length }),
        };
    }
    /**
     * 列出本地快照，最新的在前。
     *
     * 坏掉的快照也要列出来（只缺元数据），让用户看得见、能绕开，而不是从列表里
     * 神秘消失。
     *
     * @returns {Promise<{ status: string, snapshots: Array<object> }>}
     */
    async function listSnapshots() {
        if (typeof state.listSnapshots !== 'function')
            return { status: 'snapshots', snapshots: [] };
        const ids = await state.listSnapshots();
        const snapshots = [];
        for (const id of ids) {
            let files = 0;
            let revision = null;
            let generatedAt = null;
            try {
                // 快照在本地子目录里，不在远端工作区，所以不能走 state.readFile。
                const text = await state.readSnapshotFile(id, MANIFEST_PATH);
                const manifest = validateManifest(JSON.parse(text));
                files = manifest.entries.length;
                revision = manifest.revision;
                generatedAt = manifest.generatedAt;
            }
            catch {
                // 元数据读不出（半写、被手删）：仍然列出 id，面板会把它标成不可用。
            }
            snapshots.push({ id, files, revision, generatedAt });
        }
        return { status: 'snapshots', snapshots };
    }
    /**
     * 把本机回滚到某一份本地快照。
     *
     * 与 `restore()` 的关键区别：它不读远端、不动 `revision`、不动 `remoteHeadSha`。
     *
     * 但它**必须**推进 `fileHashes`。基线代表"本机认定的起点"，回滚把工作区镜像改成了
     * 快照那一版，基线若留在回滚之前，下一次预览就会看到"工作区 ≠ 仓库、仓库 === 基线"，
     * 于是把这次回滚判成本机有意改过（`keep-local`），恢复时一个字节都不写——面板上就是
     * 那句"仓库里的备份与本机一致，没有需要写入的设置"。
     *
     * 代价是回滚本身不会被下次备份当成变化推上去。这是刻意的取舍：用户先要能验证回滚、
     * 接着恢复；要把回滚也推到远端，应该显式记一条 history，而不是靠让基线失步。
     *
     * @param {string} id 快照 id。
     * @returns {Promise<object>} 应用结果。
     */
    async function restoreSnapshot(id) {
        guardFeature(currentFlags(), 'restore');
        guardSyncLayers(currentFlags());
        if (typeof state.readSnapshot !== 'function')
            fail('snapshot', 'UNAVAILABLE', 'this Host cannot read local snapshots');
        // 全程都要有相位上报。回滚的每一段在慢机器上都可能要几十秒，而面板靠点击后
        // 有没有新相位来判断"还在动"还是"卡死了"；沉默的段落会被读成后者。
        report('snapshot-reading', { current: id });
        const files = await state.readSnapshot(id);
        const entries = {};
        for (const [path, text] of Object.entries(files)) {
            // manifest 只是快照的元数据，不是要写回工作区的内容。
            if (path === MANIFEST_PATH)
                continue;
            // 技能、Agent 预设、全局指令在快照里存的是文件原文，解析成 JSON 会抛
            // 语法错——这也是"备份能成、回滚必炸"的原因之一。
            entries[path] = isTextPath(path) ? text : JSON.parse(text);
        }
        const paths = Object.keys(entries);
        if (paths.length === 0)
            fail('snapshot', 'EMPTY_SNAPSHOT', `snapshot ${id} has no files`);
        // 回滚也是用户想回溯的一件事，同样进活动时间线。记本机当前的 revision
        // ——与 snapshot() 记的是同一版（这份快照对应的工作副本）。
        const revision = Math.max(1, state.get().revision);
        // 与远端恢复一样，先整体预检，绝不写到一半才发现负载是坏的。
        for (const path of paths)
            validateEntry(entries[path], path);
        const machineId = await state.ensureMachineId();
        const applicable = paths
            .filter((path) => !path.startsWith('plugins/') || path === `plugins/${machineId}.json`)
            .map((path) => ({ path, action: 'take-remote' }));
        const toApply = writablePaths(applicable, machineId);
        const syncId = `${id}-${now()}`;
        const snapshotState = { plugins: {}, installed: [], connections: [] };
        // 同远端恢复：开关是回退时的第一个相位，必须记下恢复前的样子。
        const enabledBefore = await captureEnabledState(writer);
        if (enabledBefore !== undefined)
            snapshotState.enabled = enabledBefore;
        // 本机现有的插件配置。要读全量而不是"只读快照里有的那些"：快照里**一份
        // 都没有**的情况同样存在（那台机器当时还没配过插件），而那种时候回滚
        // 恰恰要把本机全部配置都清掉。只在 settings 层开着时读。
        const settingsEnabled = isDataEnabled(currentFlags(), 'settings');
        const before = settingsEnabled ? writer.readPluginConfigs().configs : {};
        for (const item of toApply) {
            const parsed = pluginConfigFrom(item.path, entries[item.path]);
            if (parsed !== undefined)
                snapshotState.plugins[parsed.id] = before[parsed.id] ?? {};
        }
        const configs = toApply
            .map((item) => pluginConfigFrom(item.path, entries[item.path]))
            .filter((parsed) => parsed !== undefined)
            .map((parsed) => ({ id: parsed.id, config: parsed.config }));
        // 快照里没有、本机却配过的插件：回滚要把它们清空。
        //
        // 「回滚」和「恢复」在这里必须分道。恢复是从别的机器搬过来，它不认识本机的
        // 独有插件，抹掉等于毁掉用户没备份过的东西；回滚是用户指着本机自己的某一刻
        // 说"回到那时候"，那一刻没有的配置本来就该消失。只做合并、不清理的话，回滚
        // 只是把旧值写回去，后加的一直留着，回滚完再恢复还会被当成本机有意改动——
        // 界面上的症状就是"回滚后再次恢复，只剩两份设置"。
        //
        // 两层保护：settings 层关着就不动配置；本插件自己的配置永远不在清理范围里。
        const snapshotIdSet = new Set(configs.map((item) => item.id));
        const toClear = isDataEnabled(currentFlags(), 'settings')
            ? Object.keys(before).filter((id) => !snapshotIdSet.has(id) && id !== PLUGIN_ID && isRecord(before[id]))
            : [];
        // 清理是不可逆的，所以清理前的值必须进 rollback 快照：万一后面某一步失败，
        // 补偿回滚能把这些配置原样写回去，而不是留下一个被掏空的机器。
        for (const id of toClear) {
            snapshotState.plugins[id] = before[id];
        }
        if (entries[MCP_CONNECTIONS_PATH] !== undefined && mcp !== undefined) {
            try {
                const stored = await mcp.read();
                snapshotState.connections = stored.records.map(([key, record]) => ({ key, record }));
                snapshotState.connectionsStored = stored.present;
            }
            catch {
                snapshotState.connections = [];
                snapshotState.connectionsStored = false;
            }
        }
        await state.writeRollback(syncId, { kind: 'restore-snapshot', data: snapshotState });
        await state.writeJournal(syncId, toApply.map((item) => item.path));
        // 启用状态、配置、文件、连接、数据类全部交给统一的回退执行器——它同时是
        // 恢复失败时的补偿回滚。"回退"只有一种语义，就不该有两份实现各自演化：
        // 快照回滚这边补了相位上报、超时与差异对账，补偿回滚那边却一直没有。
        const enabledPath = `plugins/${machineId}.json`;
        // 快照里的插件文件（启用状态清单）与普通配置文件要分开：前者决定"开关"，后者
        // 决定"设置值"，执行器里两段的顺序不同（先开关、等负载重载、再写值）。
        const enableTasks = toApply
            .filter((item) => item.path === enabledPath && currentFlags()['plugins'] === true)
            .map((item) => ({ path: item.path, data: entries[item.path] }));
        // 回滚要不要卸包？用户点的是"回到这份快照"，而快照是全新安装状态，那么
        // 快照之后才装的包就不属于那个状态。以前这里写死 `remove: []`，于是
        // dsh-config-manager 这类快照后新装的插件会一直留着——面板说"已回滚"，机器
        // 上却多着东西。
        //
        // 只卸**本机有、快照没有、且能以包名重装**的那些：DSH 自带、或来源是工作区
        // 链接的包不动（`isReplayableSpec` 判据与备份侧一致）。本插件自己也不动——
        // 卸掉自己等于让面板在执行途中消失。
        const snapshotInventory = entries[INVENTORY_PATH] === undefined
            ? undefined
            : parseInventory(entries[INVENTORY_PATH]);
        let removable = [];
        if (snapshotInventory !== undefined && typeof writer.listInventory === 'function') {
            const inSnapshot = new Set(snapshotInventory.entries.map((item) => item.name));
            try {
                const local = buildInventory(await writer.listInventory(), now());
                removable = local.entries
                    .filter((item) => !inSnapshot.has(item.name) && isReplayableSpec(item.source))
                    .map((item) => item.name)
                    .filter((name) => name !== PLUGIN_ID && name !== 'dsh-settings-sync');
            }
            catch {
                // 列不出本机包就不卸：回滚其余部分照做，宁可少卸也不误卸。
                removable = [];
            }
        }
        try {
            const outcome = await revertTo({
                enabled: enableTasks,
                configs,
                // 快照里没有、本机却配过的插件，配置要收回默认——这是"完全按快照"的另一半。
                clear: toClear,
                files: toApply.map((item) => ({ path: item.path, data: entries[item.path] })),
                // 快照里没有、本机却装着的包要被卸掉，否则"回到全新安装状态"做不到。
                // 只卸能按包名重装的（见上面 removable 的说明）。
                remove: removable,
                entries,
                applyCategories: true,
                // 目标插件不在本机（换机器回滚的常态）时排队等它装上，而不是丢掉配置。
                queueMissing: true,
                tolerate: false,
            }, {
                writer,
                mcp,
                state,
                report,
                settleHost,
                // 连接集与数据类的应用函数住在下面这个闭包里，执行器自己造不出来。
                applyConnections,
                applyDataCategories,
                now,
            });
            await state.updateJournal(syncId, { status: 'done' });
            await state.deleteRollback(syncId);
            // 回滚刚把工作区镜像改成了快照的样子，基线必须跟着走。
            //
            // 三方比对的判据是 base / 工作区 / 仓库。回滚只动中间那份，却把基线留在
            // 回滚之前，于是下一次预览会看到「工作区 ≠ 仓库，而仓库 === 基线」，据此
            // 判成 local-changed（本机有意改过）→ keep-local（保留本机、不写回）。
            // 用户看到的正是"回滚之后恢复说没有设置需要写入"。
            //
            // 基线写成回滚落地的内容，语义才对：这份内容是本机当前认定的起点，仓库与它
            // 不同就是仓库更新了，恢复理应收下。
            const appliedPaths = new Set(toApply.map((item) => item.path));
            const hashes = await revertBaseline(state, toApply, entries);
            // 被清空的配置：镜像与基线都要落到"本机没有覆盖"这个状态上。
            //
            // 回滚只动了真正生效的那份（插件配置），镜像与基线还停在回滚之前，
            // 于是下一次恢复看到 base、local、remote 三份哈希一模一样，判成 equal
            // 直接跳过——用户看到的正是"回滚后再次恢复，只剩两份设置"。
            //
            // 镜像写成空覆盖（`{id, config: {}}`）而不是删掉文件，基线同步记下它的
            // 哈希。这样下一次比对是 local === base、remote 不同 → remote-changed，
            // 仓库那份会被重新写回去，恢复才是完整的。
            //
            // 不删文件有两个理由：删掉会让 git 工作树多一条从未暂存的删除记录，
            // 下一次提交在别的路径都没有内容时就会走进 `git commit` 并失败；
            // 空覆盖本身就诚实——这台机器上该插件确实没有任何用户覆盖。
            //
            // 判据用 id 再推路径，因为 settingsFileName 的扁平化可能撞名；撞名时
            // 这里算出的路径与采集时算出的不同，就跳过，交给下一次完整备份纠正。
            for (const id of outcome.clearedIds ?? []) {
                const path = settingsFileName(id);
                if (appliedPaths.has(path))
                    continue;
                const text = normalizeJson({ id, config: {} });
                await state.writeFile(path, text);
                hashes[path] = sha256(text);
            }
            // 还有一类残留是 `toClear` 看不见的：首次在全新机器上恢复时，清单里的插件
            // 刚装上还没加载，写配置抛 ENTRY_NOT_FOUND，于是设置被排队、从来没有真正
            // 落到插件上。但工作区镜像照样写了这两个文件，基线也记下了哈希。回滚到
            // 没有它们的快照时，readPluginConfigs() 看不到这些"只在排队里"的配置，
            // toClear 是空的，镜像与基线就一直停在仓库那份字节上；下一次预览读到
            // base === local === remote，判成 equal 直接跳过，恢复清单从 12 项缩成 10。
            //
            // 所以凡是基线里有、快照里没有、且不是空覆盖的 settings 文件，一律在
            // 镜像与基线里落回空覆盖。语义与上面一致：这台机器在那个快照时刻没有
            // 这份用户覆盖；仓库里有不同内容就是"仓库更新了"，恢复理应收下。
            // 用镜像里的实际路径（而不是 settingsFileName(id) 反推）避开撞名问题。
            const baselineBeforeRollback = state.get().fileHashes ?? {};
            for (const path of Object.keys(baselineBeforeRollback)) {
                if (!path.startsWith(FOREIGN_SETTINGS_PREFIX) || appliedPaths.has(path))
                    continue;
                let parsed;
                try {
                    parsed = JSON.parse(await state.readFile(path));
                }
                catch {
                    continue;
                }
                if (!isRecord(parsed) || typeof parsed.id !== 'string' || parsed.id === '' || parsed.id === PLUGIN_ID)
                    continue;
                // 上面 clearedIds 已经写成空覆盖，或本来就是空的：不必重复写。
                if (isRecord(parsed.config) && Object.keys(parsed.config).length === 0)
                    continue;
                const text = normalizeJson({ id: parsed.id, config: {} });
                await state.writeFile(path, text);
                hashes[path] = sha256(text);
            }
            // 定时恢复的提前退出认 lastRestoredHead（见 planRemoteRestore）。回滚把
            // 工作区退回了旧版本，必须清掉这个标记，下一次定时恢复才会重新把仓库
            // 那份写回来。用独立字段而不是 remoteHeadSha：后者在备份路径里兼作
            // "是否曾推送"的语义，清成 null 会让回滚后的旧内容被当成首次推送覆盖远端。
            await state.set({ fileHashes: hashes, lastRestoredHead: null });
            // 什么都没写成、也没有改过任何启用状态时，绝不能报"已回滚"。这正是用户
            // 报的第二个现象：面板说回滚成功，机器上没有任何变化。可能的原因有
            // 快照只包含本机不存在的插件配置（全进 settingsSkipped），或启用状态本来
            // 就与快照一致。两种情况都是"无事发生"，必须说清楚。
            //
            // 曾经这里还有一个 `onlyQueued` 豁免：配置全进排队时算"做了事"。那是错的——
            // 排队的配置**一个字节都没有落到插件上**，用户看到的仍是"回滚成功"而机器上
            // 什么都没变。排队本身有价值，但它必须作为"未生效"被看见，不能借它把
            // 无事发生说成成功。
            // 卸包也算"做了事"：配置与启用都一致、但快照之后新装的包被卸掉时，
            // 机器确实变了，不能报"无事发生"。
            const noChange =
                outcome.configsWritten === 0 &&
                outcome.enabledApplied === 0 &&
                outcome.removed.length === 0 &&
                // 清空也是改动。只清掉了残留、其余都一致时，机器确实变了；
                // 漏掉这一项会把"清干净了"报成"无事发生"。
                outcome.configsCleared === 0;
            if (noChange) {
                // "无事发生"也是一次回滚，一样进活动历史——用户点了、机器没变，
                // 这条记录正是解释"我明明回滚了，怎么没反应"的依据。
                await recordHistory('rollback', revision);
                return {
                    // 排队过的配置是"等插件装上就生效"，与"本机已经一致"是两件事：
                    // 前者要用户在装完后重启，后者什么都不用做。状态必须分开。
                    status: outcome.settingsSkipped.length > 0 ? 'snapshot-queued' : 'snapshot-unchanged',
                    id,
                    files: toApply.length,
                    configs: 0,
                    enabled: 0,
                    unchanged: outcome.configsUnchanged,
                    removed: outcome.removed,
                    // 一条都没写成时，跳过原因才是唯一有意义的信息。
                    ...(outcome.settingsSkipped.length === 0 ? {} : { settingsSkipped: outcome.settingsSkipped }),
                    ...(outcome.enableSkipped.length === 0 ? {} : { enableSkipped: outcome.enableSkipped }),
                    ...(outcome.failures.length === 0 ? {} : { failures: outcome.failures }),
                };
            }
            await recordHistory('rollback', revision);
            return {
                status: 'restored-snapshot',
                id,
                files: toApply.length,
                // 真实计数，供面板判断"到底改了什么"。没有这两个数，面板只能说"成功"。
                configs: outcome.configsWritten,
                enabled: outcome.enabledApplied,
                // 本来就与快照一致的项数：写进去了，但值没变。与 configs 分开报，
                // 面板才说得出"改了 3 项、另有 12 项本来就一致"。
                unchanged: outcome.configsUnchanged,
                removed: outcome.removed,
                // 快照里没有、本机配过的那些插件：配置已收回默认。它与 configs 是
                // 两种不同的改动，面板必须分开说，否则"改了 2 项 + 清了 4 项"只能
                // 报成"改了 2 项"，用户会以为剩下 4 项没回滚干净。
                ...(outcome.configsCleared === 0 ? {} : { cleared: outcome.configsCleared }),
                ...(outcome.settingsSkipped.length === 0 ? {} : { settingsSkipped: outcome.settingsSkipped }),
                // 因启用超时被跳过的项。它们不是失败——回滚其余部分已经完成——
                // 但必须可见，否则用户会以为所有启用状态都回到了快照那一版。
                ...(outcome.enableSkipped.length === 0 ? {} : { enableSkipped: outcome.enableSkipped }),
                ...(outcome.connections.applied === 0 && outcome.connections.error === undefined
                    ? {}
                    : { connections: outcome.connections }),
                ...(outcome.categories.applied === 0 && outcome.categories.failed.length === 0
                    ? {}
                    : { categories: outcome.categories }),
            };
        }
        catch (error) {
            // 与 restore 同一套说法：回滚是尽力而为，绝不能顶掉引发它的那个失败。
            let rollbackNote = 'could not be rolled back';
            try {
                await rollback(syncId, writer, snapshotState, mcp, { report, settleHost, applyConnections, applyDataCategories, now, state });
                await state.updateJournal(syncId, { status: 'rolled-back' });
                rollbackNote = 'was rolled back';
            }
            catch (rollbackError) {
                rollbackNote = `could not be fully rolled back (${redactError(rollbackError?.message ?? rollbackError)})`;
            }
            // 失败的回滚由动作层的 catch 统一记进活动历史（见 index.js 的 failureKind），
            // 那里连 revertTo 之前就失败的分支（读快照、校验）也能覆盖，且不会和这里重复。
            fail('snapshot', 'APPLY_FAILED', `snapshot restore failed and ${rollbackNote}: ${redactError(error.message)}`, error);
        }
    }
    async function readRemoteManifest() {
        const text = await transport.read(MANIFEST_PATH);
        return { text, manifest: verifyRemoteManifestText(text) };
    }
    /**
     * 读某一次提交里的 manifest，用于"回退到某个版本"。
     *
     * 与 `readRemoteManifest` 的区别只在取内容的引用：那个读分支最新，这个读指定提交。
     * 校验一步都不能少——历史提交里的文件同样要过 schema 与哈希，否则回退就成了绕过
     * 完整性检查的后门。
     */
    async function readManifestAt(sha) {
        if (typeof transport.readAt !== 'function')
            fail('restore', 'INVALID_COMMIT', 'this transport cannot read a historical commit');
        const text = await transport.readAt(sha, MANIFEST_PATH);
        return { text, manifest: verifyRemoteManifestText(text) };
    }
    function verifyRemoteManifestText(text) {
        const manifest = validateManifest(JSON.parse(text));
        verifyBlob(text, { path: MANIFEST_PATH, size: Buffer.byteLength(text, 'utf8'), sha256: sha256(text) }, 'restore');
        return manifest;
    }
    async function readRemoteEntries(manifest, readFile = (path) => transport.read(path)) {
        const entries = {};
        for (const entry of manifest.entries) {
            const text = await readFile(entry.path);
            entries[entry.path] = verifyBlob(text, entry, 'restore');
        }
        return entries;
    }
    // backup 与 restore 共用的幂等工作区/仓库准备：第一次同步可能是备份（面板上的
    // "立即备份"）而不是 join，所以工作区目录和带 origin 的 git 仓库必须在任何
    // fetch 之前就存在。transport.init() 可以重复执行。
    async function ensureRepo() {
        // 可操作的提示放在这里而不是 initialize()：没有仓库时同步要指名该填哪个字段，
        // 而只读诊断在字段为空时仍要可用。`undefined` 表示 transport 根本不暴露 URL
        // （测试替身），那不属于"没配置"。
        if (transport.url === '') {
            fail('setup', 'NOT_CONFIGURED', describeMissingSettings(missingConnectionSettings({ repo: '' })));
        }
        await state.ensureWorkspace();
        await transport.init();
    }
    /**
     * 安装恢复所需的缺失包。
     *
     * 顺序很关键：包必须先落盘，`applyEnabledState` 才可能把它打开，所以这一步在
     * 启用状态回写之前跑。每个包都走插件管理器自己的 `installBundle`（由它去跑 pnpm）
     * ——本插件从不自己 spawn 包管理器，也从不把一个安装循环成下一个。
     *
     * 单个包失败会被记录、恢复继续：一个不可达的 registry 不该毁掉一次可用的设置恢复。
     * 构建脚本从不自动批准（不传 `approvedBuilds`），pnpm 的策略照旧生效，
     * 任何待决决定都会回报给用户。
     */
    // 共用一种形状：install-report.js 在送往面板的途中会再校验一次，所以在这里加宽
    // 字段就足以让它到达 UI。
    async function installMissingPlugins(remoteInventory, hooks = {}) {
        const result = { installed: [], failed: [], skipped: [], pendingBuilds: [], drift: [] };
        if (typeof writer.listInventory !== 'function' || typeof writer.installBundle !== 'function') {
            // 这个 Host 没有安装能力：把所有条目报成跳过，面板就不会暗示装过包。
            result.skipped = remoteInventory.entries.map((entry) => ({
                name: entry.name,
                reason: 'this Host cannot install packages',
            }));
            return result;
        }
        const local = buildInventory(await writer.listInventory(), now());
        const plan = planInstalls(local.entries, remoteInventory.entries);
        result.skipped = plan.skipped;
        // 本机已有但版本不同的包只上报、不重装：切换它会重启插件，还可能把能用的环境
        // 降级。没有这一步，面板会静默地什么都不显示，用户就以为两台机器一致。
        result.drift = versionDrift(local.entries, remoteInventory.entries);
        // 全新机器可能要装几十个包，每次安装都是一次没有上限的 pnpm 运行，所以调用方
        // 按包收到上报：面板判断"还在干活"依据的是这个心跳在动，而不是下载开始前定下的
        // 某个截止时间。
        const total = plan.installable.length;
        let done = 0;
        report('installing', { total, done });
        for (const entry of plan.installable) {
            const spec = entry.source;
            if (spec === undefined)
                continue;
            report('installing', { total, done, current: entry.name });
            try {
                const outcome = await writer.installBundle(spec, { enabled: entry.enabled });
                // 失败有两种到达方式：带固定码的错误对象，或某步抛错导致的 `application: 'failed'`。
                // 优先用诊断文本（它会说是哪个 registry 拒绝、或版本要求挡住了），再退回可查的码。
                //
                // ChangeResult 既没有 `status` 也没有 `reason`。早期版本两个都读，每次都拿到
                // undefined，"到底生效没有"的答案全是错的。Host 真正返回的只有 `changed` 与
                // `application`。
                const failure = outcome?.error;
                if (failure !== undefined && (outcome?.changed === false || outcome?.application === 'failed')) {
                    result.failed.push({
                        name: entry.name,
                        reason: failure.diagnostic ?? failure.code ?? 'install refused',
                    });
                    continue;
                }
                if (outcome?.application === 'failed') {
                    result.failed.push({
                        name: entry.name,
                        reason: failure?.diagnostic ?? failure?.code ?? 'install reported failure',
                    });
                    continue;
                }
                result.installed.push(entry.name);
                // 每装成一个立刻上报：调用方把它持久化进回滚快照，这样再装一个包之后崩溃，
                // 仍知道要撤销什么。留到最后批量上报，丢掉的恰好是中断前已经装好的那些。
                if (typeof hooks.onInstalled === 'function')
                    await hooks.onInstalled(entry.name);
                // pnpm 拦下了一些安装脚本：摆出来让用户自己决定批准，本插件从不代他批准。
                for (const key of outcome?.pendingBuilds ?? [])
                    result.pendingBuilds.push(key);
            }
            catch (error) {
                result.failed.push({ name: entry.name, reason: redactError(error?.message) });
            }
            finally {
                // 计数放在成功路径之外，被拒或崩溃的包也推进进度条：否则进度条会正好在用户
                // 最需要看到"还在动"的时候冻住。
                done += 1;
                report('installing', { total, done });
            }
        }
        return result;
    }
    /**
     * 恢复的只读规划半部。
     *
     * `restore` 与 `preview` 共用它：用户确认前看到的清单，与稍后真正写入的是同一段代码。
     * 两套规划器迟早会分叉，而分叉的表现就是「恢复改了预览里没列的东西」。
     *
     * 不碰任何文件：只做 fetch、读远端 manifest、给本地文件算哈希、再规划。
     * 需要写入的调用方仍须自己打开 journal。
     */
    async function planRemoteRestore(chosen, options = {}) {
        report('fetching');
        await ensureRepo();
        await transport.fetch();
        // `options.commit` 让"回退到某个版本"复用整条恢复链路：除了取内容的引用不同，
        // 校验、规划、冲突处理、回滚都完全一样。两套实现迟早分叉，而分叉的表现就是
        // 历史回退与普通恢复对同一份数据给出不同结果。
        const target = typeof options.commit === 'string' && options.commit !== '' ? options.commit : null;
        const { manifest } = await (target === null ? readRemoteManifest() : readManifestAt(target)).catch((error) => {
            // 空远端（从未推送过）根本没有 manifest 引用。当成状态问题上报，而不是裸的 git
            // 失败，面板才能解释清楚。
            if (codeOf(error) === 'GIT_FAILED' || codeOf(error) === 'NOT_FOUND') {
                fail('restore', 'REMOTE_EMPTY', target === null
                    ? '仓库中暂无备份，请先执行备份或建立同步关系'
                    : '该版本不包含可用的备份清单，请选择其他版本');
            }
            throw error;
        });
        const baseline = state.get();
        // 定时恢复只该在仓库版本比本机基线新时才动手。
        //
        // 判据必须是远端 HEAD（版本），不能是文件内容。
        //
        // "本机优先"策略的设计就是让冲突路径故意保留本机值：那些路径的工作区字节
        // 永远不等于远端字节。若按内容比对，就永远命中不了"已同步"这个短路，于是
        // 每 2 分钟重复恢复同一个版本、每轮记一条历史——用户看到的就是这条。
        // 用户要的是"已经同步到当前版本就不要再重复"，认版本即可，不必逐字节相等。
        //
        // 只对无人值守（auto）且不是指定历史版本（target === null）的线短路；
        // 用户手点恢复、或明确回退某个版本，都不该被吞掉。
        const remoteHeadNow = await transport.head();
        // 注意：这个短路不能抢在孤儿扫描之前无脑返回。用户实际踩到的坑正是——远端 HEAD
        // 与 lastRestoredHead 相等（上一次恢复确实到过这一版），但那一版遗留的 skills/
        // 孤儿从没被认领。若在这里就返回 up-to-date，定时恢复永远没机会补这些文件。
        // 所以先做一次只读的孤儿探测：只有"没有任何待补孤儿"时才按 HEAD 短路。
        let pendingOrphans = false;
        if (options.auto === true && target === null
            && remoteHeadNow !== null && remoteHeadNow === baseline.lastRestoredHead
            && typeof transport.treePaths === 'function') {
            try {
                const treePaths = await transport.treePaths(remoteHeadNow);
                const candidates = selectOrphanPaths(treePaths, hashMapFromManifest(manifest), currentFlags());
                // 只有"孤儿还没进基线"或"基线里的哈希与 git 树里那份不同"才算待补。
                // 已经补过、内容也没变的孤儿若也算 pending，就会每个定时周期重复恢复同一版
                // ——正是另一份文档记过的"每 2 分钟重复成功"症状。孤儿按文本读取，这里
                // 用 readOrphanEntries 拿到哈希，与基线逐条比对。
                if (candidates.length > 0) {
                    const baselineHashes = baseline.fileHashes ?? {};
                    const read = await readOrphanEntries(candidates, (path) => transport.read(path), maxTotalBytes());
                    pendingOrphans = candidates.some((path) => read.hashes[path] !== undefined && read.hashes[path] !== baselineHashes[path]);
                }
            }
            catch {
                // 探测失败就退回原来的短路行为：孤儿补登记本来就是尽力而为。
            }
        }
        if (options.auto === true && target === null
            && remoteHeadNow !== null && remoteHeadNow === baseline.lastRestoredHead && !pendingOrphans) {
            return { upToDate: true, remoteHead: remoteHeadNow, revision: manifest.revision };
        }
        const readEntryFile = target === null
            ? (path) => transport.read(path)
            : (path) => transport.readAt(target, path);
        const entries = await readRemoteEntries(manifest, readEntryFile);
        const remoteHashes = hashMapFromManifest(manifest);
        // 补登记"孤儿文件"：git 树里存在、但 manifest 没列的历史文件（典型是一整棵
        // skills/）。它们不是"远端有意改动"，而是某次备份时本机没有那个模块、collectFiles
        // 没认领前缀留下的。不认领它们，恢复就永远写不回本机，备份也永远不重新登记。
        // 只读、按类别开关过滤，且必须过与远端条目同样的安全校验；读取失败或超限的
        // 孤儿只跳过，不连累整次恢复。
        const orphans = { paths: [], hashes: {}, entries: {}, skipped: [] };
        if (typeof transport.treePaths === 'function') {
            try {
                const treeRef = target ?? remoteHeadNow ?? await transport.localHead();
                const treePaths = await transport.treePaths(treeRef);
                const candidates = selectOrphanPaths(treePaths, remoteHashes, currentFlags());
                const listedBytes = manifest.entries.reduce((sum, entry) => sum + entry.size, 0);
                const read = await readOrphanEntries(candidates, readEntryFile, Math.max(0, maxTotalBytes() - listedBytes));
                orphans.paths = candidates.filter((path) => Object.hasOwn(read.entries, path));
                orphans.hashes = read.hashes;
                orphans.entries = read.entries;
                orphans.skipped = read.skipped;
                Object.assign(entries, read.entries);
                Object.assign(remoteHashes, read.hashes);
            }
            catch {
                // 孤儿补登记是兜底，不是主路径：ls-tree 失败（老 transport、空仓库、
                // git 暂时不可用）时保持原行为，manifest 里的文件照常恢复。
            }
        }
        const localHashes = await localFileHashes(Object.keys(remoteHashes));
        const policy = getPolicy();
        // 定时恢复在「本机优先」下自动保留本机；手动恢复绝不替用户选边。
        const autoLocal = options.auto === true && policy === 'local';
        const baselineHashes = (baseline.fileHashes !== null && typeof baseline.fileHashes === 'object')
            ? baseline.fileHashes
            : {};
        const planned = planRestore({ base: baselineHashes, local: localHashes, remote: remoteHashes }, chosen, {
            defaultChoice: chosen.defaultChoice ?? (autoLocal ? 'local' : undefined),
        });
        // 本机优先只裁决"冲突"：冲突项已由上面的 defaultChoice 落成 keep-local，
        // 其余路径仍按三方比对照常恢复（remote-changed 照样 take-remote）。这里绝不
        // 因为策略是 local 就整层跳过——那会让定时恢复变成"什么都不做"。
        //
        // legacy 路径（settings/shared.json、settings/machines/*）永远保持本机：
        // 它们装的是本插件自己的配置，正是绝不能跨机器搬运的东西。既不应用也不报成
        // 冲突，已有仓库在这次改动后仍能正常工作。
        // settings/excluded.json 是"哪些没能同步"的报告而非配置：应用它会让一台机器的
        // 脱敏清单覆盖另一台，也绝不能触发冲突。
        //
        // mcp/connections.json 走下面连接器自己的存储单元应用（见 applyConnections），
        // 绝不作为工作区文件：写进工作区只会留下一个对 DSH 毫无意义的副本。
        const applicable = planned.map((item) => {
            if (item.path === LEGACY_SHARED_PATH ||
                item.path === EXCLUDED_SETTINGS_PATH ||
                item.path === MCP_CONNECTIONS_PATH ||
                item.path.startsWith(LEGACY_MACHINE_PREFIX)) {
                return { ...item, action: 'keep-local' };
            }
            return item;
        });
        return { manifest, entries, baselineHashes, remoteHashes, localHashes, policy, applicable, orphans };
    }
    /** Which planned paths would actually be written, in write order. */
    function writablePaths(applicable, machineId) {
        return applicable.filter((item) => (item.action === 'take-remote' && item.path !== MANIFEST_PATH
            // 清单描述的是"要装什么"，不是本机状态，写进工作区只会留下一个声称装过某些包
            // 的过期文件。
            && item.path !== INVENTORY_PATH
            && !item.path.startsWith(LEGACY_MACHINE_PREFIX)
            && (!item.path.startsWith('plugins/') || item.path.startsWith(`plugins/${machineId}.`))));
    }
    /**
     * 把远端连接集写进连接器的存储单元。
     *
     * 合并，绝不替换：负载里没有 `auth` 块，整份覆写会删掉本机的 token，
     * 留下一个在「恢复成功」之后反而无法认证的连接。连接器没有的记录会被加上；
     * 远端缺失的记录保持不动（本机私有的服务器不是错误）。
     *
     * 永不抛出：本机没装连接器、或某条记录过不了连接器自己的 schema，
     * 都不该让用户赔上恢复里设置的那一半。两种情况都回报出来。
     */
    async function applyConnections(entries) {
        const raw = entries[MCP_CONNECTIONS_PATH];
        // 采集时和这里都做门控：用户在层开着的时候写出的仓库，不能在他关掉之后开始
        // 改写本机的服务器。
        if (raw === undefined || mcp === undefined || currentFlags()['mcp'] === false)
            return { applied: 0, skipped: 0, withheld: [] };
        const remote = parseConnections(raw);
        if (remote.connections.length === 0)
            return { applied: 0, skipped: 0, withheld: remote.withheld };
        try {
            const stored = await mcp.read();
            const local = new Map(stored.records);
            const records = [];
            let skipped = 0;
            for (const item of remote.connections) {
                if (!isStorableConnection(item.record)) {
                    skipped += 1;
                    continue;
                }
                const merged = mergeConnection(local.get(item.key), item.record);
                records.push([item.key, merged]);
            }
            if (records.length === 0)
                return { applied: 0, skipped, withheld: remote.withheld };
            await mcp.write(records);
            return { applied: records.length, skipped, withheld: remote.withheld };
        }
        catch (error) {
            return { applied: 0, skipped: remote.connections.length, withheld: remote.withheld, error: redactError(error?.message ?? error) };
        }
    }
    /**
     * 把新增五类数据写回 DSH。工作区文件只是"仓库里的副本"，用户真正要的是这些
     * 偏好在另一台机器上生效，所以恢复时必须调端口写回。每一类独立 try/catch：
     * 一类失败不该让其它类跟着回滚，失败原因随结果上报。
     */
    async function applyDataCategories(entries) {
        if (dataPorts === undefined)
            return { applied: 0, failed: [] };
        const handlers = [
            ['prompts', 'applyPrompts', undefined],
            ['skills', 'applySkills', 'skills/'],
            ['agentPresets', 'applyAgentPresets', 'agent-presets/'],
            ['agentInstructions', 'applyAgentInstructions', AGENT_INSTRUCTIONS_PATH],
            ['ui', 'applyUiNamespaces', 'ui/namespaces.json'],
            ['pluginData', 'applyPluginData', PLUGIN_DATA_PREFIX],
        ];
        let applied = 0;
        const failed = [];
        for (const [category, method, prefix] of handlers) {
            if (!isDataEnabled(currentFlags(), category) || typeof dataPorts[method] !== 'function')
                continue;
            const subset = prefix === undefined
                ? entries
                : Object.fromEntries(Object.entries(entries).filter(([p]) => p === prefix || p.startsWith(prefix)));
            if (Object.keys(subset).length === 0)
                continue;
            try {
                const count = await dataPorts[method](subset);
                applied += typeof count === 'number' ? count : 0;
            }
            catch (error) {
                failed.push({ category, reason: redactError(error?.message ?? error) });
            }
        }
        return { applied, failed };
    }
    const orchestrator = {
        // git 里配置的助手名（例如 ['manager']）。空表示没配；null 表示这个 transport
        // 无法探测（测试替身），面板必须显示为未知而不是"缺失"。
        async credentialHelperNames() {
            if (transport.credentialHelperNames === undefined)
                return null;
            return transport.credentialHelperNames();
        },
        // 给面板的环境诊断：真正运行的是哪个 git 二进制、版本多少。两者都不敏感且只读。
        // 探测失败报成错误字符串而不是抛出，坏掉（或还没装）的 git 不该让设置面板打不开。
        async environment() {
            const configuredExecutable = transport.gitExecutable ?? '';
            let resolvedExecutable = null;
            let version = null;
            let error = null;
            try {
                if (transport.resolvedExecutable !== undefined)
                    resolvedExecutable = await transport.resolvedExecutable();
                if (transport.gitVersion !== undefined)
                    version = await transport.gitVersion();
            }
            catch (probeError) {
                error = probeError instanceof Error ? probeError.message : String(probeError);
            }
            return { configuredExecutable, resolvedExecutable, version, error };
        },
        // 安装后自动建立的本机基线。见 ensureLocalBaseline 的说明。
        ensureLocalBaseline,
        // 本地快照路线：不联网、不需要仓库，纯本地历史。
        snapshot,
        listSnapshots,
        restoreSnapshot,
        async status() {
            const baseline = state.get();
            let remoteHead = null;
            try {
                remoteHead = await transport.head();
            }
            catch (error) {
                if (codeOf(error) !== 'GIT_FAILED')
                    throw error;
            }
            // 非致命诊断：即使没有认证，status 也保持可用。面板用这两个字段区分"就绪"与
            // "去配置"，已经配好助手的机器就不会再看到配置提醒。
            let credentialHelperReady = null;
            let credentialHelpers = [];
            if (transport.credentialHelperNames !== undefined) {
                try {
                    credentialHelpers = await transport.credentialHelperNames();
                    credentialHelperReady = credentialHelpers.length > 0;
                }
                catch {
                    credentialHelperReady = null;
                    credentialHelpers = [];
                }
            }
            else if (transport.hasCredentialHelper !== undefined) {
                try {
                    credentialHelperReady = await transport.hasCredentialHelper();
                }
                catch {
                    credentialHelperReady = null;
                }
            }
            return {
                baseline: {
                    revision: baseline.revision,
                    remoteHeadSha: baseline.remoteHeadSha,
                    lastSyncAt: baseline.lastSyncAt,
                },
                remoteHead,
                credentialHelperReady,
                // 助手名是配置值，永远不是存下来的凭据。可以展示，好让面板说明探测到了哪个助手。
                credentialHelpers,
                hint: credentialHelperReady === false ? CREDENTIAL_HELPER_HINT : undefined,
                flags: currentFlags(),
            };
        },
        async join({ adopt } = {}) {
            guardFeature(currentFlags(), 'join');
            await guardCredentialHelper();
            const machineId = await state.ensureMachineId();
            await ensureRepo();
            await transport.verifyReachable();
            await transport.fetch();
            // 本机基线在安装时就已经由 ensureLocalBaseline 记好，所以远端为空不是"需要选边"，
            // 而是"把这份已经记好的基线推上去"。没有基线才需要先补一份。
            if (adopt === undefined && state.get().revision > 0)
                adopt = 'local';
            const remote = await readRemoteManifest().catch((error) => {
                if (codeOf(error) === 'GIT_FAILED' || codeOf(error) === 'NOT_FOUND')
                    return null;
                throw error;
            });
            if (remote === null) {
                if (adopt !== 'local') {
                    return { status: 'needs-choice', remote: 'empty', message: '仓库为空：可将本机设为基线并首次推送' };
                }
                const { files } = await collectFiles();
                await Promise.all(Object.entries(files).map(([path, text]) => state.writeFile(path, text)));
                const manifest = buildManifest(1, manifestEntries(files), now(), currentFlags(), { maxTotalBytes: maxTotalBytes() });
                const manifestText = normalizeJson(manifest);
                await state.writeFile(MANIFEST_PATH, manifestText);
                const changed = await transport.commitAndPush(
                    [MANIFEST_PATH, ...Object.keys(files)],
                    commitMessageFor('backup', 1),
                );
                if (!changed)
                    fail('join', 'NO_CHANGES', 'nothing to push');
                const head = await transport.localHead();
                await state.set({
                    revision: 1,
                    remoteHeadSha: head,
                    fileHashes: fileHashes({ ...files, [MANIFEST_PATH]: manifestText }),
                    lastSyncAt: now(),
                    repo: transport.url,
                    workspacePath: state.workspace,
                });
                return { status: 'joined', revision: 1, machineId };
            }
            if (adopt === undefined) {
                return { status: 'needs-choice', remote: 'exists', revision: remote.manifest.revision };
            }
            if (adopt === 'cloud') {
                // 首次采用必须无歧义。`restore({})` 不带任何决策，而全新机器在两边都存在的每个
                // 文件上都与远端不一致（base 为空，compareFile 会把每个都判成冲突），于是永远以
                // UNRESOLVED_CONFLICT 失败。面板上"以仓库为基线"按钮的意思就是"远端赢"，所以
                // 这里直接这么说。B 层的本地策略仍会在 planRestore 内部按路径覆盖。
                await orchestrator.restore({ defaultChoice: 'cloud' });
                return { status: 'adopted-cloud', revision: remote.manifest.revision };
            }
            if (adopt === 'local') {
                // 用户已经明确选过"以本机为基线"，这就是"用本机覆盖"那条路：
                // 先判定历史关系，需要时把本地提交接到远端历史之上，否则同样的
                // non-fast-forward 会在这里再撞一次。
                if (typeof transport.historyState === 'function') {
                    const historyState = await transport.historyState();
                    if (historyState === 'unrelated' || historyState === 'diverged')
                        await transport.adoptRemoteHistory();
                }
                const { files, owned } = await collectFiles();
                await Promise.all(Object.entries(files).map(([path, text]) => state.writeFile(path, text)));
                const manifest = buildManifest(remote.manifest.revision + 1, manifestEntries(files), now(), currentFlags(), { maxTotalBytes: maxTotalBytes() });
                const manifestText = normalizeJson(manifest);
                await state.writeFile(MANIFEST_PATH, manifestText);
                // 「以本机为基线」同样要真的覆盖：索引里有、本机这次没有的路径
                // （旧技能、旧预设）必须从仓库里摘掉，否则它只是往旧数据上叠新数据。
                // 差集拿索引算，远端 manifest 看不见历史遗留的孤儿文件。
                const stale = typeof transport.trackedPaths === 'function'
                    ? staleRepoPaths(await transport.trackedPaths(), files, machineId, owned)
                    : [];
                if (stale.length > 0 && typeof transport.stageRemovals === 'function')
                    await transport.stageRemovals(stale);
                await transport.commitAndPush(
                    [MANIFEST_PATH, ...Object.keys(files)],
                    commitMessageFor('backup', remote.manifest.revision + 1),
                );
                const head = await transport.localHead();
                await state.set({
                    revision: remote.manifest.revision + 1,
                    remoteHeadSha: head,
                    fileHashes: fileHashes({ ...files, [MANIFEST_PATH]: manifestText }),
                    lastSyncAt: now(),
                });
                return { status: 'adopted-local', revision: remote.manifest.revision + 1 };
            }
            fail('join', 'INVALID_ADOPT', `unknown adopt option: ${String(adopt)}`);
        },
        async backup(decision, options = {}) {
            guardFeature(currentFlags(), 'backup');
            guardSyncLayers(currentFlags());
            await guardCredentialHelper();
            // 定时备份在「本机从未与仓库同步过」时拒绝运行。
            //
            // 卸载重装后（或新机器首次配置仓库），本机工作区是全新 git init 出来的，
            // `lastSyncAt === null` 说明还没有任何一次成功的备份、恢复或 join 建立过
            // 同步关系。此时定时备份每轮都会撞上历史分叉（needs-divergence-choice），
            // 而定时器没有地方弹窗，结果必然是一轮失败记录接一轮失败记录。
            //
            // 首次同步的方向（本机覆盖 / 仓库覆盖）必须由人拍板一次，所以无人值守的
            // 自动线在这里直接停住；用户手动点一次备份或恢复之后 lastSyncAt 落下，
            // 这条守卫自然消失。手动调用（auto !== true）不受影响：面板能弹窗，
            // 分叉选择本来就是给那次点击准备的。
            //
            // 预检必须放在 collectFiles() 之前：这是一次注定失败的运行，一个字节
            // 都不该采集。
            const baselineBeforeCollect = state.get();
            if (options.auto === true && baselineBeforeCollect.lastSyncAt === null && options.overwriteRemote !== true) {
                return { status: 'auto-blocked-until-first-sync' };
            }
            const { files, owned, excluded } = await collectFiles();
            const newHashes = fileHashes(files);
            const baseline = state.get();
            const baselineHashes = (baseline.fileHashes !== null && typeof baseline.fileHashes === 'object')
                ? baseline.fileHashes
                : {};
            // 上次备份记录过、这次不再产出的文件——**但只在本机这次真正采集过的模块里算**。
            // 一个模块被关掉、或者这台机器根本没有那层数据（Host 没接上），它对仓库里的
            // 旧数据没有任何发言权：那种情况下"本机没有"不代表"应该删"。
            // 反过来，模块开着而本机确实删掉了某个技能，那就是用户的真实意图，仓库必须跟着删。
            const removed = Object.keys(baselineHashes)
                .filter((path) => ownedPath(owned, path) && !Object.hasOwn(files, path));
            // 只把内容文件与本机基线快照做比较。
            // `remoteHeadSha === null` 表示这份基线只是本机记录（ensureLocalBaseline），
            // 从未推送过：此时远端根本还没有这份数据，内容一模一样也必须推一次，
            // 否则安装后第一次点"立即备份"会得到 no-changes，而仓库里空空如也。
            // 没有任何可同步内容时仍按"没有变化"处理：manifest 不允许空 entries，
            // 而且也没有任何东西值得推送。
            const contentChanged = Object.keys(files).length > 0
                && (baseline.remoteHeadSha === null
                    || removed.length > 0
                    || Object.entries(newHashes).some(([path, hash]) => baselineHashes[path] !== hash));
            if (!contentChanged && options.overwriteRemote !== true) {
                // H-1: 内容没变时也不能在没有检查远端的情况下直接返回。另一台机器可能
                // 推过一个提交；若在这里短路，本机的 remoteHeadSha 永远停在旧值，下次
                // 本机真有改动时反而会撞上 HEAD_CHANGED。
                await ensureRepo();
                await transport.fetch();
                const remoteHead = await transport.head();
                if (remoteHead !== null && baseline.remoteHeadSha !== null && remoteHead !== baseline.remoteHeadSha) {
                    // 远端前进了。只有在远端清单描述的内容与本机**逐字节一致**时才允许
                    // 悄悄对齐基线：否则那是另一台机器的真实改动，必须像正常备份路径
                    // 一样停下要求先恢复，绝不能用"no-changes"把它盖过去。
                    const remoteManifest = await readRemoteManifest().catch(() => null);
                    if (remoteManifest === null || !remoteContentMatches(remoteManifest.manifest, newHashes)) {
                        fail('backup', 'HEAD_CHANGED', '仓库已被其他机器更新，请先恢复');
                    }
                    await state.set({
                        revision: Math.max(baseline.revision, remoteManifest.manifest.revision),
                        remoteHeadSha: remoteHead,
                        lastSyncAt: now(),
                    });
                }
                return { status: 'no-changes', revision: state.get().revision };
            }
            await ensureRepo();
            await transport.fetch();
            const remoteHead = await transport.head();
            // 历史接续。每台机器的工作区仓库都是各自 `git init` 出来的，首个提交是
            // 无父的根提交：新机器第一次备份时，它与远端已有的历史没有共同祖先，
            // push 必然被 non-fast-forward 拒绝。是覆盖远端还是先把远端拉下来，
            // 只有用户知道，所以先停下问一句，而不是把一句 git 报错扔回去。
            // 旧的 transport 替身没有这个探测，缺失时按"无需接续"处理，保持原行为。
            const historyState = remoteHead !== null && typeof transport.historyState === 'function'
                ? await transport.historyState()
                : 'fast-forward';
            const diverged = historyState === 'unrelated' || historyState === 'diverged';
            if (diverged && options.overwriteRemote !== true) {
                return {
                    status: 'needs-divergence-choice',
                    divergence: { state: historyState, remoteHead, revision: baseline.revision },
                };
            }
            if (diverged) {
                // 用户选了"用本机覆盖"：把 HEAD 与索引挪到远端提交上，工作区一个字节
                // 都不动（待推送的内容本来就躺在工作区里）。接下来的提交于是成了远端
                // 历史的子提交，push 变成一次普通快进。
                await transport.adoptRemoteHistory();
            }
            else if (remoteHead !== null && baseline.remoteHeadSha !== null && remoteHead !== baseline.remoteHeadSha) {
                fail('backup', 'HEAD_CHANGED', '仓库已被其他机器更新，请先恢复');
            }
            // 覆盖远端时 revision 必须接着远端往下数：用本机那份更旧的编号推上去，
            // 别的机器下次恢复会以为仓库倒退了。回退到旧版本后本机 revision 也会退回
            // 旧编号，所以推之前读一眼远端 manifest，取两者较大值再 +1。
            //
            // 两种允许忽略远端 manifest 的情况：
            // - 空仓库 / 首次推送（remoteHead === null）：远端还没有 manifest，按 0 起算；
            // - 有 HEAD 但暂时读不到（fetch 未完成、远端暂时不可读）：transport 把
            //   "文件不存在"和"git 崩溃"都报成 GIT_FAILED，无法区分。这里吞掉错误退回
            //   本地基线：Math.max(baseline.revision, 0) 仍是本机已有版本号，不会倒退，
            //   也不该把整次备份卡死在读取失败上。
            const remoteManifest = remoteHead === null
                ? null
                : await readRemoteManifest().catch(() => null);
            const nextRevision = Math.max(baseline.revision, remoteManifest === null ? 0 : remoteManifest.manifest.revision) + 1;
            const manifest = buildManifest(nextRevision, manifestEntries(files), now(), currentFlags(), { maxTotalBytes: maxTotalBytes() });
            const manifestText = normalizeJson(manifest);
            // 推送 CAS：如果 fetch 之后远端前进了，git push 会因非快进而失败。
            await Promise.all(Object.entries(files).map(([path, text]) => state.writeFile(path, text)));
            // 删除是尽力而为：删不掉旧文件的工作区仍会推送新的 manifest，所以仓库是正确的，
            // 哪怕本地检出一时还留着旧副本。
            const swept = [];
            if (typeof state.removeFile === 'function') {
                for (const path of removed) {
                    if (await state.removeFile(path))
                        swept.push(path);
                }
            }
            await state.writeFile(MANIFEST_PATH, manifestText);
            // 索引里有、这次本机不再产出的路径必须一并从仓库删掉——不只是"覆盖远端"
            // 的时候。用户在本机删掉一个技能、一个预设，下次备份就该让它从仓库消失，
            // 否则另一台机器恢复时会把它原样拉回来，两边永远对不上。
            // 差集交给 git 的索引来算（本机基线看不见别的机器写过的孤儿文件），但只清
            // `owned` 里的前缀：这次没采集的模块，本机没有发言权。
            //
            // 例外是 `settings/plugins/`：那是"别的插件装在哪台机器上"的记录，不是本机
            // 可以镜像的内容。B 机没装插件 X 不代表 X 的设置该从仓库消失——A 机还靠它恢复。
            // 这类共享命名空间只按本机基线删（上面的 removed），不按仓库索引删。
            const sweepRoots = options.overwriteRemote === true
                ? owned
                : owned.filter((prefix) => !prefix.startsWith(FOREIGN_SETTINGS_PREFIX) && prefix !== EXCLUDED_SETTINGS_PATH);
            const stale = typeof transport.trackedPaths === 'function'
                ? staleRepoPaths(await transport.trackedPaths(), files, await state.ensureMachineId(), sweepRoots)
                : [];
            if (stale.length > 0 && typeof transport.stageRemovals === 'function')
                await transport.stageRemovals(stale);
            // 只把真正确认删除的文件交给 git add。`removed` 里可能混着"baselineHashes
            // 记着、但工作区早就没有"的陈旧路径——例如旧版把 session-log-deepseek
            // 当普通插件配置备份过，现在它属于永不搬运名单，collector 不再产出它。
            // 这类幽灵路径的 removeFile() 返回 false（ENOENT），不会进 swept；若把它
            // 传给 git add，git 会因 pathspec 不匹配以 128 退出，整个备份因此失败。
            // swept 才是磁盘上确实被删掉的那批，git add 它们才会 stage 删除。
            // stale 走的是另一条路（git rm --cached），不参与 add。
            const pushed = await transport.commitAndPush(
                [MANIFEST_PATH, ...Object.keys(files), ...swept],
                commitMessageFor('backup', manifest.revision),
            );
            if (!pushed)
                fail('backup', 'NO_CHANGES', 'no changes to push');
            const head = await transport.localHead();
            await state.set({
                revision: manifest.revision,
                remoteHeadSha: head,
                fileHashes: fileHashes({ ...files, [MANIFEST_PATH]: manifestText }),
                lastSyncAt: now(),
            });
            // 只有**定时自动推送**才顺手留一份本地快照：手动点「立即备份」时用户往往
            // 正在做一组有意的改动，此时自动快照只会把中间态也存下来，反而淹没真正想
            // 回退的点。自动备份是无人值守的，正是需要第二道保险的场景。
            if (options.auto === true && typeof state.writeSnapshot === 'function') {
                try {
                    const stamp = await snapshotStamp();
                    await state.writeSnapshot(stamp, { ...files, [MANIFEST_PATH]: manifestText });
                    if (typeof state.pruneSnapshots === 'function')
                        await state.pruneSnapshots(getMaxSnapshots());
                }
                catch {
                    // 同上：快照失败不影响已经完成的备份。
                }
            }
            // 每次成功推送都记一条远端历史，供面板显示"什么时候推了"。
            await recordHistory('backup', manifest.revision);
            return { status: 'backed-up', revision: manifest.revision, files: Object.keys(files).length, ...(excluded.length === 0 ? {} : { syncGaps: excluded }), ...(swept.length === 0 ? {} : { removed: swept.length }) };
        },
        async restore(decision, options = {}) {
            guardFeature(currentFlags(), 'restore');
            guardSyncLayers(currentFlags());
            await guardCredentialHelper();
            const chosen = decision ?? getDecision();
            const plan = await planRemoteRestore(chosen, options);
            // 定时恢复走到这里说明仓库那一版的内容本机基线已经有了：没有可恢复的东西。
            // 直接返回，不装包、不写文件、不推进 revision，也不记一条假的恢复历史。
            // 注意判据是内容而不是提交号——回滚过之后两者会脱钩（见 planRemoteRestore）。
            if (plan.upToDate === true) {
                return { status: 'up-to-date', remoteHead: plan.remoteHead };
            }
            const { manifest, entries, baselineHashes, remoteHashes, policy, applicable, orphans } = plan;
            // 在动任何东西之前停下，把冲突路径交回调用方。规划器不能替用户选边，而面板只有
            // 被告知哪些路径撞了，才能给出逐路径选择。此时一个字节都还没写，所以这是一次
            // 纯只读预览。
            const conflicts = unresolvedConflicts(applicable);
            if (conflicts.length > 0) {
                return {
                    status: 'needs-conflict-choice',
                    revision: manifest.revision,
                    conflicts: conflicts.map((item) => item.path),
                    // 每条冲突两侧到底差在哪。面板把它摊在选边按钮下面，用户才有依据
                    // 决定留哪一边；没有它，卡片只给出一个路径和一个二选一。
                    conflictDetails: await conflictDetails(conflicts, entries),
                };
            }
            const machineId = await state.ensureMachineId();
            const toApply = writablePaths(applicable, machineId);
            // 在安装任何东西之前先打开 journal。
            //
            // 这里原本放在安装之后，理由是"下载失败不该看起来像恢复做了一半"。效果恰好相反：
            // Host 在 pnpm 下载途中被杀，磁盘上留下了包却完全没有 journal，于是没有任何东西
            // 能提供撤销——机器被改了却没有记录。journal 就是崩溃记录，必须存在于第一个
            // 不可逆步骤之前，而不是之后。
            const syncId = `${manifest.revision}-${now()}`;
            // 回滚快照记录哪些外来配置即将被改，按插件 id 索引，存的是**当前**值。本插件
            // 自己的配置刻意缺席：恢复从不写它，也就没有它自己的东西要回滚。
            //
            // 本次运行安装的包也记录在案，装成一个追加一个。它们原本是唯一能在失败恢复后
            // 残留的副作用：设置退回去了，下载的 bundle 还留在磁盘上，于是"已回滚"肉眼可见
            // 地不成立。只列本次安装的包——卸载恢复前本机就有的包会毁掉无关状态。
            const snapshot = { plugins: {}, installed: [], connections: [] };
            // 开关也要记：启用状态回写是这次恢复的第一个不可逆步骤，崩溃后若不还原它，
            // 用户看到"已回滚"而插件却是恢复后的开关状态。
            const enabledBefore = await captureEnabledState(writer);
            if (enabledBefore !== undefined)
                snapshot.enabled = enabledBefore;
            const before = toApply.some((item) => item.path.startsWith(FOREIGN_SETTINGS_PREFIX))
                ? writer.readPluginConfigs().configs
                : {};
            for (const item of toApply) {
                const parsed = pluginConfigFrom(item.path, entries[item.path]);
                if (parsed === undefined)
                    continue;
                snapshot.plugins[parsed.id] = before[parsed.id] ?? {};
            }
            // 连接存在工作区之外，所以单独做快照。`stored: false` 表示本机没有连接器的单元，
            // 回滚绝不能凭空造一个。
            if (entries[MCP_CONNECTIONS_PATH] !== undefined && mcp !== undefined) {
                try {
                    const stored = await mcp.read();
                    snapshot.connections = stored.records.map(([key, record]) => ({ key, record }));
                    snapshot.connectionsStored = stored.present;
                }
                catch {
                    // 单元读不出来：没有可恢复的内容，写入会按它自己的规则失败，而不是悄悄造出一个
                    // 文档。
                    snapshot.connections = [];
                    snapshot.connectionsStored = false;
                }
            }
            await state.writeRollback(syncId, { kind: 'restore', data: snapshot });
            await state.writeJournal(syncId, toApply.map((item) => item.path));
            // 在下面的启用状态回写之前先装缺失的包：磁盘上没有的 bundle 打不开，而全新机器
            // 上只恢复设置的恢复，正是这一层要补的缺口。
            let installOutcome;
            const remoteInventoryRaw = entries[INVENTORY_PATH];
            // 在调用点做门控，而不是在辅助函数里：层关掉时面板必须完全不显示安装报告，
            // 而不是显示一份空的。
            if (remoteInventoryRaw !== undefined && currentFlags()['plugins'] !== false) {
                // 先看针对具体路径的决策：用户若为 inventory.json 选了"保留本机"，这次恢复就
                // 一个包都不该装。否则才采用批量 defaultChoice，与其它路径的解析方式保持一致。
                const inventoryChoice = chosen[INVENTORY_PATH] ?? chosen.defaultChoice;
                if (inventoryChoice !== 'local') {
                    try {
                        installOutcome = await installMissingPlugins(parseInventory(remoteInventoryRaw), {
                            onInstalled: async (name) => {
                                snapshot.installed.push(name);
                                await state.writeRollback(syncId, { kind: 'restore', data: snapshot });
                            },
                        });
                    }
                    catch (error) {
                        // 清单是远端数据，坏掉的清单不该让用户赔上设置恢复。但它仍作为失败上报——静默
                        // 跳过会让包缺失且没有任何解释。
                        installOutcome = {
                            installed: [],
                            // 清单是远端不可信数据，解析错误文本必须脱敏后才能上报。
                            failed: [{ name: INVENTORY_PATH, reason: redactError(error.message) }],
                            skipped: [],
                            pendingBuilds: [],
                            drift: [],
                        };
                    }
                }
            }
            // 装包同样会重载 Loader。等它稳定再往下走，否则紧接着的写配置会拿着
            // 装包前取到的 entry。
            if (installOutcome !== undefined && installOutcome.installed.length > 0) {
                await settleHost((elapsedMs) => {
                    report('settling', { done: Math.floor(elapsedMs / 1000) });
                });
            }
            if (toApply.length === 0) {
                // 没有工作区文件要写，不等于"无事可做"：
                // - 连接集不是工作区文件，必须应用；
                // - 数据类（插件私有配置等）也不在工作区哈希里，但用户直接改过本机文件时
                //   仍需要把仓库那份写回；
                // - state.revision 必须推进，否则下次预览仍判成同一版、反复 no-changes。
                // 以前这个分支只调 applyConnections 就 return，把后两件都漏掉了。
                const connections = await applyConnections(entries);
                const categories = await applyDataCategories(entries);
                const restoredHead = await restoredRemoteHeadSha();
                await state.set({
                    revision: manifest.revision,
                    remoteHeadSha: restoredHead,
                    // 记下这次恢复落在远端哪个版本。定时恢复靠它短路，避免同一版本
                    // 每 2 分钟重复恢复一次（本机优先下冲突路径永远不等于远端，
                    // 不能靠内容比对判断是否已同步）。
                    lastRestoredHead: restoredHead,
                    fileHashes: await restoredBaselineHashes(remoteHashes),
                    lastSyncAt: now(),
                });
                await recordHistory('restore', manifest.revision);
                // 关闭 journal、删回滚记录必须放在基线推进与历史落库之后：若 state.set()
                // 抛错或进程在这个窗口被杀，磁盘上仍保留 started 的 journal 和 rollback，
                // 下次启动还能给用户一个撤销入口。提前删掉会让"半成功"的恢复无法回退。
                await state.updateJournal(syncId, { status: 'done' });
                await state.deleteRollback(syncId);
                // 没有工作区文件要写，不代表"无变化"：连接集、数据类都不在工作区
                // 哈希里，却可能真的写回了东西。把它们算进"发生了恢复"，否则用户
                // 看到"无变化"，而本机的服务器/私有配置已经被改掉了。
                const wroteSomething = connections.applied > 0
                    || categories.applied > 0
                    || categories.failed.length > 0;
                return {
                    status: installOutcome !== undefined && installOutcome.installed.length > 0
                        ? 'installed'
                        : (wroteSomething ? 'restored' : 'no-changes'),
                    revision: manifest.revision,
                    ...(installOutcome === undefined ? {} : { installs: installOutcome }),
                    ...(connections.applied === 0 && connections.error === undefined
                        ? {}
                        : { connections }),
                    ...(categories.applied === 0 && categories.failed.length === 0 ? {} : { categories }),
                };
            }
            // 在任何写入之前先预检每个负载。
            for (const item of toApply)
                validateEntry(entries[item.path], item.path);
            // 备份里有、本机没有的插件，在全新安装时是常态而非失败。清单层本应先把它装上，
            // 但那次安装可能被关闭、被策略跳过，或因为 registry 不再提供该包而失败。为此中止
            // 整次恢复，会让其它所有插件的设置都得不到应用，随后回滚自身的错误又把真正的原因
            // 顶掉。所以目标插件不存在时只跳过它、把负载排队，其余照常应用。
            //
            // 区分"包确实不存在"与"我们刚装上它，需要重启"：两者都表现为
            // ENTRY_NOT_FOUND，但用户需要的建议完全不同。
            const installedThisRun = installOutcome !== undefined && installOutcome.installed.length > 0;
            try {
                // 与快照回滚共用同一个回退执行器：启用 → 等 Loader → 写配置 → 写文件 →
                // 连接与数据类。以前这条路是内联在 restore() 里的，于是同一个执行顺序
                // 要在两处维护，任一处的修正都不会自动出现在另一处。
                //
                // `enabling` 与 `writing` 之间必须隔着 settleHost：启用会让宿主 reload
                // Loader 并换掉整批 `entries()`，交错执行时紧接着的写配置拿的正是被换掉的
                // 旧 entry，宿主会抛 `Configuration entry is no longer available`。
                const enableTasks = toApply
                    .filter((item) => {
                        if (!item.path.startsWith('plugins/'))
                            return false;
                        if (currentFlags()['plugins'] !== true)
                            return false;
                        // 面板为每条冲突路径发一个条目，而 `join` 和程序化调用方用
                        // `defaultChoice`。两条路都必须进这个分支：没有兜底，文件被写入了，
                        // 真正的插件/bundle 开关却保留本机值，刚记录的决策被悄悄忽略。
                        return (chosen[item.path] ?? chosen.defaultChoice) === 'cloud';
                    })
                    .map((item) => ({ path: item.path, data: entries[item.path] }));
                const configs = toApply
                    .map((item) => pluginConfigFrom(item.path, entries[item.path]))
                    .filter((parsed) => parsed !== undefined)
                    .map((parsed) => ({ id: parsed.id, config: parsed.config }));
                const outcome = await revertTo({
                    enabled: enableTasks,
                    configs,
                    files: toApply.map((item) => ({ path: item.path, data: entries[item.path] })),
                    // 恢复不卸任何本机原有包；本次装上的包由 snapshot.installed 记录，
                    // 只在失败补偿时移除。
                    remove: [],
                    entries,
                    applyCategories: true,
                    // 目标插件不在本机时不能丢配置：排队到下次启动，否则用户得再恢复一次。
                    queueMissing: true,
                    // 队列里要带上这次恢复的 revision，下次启动才能知道它属于哪一版。
                    queueMissingRevision: manifest.revision,
                    // 区分"包确实不存在"与"我们刚装上它，需要重启"。两者都表现为
                    // ENTRY_NOT_FOUND，但用户需要的建议完全不同。
                    missingReason: installedThisRun
                        ? 'installed during this restore but not loaded yet — restart DSH to apply'
                        : undefined,
                    tolerate: false,
                }, {
                    writer,
                    mcp,
                    state,
                    report,
                    settleHost,
                    applyConnections,
                    applyDataCategories,
                    now,
                });
                const settingsSkipped = outcome.settingsSkipped;
                const connections = outcome.connections;
                const categories = outcome.categories;
                // 恢复成功后把本机历史接到仓库那一份上。用户选了"恢复到仓库"，而本机
                // 这条历史与仓库没有共同祖先时，只把文件抄下来是不够的：本机 HEAD 仍
                // 停在自己那个根提交上，下一次备份会再次发现两条历史无关，于是又问一遍
                // 同样的问题——用户已经答过了。放在这里（而不是恢复开头）是因为失败会
                // 回滚文件，那时不该留下"历史已经挪走"的既成事实。
                // 尽力而为：这一条只影响"下次备份会不会再问"，不该让一次已经成功的
                // 恢复变成失败。
                if (typeof transport.historyState === 'function' && typeof transport.adoptRemoteHistory === 'function') {
                    try {
                        const historyState = await transport.historyState();
                        if (historyState === 'unrelated' || historyState === 'diverged')
                            await transport.adoptRemoteHistory();
                    }
                    catch {
                        // 见上：文件已经是仓库那一份，这只是让下一次备份少问一次。
                    }
                }
                const restoredHead = await restoredRemoteHeadSha();
                await state.set({
                    revision: manifest.revision,
                    remoteHeadSha: restoredHead,
                    // 记下这次恢复落在远端哪个版本，供定时恢复短路，避免同一版本重复恢复。
                    lastRestoredHead: restoredHead,
                    // 基线必须只含本次实际写到工作区的文件。用 manifest 的条目集合重建，
                    // 而不是把旧基线与远端哈希做并集：并集会把"基线记得、但仓库里早没有"
                    // 的幽灵路径留下，下次备份把它当成有意删除，甚至让 git add 的 pathspec
                    // 匹配失败。哈希取回读到的字节，与 localFileHashes() 保持一致。
                    fileHashes: await restoredBaselineHashes(remoteHashes),
                    lastSyncAt: now(),
                });
                await recordHistory('restore', manifest.revision);
                // 与空 toApply 分支同理：关 journal、删 rollback 必须等基线推进与历史
                // 都落库之后。否则 state.set() 失败或此处崩溃会让用户失去撤销入口。
                await state.updateJournal(syncId, { status: 'done' });
                await state.deleteRollback(syncId);
                return {
                    status: 'restored',
                    revision: manifest.revision,
                    files: toApply.length,
                    // 从 git 树补登记的历史孤儿文件数（典型是一整棵旧 skills/）。面板报出来，
                    // 用户才知道"那些老技能怎么又回来了"，而不是以为恢复偷偷多写了东西。
                    ...(orphans === undefined || orphans.paths.length === 0
                        ? {}
                        : { orphansRestored: orphans.paths.length }),
                    ...(settingsSkipped.length === 0 ? {} : { settingsSkipped }),
                    ...(installOutcome === undefined ? {} : { installs: installOutcome }),
                    ...(connections.applied === 0 && connections.error === undefined
                        ? {}
                        : { connections }),
                    ...(categories.applied === 0 && categories.failed.length === 0
                        ? {}
                        : { categories }),
                    // 与安装明确分开：面板要讲"重启后这些会自动生效"，而不是让用户从一条跳过说明里
                    // 去推断。
                    ...(settingsSkipped.length === 0
                        ? {}
                        : { settingsPending: settingsSkipped.length, restartRequired: installedThisRun }),
                };
            }
            catch (error) {
                // 回滚是尽力而为：绝不能顶掉引发它的那个失败。以前顶掉了，屏幕上写着"恢复设置
                // 快照失败"，而真正的原因（最初坏掉的那次写入）不见了——这是本插件能产出的最令
                // 人困惑的一条消息。
                let rollbackNote = 'was rolled back';
                try {
                    await rollback(syncId, writer, snapshot, mcp, { report, settleHost, applyConnections, applyDataCategories, now, state });
                }
                catch (rollbackError) {
                    // 说"没有完成"而不是"也失败了"：部分回退给机器留下的是用户必须亲自检查的真实
                    // 状态，把它说成回滚失败，会掩盖到底哪些部分退回去了。
                    rollbackNote = `could not be fully rolled back (${redactError(rollbackError.message)})`;
                }
                await state.updateJournal(syncId, { status: 'rolled-back' }).catch(() => { });
                fail('restore', 'APPLY_FAILED', `restore failed and ${rollbackNote}: ${redactError(error.message)}`, error);
            }
        },
        /**
         * 恢复会改什么，但什么都不改。
         *
         * 恢复是唯一可能覆盖掉一台机器可用配置的动作，而面板曾经一次点击就执行、
         * 用户无从先看影响范围。这里返回 `restore` 将要据以行动的那份计划，
         * 外加它会安装的包，让用户先看、再决定——包括决定不做。
         */
        async preview(decision) {
            guardFeature(currentFlags(), 'restore');
            guardSyncLayers(currentFlags());
            const chosen = decision ?? getDecision();
            const { manifest, entries, policy, applicable, orphans } = await planRemoteRestore(chosen);
            const machineId = await state.ensureMachineId();
            const toApply = writablePaths(applicable, machineId);
            const unresolved = unresolvedConflicts(applicable);
            const conflicts = unresolved.map((item) => item.path);
            // 将要写入的文件，附带各自属于哪个插件，好让面板说"dsh-pet 的设置"而不是一个
            // 仓库路径。
            const writes = toApply.map((item) => {
                const parsed = pluginConfigFrom(item.path, entries[item.path]);
                return {
                    path: item.path,
                    ...(parsed === undefined ? {} : { plugin: parsed.id }),
                };
            });
            // 恢复会下载的包。只是规划：这里既不 fetch 也不安装，所以预览即使被反复打开又
            // 关掉，也不会有任何副作用。
            let installs = [];
            // 恢复会写入的连接，以及因为从未离开另一台机器而需要重新填写的字段。两者都属于
            // 预览要展示的影响面。
            let connections = { count: 0, withheld: [] };
            if (currentFlags()['mcp'] !== false) {
                const raw = entries[MCP_CONNECTIONS_PATH];
                if (raw !== undefined) {
                    const parsed = parseConnections(raw);
                    connections = { count: parsed.connections.length, withheld: parsed.withheld };
                }
            }
            const remoteInventoryRaw = entries[INVENTORY_PATH];
            if (remoteInventoryRaw !== undefined && currentFlags()['plugins'] !== false) {
                const inventoryChoice = chosen[INVENTORY_PATH] ?? chosen.defaultChoice;
                if (inventoryChoice !== 'local') {
                    try {
                        const remote = parseInventory(remoteInventoryRaw);
                        const local = buildInventory(await writer.listInventory(), now());
                        installs = planInstalls(local.entries, remote.entries).installable
                            .map((entry) => entry.name);
                    }
                    catch {
                        // 坏掉的清单由恢复本身来报；读不出清单的预览只是不列包而已。
                        installs = [];
                    }
                }
            }
            return {
                status: 'preview',
                revision: manifest.revision,
                policy,
                writes,
                installs,
                conflicts,
                // 预览里同样给出差异：用户是先看再决定要不要恢复，冲突那几条恰恰是
                // 他唯一需要读内容才能拍板的地方。
                ...(unresolved.length === 0 ? {} : { conflictDetails: await conflictDetails(unresolved, entries) }),
                connections,
                // 从 git 树补登记、不在 manifest 里的历史孤儿文件。它们也在 writes 里，
                // 这里单列一份给面板标"从仓库补回"，免得用户以为恢复凭空多写了文件。
                ...(orphans === undefined || orphans.paths.length === 0
                    ? {}
                    : { orphans: orphans.paths }),
            };
        },
        async resolve(decision) {
            guardFeature(currentFlags(), 'resolve');
            if (decision === undefined || Object.keys(decision).length === 0) {
                fail('resolve', 'NO_DECISION', 'resolve requires a decision map');
            }
            return orchestrator.restore(decision);
        },
        // 撤销一次没有跑完的恢复。
        //
        // journal 停在 "started" 有两种可能：恢复抛错且它自己的回滚也失败了，或 Host 在
        // 恢复途中死掉（断电、崩溃、用户杀了 DSH）。两者都留下半应用的机器，所以都必须
        // 能从面板撤销——这里正是第二种情况的恢复路径，它没有错误处理器可跑。
        async rollbackPending(syncId) {
            const journal = await state.readJournal(syncId);
            if (journal === undefined)
                fail('orchestrator', 'JOURNAL_NOT_FOUND', syncId);
            if (journal.status !== 'started')
                return { status: journal.status };
            const snapshot = await state.readRollback(syncId);
            if (snapshot === undefined)
                fail('orchestrator', 'SNAPSHOT_MISSING', syncId);
            await rollback(syncId, writer, snapshot.payload ?? {}, mcp, { report, settleHost, applyConnections, applyDataCategories, now, state });
            await state.updateJournal(syncId, { status: 'rolled-back' });
            return { status: 'rolled-back' };
        },
        /**
         * 放弃一条排队等插件的配置。
         *
         * 队列原本只有一个出口：插件装上来、配置写进去。但用户完全可能不打算装那个
         * 插件——那这份配置就永远没有落地的机会，队列也因此永远排不空，面板上
         * 「还有 N 条设置没写进去」会一直挂着。这条路径就是那个出口。
         *
         * 删掉即视为用户决定：不做备份、不写历史。它本来就不是"已完成"的东西。
         *
         * @param {string} id 插件配置的 entry id。
         * @returns {Promise<{ status: string, id: string, discarded: boolean }>}
         */
        async discardPendingSetting(id) {
            if (typeof id !== 'string' || id === '')
                fail('action', 'MISSING_PLUGIN_ID', 'discarding a queued setting requires a plugin id');
            if (typeof state.deletePendingSetting !== 'function')
                fail('orchestrator', 'MISSING_PORT', 'state.deletePendingSetting is not available');
            const rows = typeof state.listPendingSettings === 'function' ? await state.listPendingSettings() : [];
            const present = rows.some(([key]) => key === id);
            if (!present)
                return { status: 'pending-discarded', id, discarded: false };
            await state.deletePendingSetting(id);
            return { status: 'pending-discarded', id, discarded: true };
        },
        listPending() {
            return state.listJournals().then((rows) => rows.filter(([, value]) => {
                const record = value;
                return record?.status === 'started';
            }).map(([key]) => key));
        },
        /**
         * 还在排队等插件的配置。
         *
         * 这是「排队」这件事唯一诚实的来源：队列本身就是真相。以前面板显示的是一句
         * 启动时算好、之后再没人更新的字符串，所以插件装好之后那句话还挂在那里，
         * 用户只能靠重启应用才让它消失。
         *
         * 读失败返回空列表而不是抛错：这是状态展示的一部分，不该让整份状态读取失败。
         *
         * @returns {Promise<{ status: string, entries: Array<{ id: string, reason: string|null }> }>}
         */
        async listPendingSettings() {
            if (typeof state.listPendingSettings !== 'function')
                return { status: 'pending-settings', entries: [] };
            try {
                const rows = await state.listPendingSettings();
                const entries = [];
                for (const [id, record] of rows) {
                    if (typeof id !== 'string' || id === '')
                        continue;
                    entries.push({
                        id,
                        reason: typeof record?.reason === 'string' ? record.reason : null,
                    });
                }
                entries.sort((left, right) => left.id.localeCompare(right.id));
                return { status: 'pending-settings', entries };
            }
            catch {
                return { status: 'pending-settings', entries: [] };
            }
        },
        /**
         * 用户关掉冲突弹窗 = 主动放弃这次恢复。
         *
         * 冲突阶段 `restore` 还没写入任何字节，所以这里没有需要回滚的东西；但"放弃"
         * 也是一次失败的恢复，时间线上必须留痕，否则历史里只剩成功的记录，看起来
         * 像这次恢复从来没被打断过。返回一个正常 outcome（不是抛错），让面板能
         * 自己提示"恢复已取消"并把界面收回空闲态。
         *
         * @returns {Promise<{ status: string }>}
         */
        async cancelRestore() {
            await this.recordFailure('restore', 'restore cancelled: user closed the conflict dialog');
            return { status: 'restore-cancelled' };
        },
        /**
         * 把一次失败的动作补进活动历史。
         *
         * 成功路径由各个动作自己在收尾时记；失败是抛异常出去的，只有调用方知道
         * 这次动作没成，所以在动作通道的 catch 里回到这里补一条。没有它，时间线上
         * 只会留下成功的记录，一次失败的推送看起来像从来没跑过。
         *
         * @param {'backup'|'restore'|'snapshot'|'rollback'} kind 操作类型。
         * @param {string} message 失败原因（面板上直接展示，可能含 git 的 stderr）。
         */
        async recordFailure(kind, message) {
            const revision = typeof state.get === 'function' ? state.get().revision : 0;
            // 失败原因会直接展示在面板、还会落库，来源可能是 git stderr、安装器或
            // 连接器详情——一律先脱敏，绝不把带 token 的 URL 或私钥写进历史。
            await recordHistory(kind, Number.isInteger(revision) && revision >= 0 ? revision : 0, false, redactError(message));
        },
        /**
         * 列出活动历史（推送、恢复与快照），最新的在前，条数按面板设置的上限裁剪。
         *
         * @returns {Promise<{ status: string, entries: Array<object> }>}
         */
        async listHistory() {
            if (typeof state.listHistory !== 'function')
                return { status: 'history', entries: [] };
            const entries = await state.listHistory(getHistoryLimit());
            return { status: 'history', entries };
        },
        /**
         * 仓库里的提交记录，最新的在前。
         *
         * 与 `listHistory` 的区别是**数据来源**：那个读本机的活动表，只记得这台机器
         * 自己做过什么；这个直接读 git，所以只要填了仓库地址就能看到别的机器推了什么，
         * 哪怕本机从未同步过。远端页展示的是后者——用户问的是"仓库里有哪些版本"，
         * 而不是"我这台机器记得哪些操作"。
         *
         * 只读：除了 fetch 更新远端引用之外不写任何东西，也不动工作区。
         *
         * @param {number} [limit] 最多几条，缺省按面板的活动上限。
         * @returns {Promise<{ status: string, commits: Array<object> }>}
         */
        async listCommits(limit) {
            const count = Number.isInteger(limit) && limit > 0 ? limit : getHistoryLimit();
            if (transport.url === '')
                return { status: 'commits', commits: [], unconfigured: true };
            if (typeof transport.log !== 'function')
                return { status: 'commits', commits: [], unsupported: true };
            await ensureRepo();
            // 先 fetch：`git log refs/remotes/origin/<branch>` 读的是本地缓存的那份远端引用，
            // 不 fetch 就会一直展示上次同步时看到的旧列表。
            // 但 fetch 失败（断网、临时认证问题）不该让整个列表消失：本地那份缓存仍然
            // 是可读的，展示一份略旧的记录，好过告诉用户"看不到历史"。
            try {
                await transport.fetch();
            }
            catch {
                // 见上：读缓存。
            }
            const raw = await transport.log({ limit: count });
            return { status: 'commits', commits: raw.map(describeCommit) };
        },
        // 应用上一次恢复因为插件尚未加载而够不着的设置。每次 Host 启动调用一次，时机在
        // loader 完成条目组装之后——那时只是在等重启的插件已经就位，配置可以写了。
        // 这也是"排队的设置什么时候落地"的唯一时机：面板不会再提供重载按钮，
        // 因为宿主那条 HMR 路径换不掉持有旧代码的插件，按了也白按。
        //
        // 每个失败都上报，绝不抛出：它在启动时无人值守地运行，仍然缺席的插件不能让插件
        // 加载失败。
        async applyPendingSettings() {
            // 先等 Loader 稳定再写。排队条目的存在理由就是"上次写的时候条目还不在"，
            // 所以任何一次补写都必须发生在 Loader 组装完之后——启动时如此，被
            // plugin-manager/changed 触发时同样如此。少了这一步，补写会在插件还在
            // import 的瞬间跑一遍，拿到 ENTRY_NOT_FOUND，把队列原样留下。
            await settleHost();
            return flushPendingSettings(state, writer);
        },
    };
    return orchestrator;
}
/**
 * 把"上次恢复时插件还没装上"的配置再写一遍。
 *
 * 这类配置的来历：恢复要写的插件配置，其 config entry 可能还没出现在宿主里——
 * 因为插件包刚被装上，代码要等重启才跑起来。这时候丢掉负载就是永久丢数据，
 * 所以先存进 pending_settings，等下一次机会。
 *
 * 机会只有一处：Host 启动后（loader 组装完条目时）。面板不再提供"重新加载插件"
 * 按钮——那条 HMR 路径只换模块，换不掉已经持有旧代码的插件，按下去只会得到一句
 * 假的"已生效"。
 *
 * 抽成模块级函数而不是对象方法，是因为 `restore` 的失败补偿路径也要用它，
 * 而那条路径手里的"编排器"可能只造了一半。
 *
 * 三个刻意的取舍：
 * 1. 空负载直接删掉条目。它不是"等插件装好"，而是没有任何内容可写，
 *    留着只会在每次启动时白跑一趟。
 * 2. 除了 `ENTRY_NOT_FOUND` 之外的错误一律抛出。写失败（权限、格式、宿主拒绝）
 *    是另一类问题，吞掉它会让用户以为配置已经落地。
 * 3. `ENTRY_NOT_FOUND` 时保留记录、不计数为已应用。真正的缺席不该被当成成功。
 *
 * 4. 负载整份都是永不同步的键时删掉条目、记进 `skipped`。留着它没有意义
 *    （再写一百次也还是那些键），但也不能算进 `applied`——"队列排空"不等于
 *    "设置落地了"，用户有权知道这一条跟着走不了。
 *
 * @param {object} state 本地状态，需提供 listPendingSettings/deletePendingSetting。
 * @param {object} writer 写入器，需提供 writePluginConfig。
 * @returns {Promise<{ applied: string[], remained: string[], skipped: string[] }>}
 *   applied 是这次真正写进去的 id，remained 是仍然够不着的 id，skipped 是
 *   写不了任何东西（整份负载都不可同步）的 id。
 */
async function flushPendingSettings(state, writer) {
    if (typeof state.listPendingSettings !== 'function')
        return { applied: [], remained: [], skipped: [] };
    const rows = await state.listPendingSettings();
    const applied = [];
    const remained = [];
    const skipped = [];
    for (const [id, record] of rows) {
        const config = record?.config;
        if (!isRecord(config) || Object.keys(config).length === 0) {
            await state.deletePendingSetting(id);
            continue;
        }
        try {
            const result = await writer.writePluginConfig(id, config);
            await state.deletePendingSetting(id);
            // 整份负载都是永不同步的键：写不进任何东西，也不该永远占着队列。
            // 记为 skipped 而不是 applied——"队列排空"和"设置落地了"不是一回事。
            if (result !== undefined && result.pruned === true)
                skipped.push(id);
            else
                applied.push(id);
        }
        catch (error) {
            if (codeOf(error) !== 'ENTRY_NOT_FOUND')
                throw error;
            // 仍然缺席：把负载留到下次启动而不是丢掉。由恢复装上但还没重启的插件，
            // 在重启前每次启动都会走到这里。
            remained.push(id);
        }
    }
    return { applied, remained, skipped };
}
/**
 * 给可能永不 settle 的宿主调用套一个上限。
 *
 * `pluginManager.setBundleEnabled()` 没有任何超时：某个插件的 fiber 若卡在启动里，
 * 这个 Promise 可能永远不 settle。回滚若死等它，心跳还在跳、面板不报错不解锁，
 * 用户看到的就是"一直正在回滚"。超时后放弃等待、继续下一项。
 *
 * @param {Promise<unknown>} promise 宿主的调用。
 * @param {number} ms 上限毫秒数。
 * @returns {Promise<unknown>} 正常时是原值，超时则为 {@link TIMED_OUT}。
 */
const TIMED_OUT = Symbol('timed-out');
async function withDeadline(promise, ms) {
    let timer;
    const deadline = new Promise((resolve) => {
        timer = setTimeout(() => resolve(TIMED_OUT), ms);
    });
    try {
        return await Promise.race([promise, deadline]);
    }
    finally {
        clearTimeout(timer);
    }
}
/**
 * 应用一份快照里的启用状态：先 bundle 再插件。
 *
 * 写入前先和本机现状对账，只动真正不同的项。快照里存的是"拍快照那一刻的全量清单"
 * （本机实际是 45 个 bundle + 239 个插件），逐项重放等于把整个 profile 的启停全部
 * 重设一遍：宿主里每项都要抢 HMR 锁、再抢 profile/package.json 的文件锁，启用
 * bundle 还会各触发一次 reload。几百项串起来是十几分钟，而进度是按"文件"算的
 * （快照里只有 1 个插件文件），于是面板上永远停在 "(0/1)" —— 用户看到的就是
 * "一直正在回滚，没有任何反应"。对账之后绝大多数情况下要改的是 0 项。
 *
 * 每一项仍各自带上限：某项启用卡住时，超时让它被跳过而不是拖死整次回滚。
 *
 * @param {object} writer DSH writer 端口。
 * @param {unknown} data 快照里的 `enabled` 负载。
 * @param {(step: {total: number, done: number, current: string}) => void} [onStep] 每项完成后回调。
 * @returns {Promise<{applied: number, unchanged: number, skipped: Array<{id: string, kind: string, reason: string}>}>}
 *   实际改动项数、本来就一致的项数、因超时被跳过的项。
 */
async function applyEnabledState(writer, data, onStep = undefined) {
    if (!isRecord(data))
        fail('restore', 'INVALID_ENABLED_STATE', 'enabled state must be an object');
    const bundles = (data.bundles ?? []).filter((item) => typeof item?.name === 'string');
    const plugins = (data.plugins ?? []).filter((item) => typeof item?.id === 'string');
    // 读不到现状时（宿主没暴露 pluginManager）退回逐项重放：慢，但至少是对的。
    let current;
    try {
        current = await writer.listEnabledState();
    }
    catch {
        current = undefined;
    }
    const bundleNow = new Map();
    const pluginNow = new Map();
    if (isRecord(current)) {
        for (const item of current.bundles ?? []) {
            if (typeof item?.name === 'string')
                bundleNow.set(item.name, item.enabled === true);
        }
        for (const item of current.plugins ?? []) {
            if (typeof item?.id === 'string')
                pluginNow.set(item.id, item.enabled === true);
        }
    }
    // 快照里没有、本机却有的项不在 `bundles`/`plugins` 里，不会被关掉：回滚只负责
    // 把快照记下的东西放回去，删掉用户后来新装的东西不属于它的职责。
    const changedBundles = bundles.filter((item) => bundleNow.get(item.name) !== (item.enabled === true));
    const changedPlugins = plugins.filter((item) => pluginNow.get(item.id) !== (item.enabled === true));
    const total = changedBundles.length + changedPlugins.length;
    const skipped = [];
    let done = 0;
    const step = (label) => {
        done += 1;
        if (typeof onStep === 'function')
            onStep({ total, done, current: label });
    };
    // 先把"一共要改几项"报上去，再动第一项。否则第一项动辄几十秒，面板这段时间
    // 只有一个不知道该除以几的进度行。
    if (typeof onStep === 'function')
        onStep({ total, done: 0 });
    for (const item of changedBundles) {
        const outcome = await withDeadline(writer.enableBundle(item.name, item.enabled === true), ENABLE_TIMEOUT_MS);
        if (outcome === TIMED_OUT)
            skipped.push({ id: item.name, kind: 'bundle', reason: 'enabling timed out' });
        // 上报的是插件名本身，不带 "bundle:" 前缀：这一行是给用户看的，
        // 不是给日志看的，中英混排的前缀只会在面板里制造噪音。
        step(item.name);
    }
    for (const item of changedPlugins) {
        const outcome = await withDeadline(writer.enablePlugin(item.id, item.enabled === true), ENABLE_TIMEOUT_MS);
        if (outcome === TIMED_OUT)
            skipped.push({ id: item.id, kind: 'plugin', reason: 'enabling timed out' });
        step(item.id);
    }
    return {
        applied: total - skipped.length,
        unchanged: bundles.length + plugins.length - total,
        skipped,
    };
}
/**
 * 统一的回退执行器：把机器退回到一份已知的设置状态。
 *
 * 「恢复失败后的补偿」与「用户主动回滚到某份快照」是同一件事，以前却有两份实现：
 * `rollback()` 只会写配置和卸包，`restoreSnapshot()` 自己内联了启用状态、写配置、
 * 写文件、连接与数据类。于是快照回滚这边有相位上报、逐项超时、启用状态差异对账，
 * 补偿回滚那边一样都没有——同一个 bug 要修两遍，而只修了一边时两边行为还不一致
 * （用户看到的正是这个：恢复失败能退干净，快照回滚却会卡住）。
 *
 * 现在两边都只描述"要退回到什么"，执行全部交给这里。
 *
 * 执行顺序不可调换：
 * 1. 启用状态整批打完，再等 Loader 稳定 —— 否则下一次写配置手里拿的是被 reload
 *    换掉的旧 entry，宿主会抛 `Configuration entry is no longer available`。
 * 2. 写插件配置 —— 唯一不可逆的部分，失败按 `tolerate` 决定中止还是记账。
 * 3. 写工作区文件 —— 纯本地内容，没有宿主参与，最不容易失败，放最后。
 * 4. 连接集与数据类 —— 住在工作区之外，失败不影响"设置已退回"这个结论。
 * 5. 卸包 —— 只对本次恢复装上的包生效，管理器可以合法拒绝，所以放在所有写入之后：
 *    先卸包会让后面要写的配置失去目标。
 *
 * @param {object} plan 回退计划，见下方各字段。
 * @param {Array<{path: string, data: unknown}>} [plan.enabled] 启用状态任务，按快照文件分组；空表示不动。
 * @param {Array<{id: string, config: object}>} [plan.configs] 要写回去的插件配置。
 * @param {Array<{path: string, data: unknown}>} [plan.files] 要写回工作区的条目；空表示不写。
 * @param {string[]} [plan.remove] 要卸载的包名。
 * @param {Record<string, unknown>} [plan.entries] 连档与数据类的原始负载（按路径索引）。
 * @param {boolean} [plan.applyCategories] 是否应用连接集与数据类。
 * @param {boolean} [plan.queueMissing] 目标插件不在本机时，把配置排队等它装上。
 * @param {boolean} [plan.tolerate] true 表示尽力而为（收集失败后继续），false 表示失败即抛。
 * @param {object} ports 宿主端口：`{ writer, mcp, state, report, settleHost }`。
 * @returns {Promise<{configsWritten: number, configsTotal: number, enabledApplied: number,
 *   settingsSkipped: Array<object>, enableSkipped: Array<object>, connections: object,
 *   categories: object, failures: string[]}>} 真实发生的改动与失败清单。
 */
async function revertTo(plan, ports) {
    const { writer, mcp, state } = ports;
    // 补偿回滚是故障路径上的最后一道网，它多半是在"上面已经炸了"的时候被调用的：
    // 这里绝不能再因为少传一个上报函数而把自己也炸掉，否则真正的失败原因会被顶掉。
    const report = typeof ports.report === 'function' ? ports.report : () => { };
    const settleHost = typeof ports.settleHost === 'function' ? ports.settleHost : async () => { };
    // 连接集与数据类的应用住在 orchestrator 闭包里（要用到 mcp / dataPorts / flags），
    // 所以由调用方通过 ports 传进来，而不是在这里重新拼一遍。
    const applyConnections = typeof ports.applyConnections === 'function'
        ? ports.applyConnections
        : async () => ({ applied: 0, skipped: 0, withheld: [] });
    const applyDataCategories = typeof ports.applyDataCategories === 'function'
        ? ports.applyDataCategories
        : async () => ({ applied: 0, failed: [] });
    const now = typeof ports.now === 'function' ? ports.now : () => new Date().toISOString();
    const tolerate = plan.tolerate === true;
    // 尽力而为模式（补偿回滚）要把每个失败都收集起来：旧版本在第一次设置失败时就停下，
    // 结果回滚报了一个配置错误，却把下载的包全都留在机器上——正是用户眼中的"根本没回滚"。
    const failures = [];
    const settingsSkipped = [];
    const enableSkipped = [];
    let enabledApplied = 0;

    // ── 第一段：启用状态 ────────────────────────────────────────────────
    const enabled = plan.enabled ?? [];
    if (enabled.length > 0) {
        // 计数用「真正要改的项」，不是快照文件的个数。快照里那一个 plugins 文件装着
        // 整份启用清单（这台机器上 284 项），按文件报数会显示成恒定的 0/1，看起来
        // 像什么都没发生。逐文件的空转上报由 applyEnabledState 的 onStep 覆盖。
        report('enabling', { total: 0, done: 0 });
        for (const task of enabled) {
            // 逐文件上报"正在处理哪个快照文件"，单项内部的细粒度步数由 onStep 推上来。
            report('enabling', { total: 0, done: 0, current: task.path });
            try {
                const outcome = await applyEnabledState(writer, task.data, (step) => {
                    report('enabling', { total: step.total, done: step.done, current: step.current });
                });
                enabledApplied += outcome.applied;
                for (const skipped of outcome.skipped)
                    enableSkipped.push(skipped);
            }
            catch (error) {
                if (!tolerate)
                    throw error;
                failures.push(`enablement for ${task.path}: ${redactError(error?.message ?? error)}`);
            }
        }
        // 启用会重载 Loader。等它稳定再往下走，否则紧接着的写配置会拿着启用前取到的 entry。
        // 这一段最长 60 秒，必须报：沉默的段落会被面板读成"卡死了"。
        await settleHost((elapsedMs) => {
            report('settling', { done: Math.floor(elapsedMs / 1000) });
        });
    }

    // ── 第二段：插件配置 ────────────────────────────────────────────────
    const configs = (plan.configs ?? []).filter((item) => typeof item?.id === 'string' && isRecord(item.config));
    const configsTotal = configs.length;
    let configsWritten = 0;
    // 写入被执行了、但值本来就已经是快照里的那个：不是"没做到"，也不能算成"改了"。
    // 面板要能区分「回滚了 N 项」与「本来就一致」，否则两种情形都只能说"成功"。
    let configsUnchanged = 0;
    if (configsTotal > 0) {
        report('writing', { total: configsTotal, done: 0 });
    }
    let written = 0;
    for (const item of configs) {
        report('writing', { total: configsTotal, done: written, current: item.id });
        try {
            const result = await writer.writePluginConfig(item.id, item.config);
            // 负载被剥空时 writer 返回 written: 0 —— 那不算写成功。返回体要报真实
            // 写入数，否则"全部被跳过"和"全部写成功"在面板上一模一样。
            if (result !== undefined && result.written > 0)
                configsWritten += 1;
            else if (result !== undefined && result.unchanged === true)
                configsUnchanged += 1;
            else if (result !== undefined && result.pruned === true)
                // 整份负载都是永不同步的键（缓存、账号 id、本机路径）。不写是对的，
                // 但用户得知道"这条设置没跟着走"，否则他会以为同步成功、机器上却空着。
                settingsSkipped.push({ id: item.id, reason: 'nothing in this setting can travel between machines' });
        }
        catch (error) {
            if (codeOf(error) !== 'ENTRY_NOT_FOUND') {
                if (!tolerate)
                    throw error;
                failures.push(`settings for ${item.id}: ${redactError(error?.message ?? error)}`);
            }
            else if (plan.queueMissing === true) {
                // 目标插件不在本机（换机器回滚的常态）。配置不丢，排队等它装上。
                // `missingReason` 让调用方覆盖文案：刚装完包但还没重启，和"这台机器
                // 从来没有这个插件"表现相同，但对用户意味着完全不同的下一步。
                const reason = typeof plan.missingReason === 'string'
                    ? plan.missingReason
                    : 'plugin is not installed on this machine';
                settingsSkipped.push({ id: item.id, reason });
                await state.putPendingSetting(item.id, {
                    config: item.config,
                    reason,
                    queuedAt: now(),
                    revision: typeof plan.queueMissingRevision === 'number'
                        ? plan.queueMissingRevision
                        : state.get().revision,
                });
            }
            else {
                // 补偿回滚的常态：包已经卸了，配置自然写不回去。这不是失败。
                settingsSkipped.push({ id: item.id, reason: 'plugin is not installed on this machine' });
            }
        }
        written += 1;
        report('writing', { total: configsTotal, done: written });
    }

    // ── 第二段之后：清空快照里没有的本机配置 ────────────────────────────
    //
    // 写配置是合并语义，所以上面那一段只会把值改回去，永远不会让一个"快照里
    // 根本没有"的配置消失。回滚要的是"回到那一刻"：那一刻不存在的设置就该没有。
    // 少了这一段，回滚只做了一半——旧值回来了，后加的却一直留着；更糟的是基线
    // 里还记着它们，下一次恢复会把"本机有、仓库也有、值还不同"读成本机有意改动，
    // 判成保留本机、永不写回（用户报的"回滚完再恢复只剩 2 项"）。
    const toClear = (plan.clear ?? []).filter((id) => typeof id === 'string' && id !== '' && id !== PLUGIN_ID);
    let configsCleared = 0;
    const clearedIds = [];
    if (toClear.length > 0 && typeof writer.clearPluginConfig === 'function') {
        const clearTotal = configsTotal + toClear.length;
        for (const id of toClear) {
            report('writing', { total: clearTotal, done: written, current: id });
            try {
                const result = await writer.clearPluginConfig(id);
                // 本来就没有覆盖、或本机没这个插件：都不是"清掉了什么"。
                if (result !== undefined && result.cleared > 0) {
                    configsCleared += 1;
                    clearedIds.push(id);
                }
            }
            catch (error) {
                if (!tolerate)
                    throw error;
                failures.push(`settings for ${id}: ${redactError(error?.message ?? error)}`);
            }
            written += 1;
            report('writing', { total: clearTotal, done: written });
        }
    }

    // ── 第三段：工作区文件 ──────────────────────────────────────────────
    for (const item of plan.files ?? []) {
        // 文本类文件（技能、预设、全局指令）必须原样落盘。`normalizeJson()` 会给
        // 整份 Markdown 加引号并把换行转义成 `\n`，写回工作区的就是一段坏掉的文本。
        const text = isTextPath(item.path) ? item.data : normalizeJson(item.data);
        await state.writeFile(item.path, typeof text === 'string' ? text : normalizeJson(text));
    }

    // ── 第四段：连接集与数据类 ──────────────────────────────────────────
    let connections = { applied: 0, skipped: 0, withheld: [] };
    let categories = { applied: 0, failed: [] };
    if (plan.applyCategories === true && isRecord(plan.entries)) {
        connections = await applyConnections(plan.entries);
        categories = await applyDataCategories(plan.entries);
    }

    // ── 第五段：连接记录的直接写回 ──────────────────────────────────────
    // 补偿回滚走这条：连接住在工作区之外，恢复是按 key **替换**，所以回滚把快照原样
    // 写回。失败恢复新增的键不在快照里，因而被删除——把它们留下会报成功而机器上仍
    // 带着它原本没有的服务器。
    const mcpPort = plan.mcpPort ?? mcp;
    if (mcpPort !== undefined && Array.isArray(plan.connections) && plan.connectionsStored === true) {
        try {
            const records = plan.connections
                .filter((item) => isRecord(item) && typeof item.key === 'string' && isRecord(item.record))
                .map((item) => [item.key, item.record]);
            await mcpPort.write(records);
        }
        catch (error) {
            failures.push(`mcp connections: ${redactError(error?.message ?? error)}`);
        }
    }

    // ── 第六段：卸包 ────────────────────────────────────────────────────
    // 本次恢复装上的包要重新移除，这样"已回滚"描述的是机器而不只是配置文件。管理器
    // 可以合法地拒绝（不可移除、行仍在使用、需要重启），这些原因会被收集起来而不是
    // 压成一句话。
    const removed = [];
    for (const name of plan.remove ?? []) {
        if (typeof name !== 'string' || name === '' || typeof writer.removeBundle !== 'function')
            continue;
        try {
            await writer.removeBundle(name);
            removed.push(name);
        }
        catch (error) {
            failures.push(`package ${name}: ${redactError(error?.message ?? error)}`);
        }
    }

    return {
        configsWritten,
        configsUnchanged,
        configsTotal,
        configsCleared,
        clearedIds,
        enabledApplied,
        settingsSkipped,
        enableSkipped,
        removed,
        connections,
        categories,
        failures,
    };
}
/**
 * 恢复前读一份「哪些插件开着」的清单，供补偿回滚把开关放回原位。
 *
 * 快照的其余部分（配置值、装上的包、MCP 连接）本来就在捕获之列，唯独启用状态一直
 * 没有：于是恢复在改完开关、写配置写到一半被杀时，journal 能撤销配置和包，却把
 * 开关留在了恢复后的样子——"已回滚"在面板上成立、在机器上不成立。
 *
 * 读不到（宿主没暴露 pluginManager）就返回 undefined，让回滚保持原来的行为，绝不让
 * 一次读取失败变成恢复执行不了的借口。
 *
 * @param {object} writer DSH writer 端口。
 * @returns {Promise<{bundles: Array<{name: string, enabled: boolean}>,
 *   plugins: Array<{id: string, enabled: boolean}>} | undefined>} 可交给
 *   {@link applyEnabledState} 原样重放的负载。
 */
async function captureEnabledState(writer) {
    try {
        const state = await writer.listEnabledState();
        if (!isRecord(state))
            return undefined;
        const bundles = (state.bundles ?? [])
            .filter((item) => typeof item?.name === 'string')
            .map((item) => ({ name: item.name, enabled: item.enabled === true }));
        const plugins = (state.plugins ?? [])
            .filter((item) => typeof item?.id === 'string')
            .map((item) => ({ id: item.id, enabled: item.enabled === true }));
        return { bundles, plugins };
    }
    catch {
        return undefined;
    }
}
/**
 * 把快照里记的启用状态包装成 {@link revertTo} 要的「任务」列表。
 *
 * 快照回滚那边是从仓库里的 plugins 文件读出负载，所以天然有路径；补偿回滚没有文件，
 * 只有一个内存对象。这里统一成同一个形状，让两条路径走同一段执行器——`path` 只用于
 * 进度上报里"正在处理哪一份清单"。
 *
 * @param {unknown} captured {@link captureEnabledState} 存下的负载。
 * @returns {Array<{path: string, data: unknown}>} 空数组表示"没有可还原的开关"。
 */
function enabledTasksFromSnapshot(captured) {
    if (!isRecord(captured))
        return [];
    const bundles = Array.isArray(captured.bundles) ? captured.bundles : [];
    const plugins = Array.isArray(captured.plugins) ? captured.plugins : [];
    if (bundles.length === 0 && plugins.length === 0)
        return [];
    return [{ path: 'enabled-state', data: { bundles, plugins } }];
}
/**
 * 恢复失败后的补偿回滚：把这次恢复动过的东西退回去。
 *
 * 现在它只是 {@link revertTo} 的一层计划构造——「退回到某个状态」的实现只有一份，
 * 快照回滚与补偿回滚共用，因此两者不会各自演化出不同行为。
 *
 * @param {string} syncId 同步 id，只用于错误信息。
 * @param {object} writer DSH writer 端口。
 * @param {object} snapshot 恢复前捕获的快照（`{plugins, installed, connections, enabled}`）。
 * @param {object} [mcpPort] MCP 连接端口。
 */
async function rollback(syncId, writer, snapshot, mcpPort = undefined, ports = {}) {
    // 只给外来插件配置做快照，因为只写它们。写入是合并语义，所以回滚能把捕获到的每个
    // 键放回去，却无法删掉失败恢复在插件原本没有的地方新增的键。这个限制被接受而不是
    // 绕开：删键意味着整份覆写插件配置，而那正是让恢复变得危险的"全部替换"行为。
    const plugins = isRecord(snapshot?.plugins) ? snapshot.plugins : {};
    const outcome = await revertTo({
        configs: Object.entries(plugins)
            .filter(([, config]) => isRecord(config))
            .map(([id, config]) => ({ id, config })),
        remove: Array.isArray(snapshot?.installed) ? snapshot.installed : [],
        // 启用状态由恢复开始前读到的清单原样重放。`applyEnabledState` 自己会先比一遍
        // 现状、只改不一致的项，所以这里不需要再判断"变没变"。
        //
        // 旧版本写下的 rollback 快照没有这个字段（那是"恢复途中还不会记录开关"的年代）。
        // 此时退回空数组：什么都没记下来，就没资格去关用户的插件——宁可少还原一项，
        // 也不能把用户自己打开的开关当成"恢复带来的"关掉。
        enabled: enabledTasksFromSnapshot(snapshot?.enabled),
        connections: snapshot?.connections,
        connectionsStored: snapshot?.connectionsStored === true,
        applyCategories: false,
        tolerate: true,
    }, { ...ports, writer, mcp: mcpPort });
    if (outcome.failures.length > 0) {
        fail('rollback', 'INCOMPLETE', `rollback did not finish (${syncId}): ${outcome.failures.join('; ')}`);
    }
    // 文件快照住在工作区里；回滚表只存配置快照（写 DSH 才是不可逆的部分）。本机文件
    // 由下次成功恢复依据基线哈希还原。
}
