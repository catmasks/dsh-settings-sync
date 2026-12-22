/**
 * 文件形态数据的采集与写回端口。
 *
 * 前三类（settings / plugins / mcp）由 dsh-writer 与 mcp-store 负责，处理的是 DSH
 * 自己的配置单元。这里补的是另外几类"文件形态"的数据：提示词、技能、Agent 预设、
 * 全局指令、UI 偏好，以及白名单列出的插件私有配置文件（如 dsh-pet 的
 * main-config.jsonc）。它们要么直接躺在 DSH_HOME 的目录里，要么经 settings 服务暴露。
 *
 * 插件私有配置可能夹带密钥/本机绝对路径，采集时会按敏感键清洗后再入库，绝不把
 * 凭据搬到另一台机器；被剥掉的键直接静默丢弃，不写进仓库文件。
 *
 * 原则：
 * - 每个方法都是尽力而为。读不到（目录不存在、服务没接上）就返回 undefined，绝不
 *   伪造空文件，也不抛错阻断备份。
 * - 磁盘路径全部以 homeDir 为根做越界校验；仓库相对路径逐个校验，防止恶意仓库用
 *   `skills/../../x` 把文件写到 DSH_HOME 外面。
 * - 恢复写回先建目录再写文件。单个文件失败不影响其它文件。
 */
import { isAbsolute, join, relative, sep } from 'node:path';
import { writeFileAtomic, writeFileEnsuringDir } from '../core/atomic-write.js';
import { validateData, validateText, sizeText } from '../core/manifest.js';
import { fail, isSyncError } from '../core/errors.js';
import { AGENT_INSTRUCTIONS_PATH, DEFAULT_PLUGIN_DATA_PATHS, DENYLIST_KEY_RE, MAX_FILE_BYTES, MAX_TOTAL_BYTES, NON_SYNCED_KEYS, PATH_VALUE_RE, PLUGIN_DATA_PREFIX } from '../core/constants.js';

// 这里以前各写了一份 512 KB / 4 MB 的本地副本，而校验侧按 16 KB 卡字符串，
// 两份上限各说各话，于是采集放行、校验拒绝。上限只能有一处定义。
const MAX_DEPTH = 12;
/**
 * 技能/预设目录里不跨机同步的垃圾目录。
 * 递归时会直接跳过它们，避免 node_modules/.git 把额度吃光、把备份拖慢。
 */
const JUNK_DIRS = new Set(['.git', 'node_modules', '.cache', '__pycache__', '.venv', 'dist', 'build']);
/**
 * 明显是二进制的扩展名。文本文件通道按 utf8 原文存取，二进制硬塞进来只会变成
 * 替换字符——一份坏掉的资产比缺一份资产更糟（静默损坏），所以这里直接排除。
 */
const BINARY_EXT = new Set([
    '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp', '.svgz',
    '.pdf', '.zip', '.gz', '.tar', '.7z', '.rar',
    '.woff', '.woff2', '.ttf', '.eot', '.otf',
    '.mp3', '.mp4', '.wav', '.webm', '.wasm',
    '.exe', '.dll', '.so', '.dylib', '.bin', '.pyc', '.class',
    '.db', '.sqlite', '.sqlite3', '.lock',
]);
/**
 * 技能/预设目录里该文件是否值得同步。
 * 用"排除垃圾"而非"枚举 .md/.json"：技能包会不断引入新的配套文件类型，
 * 白名单漏掉一种就又是一次静默丢数据。
 */
function isSyncableFile(rel) {
    const segments = rel.split('/');
    const name = segments[segments.length - 1];
    // 隐藏文件（.gitignore、.DS_Store 之类）是仓库/系统产物，不是技能资产。
    if (name.startsWith('.'))
        return false;
    const dot = name.lastIndexOf('.');
    if (dot > 0 && BINARY_EXT.has(name.slice(dot).toLowerCase()))
        return false;
    return true;
}
/** 与参考插件一致的 UI namespace 前缀（大小写不敏感）。 */
const UI_NAMESPACE_PREFIXES = [
    'pet', 'dsh-better-sidebar', 'remote-web-ui', 'ui-onboarding',
    'dsh-client-ui', 'skin', 'theme', 'layout', 'sidebar', 'appearance',
];
function isUiNamespace(name) {
    const lower = String(name).toLowerCase();
    return UI_NAMESPACE_PREFIXES.some((p) => lower === p || lower.startsWith(`${p}-`) || lower.startsWith(`${p}.`));
}
/** 目标是否严格位于 root 之内（不是 root 本身，也不能往上跳）。 */
function inside(root, target) {
    const rel = relative(root, target);
    return rel !== '' && !rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel);
}
/** 仓库相对路径是否安全：非空、无绝对路径、无反斜杠、无 `.`/`..`/空段。 */
function safeRel(rel) {
    if (typeof rel !== 'string' || rel === '' || isAbsolute(rel) || rel.includes('\\'))
        return false;
    return !rel.split('/').some((seg) => seg === '' || seg === '.' || seg === '..');
}

/* ------------------------------------------------------------------ *
 * 插件私有配置（白名单）
 * ------------------------------------------------------------------ */
/**
 * 去掉 JSONC 里的注释，得到可 JSON.parse 的文本。
 *
 * 只处理 `//` 行注释与 `/* *\/` 块注释，且跳过字符串字面量——字符串里的 `//`
 * （例如 dsh-pet 的语音 endpoint "http://..."）绝不能被当成注释删掉。
 */
function stripJsonComments(text) {
    let out = '';
    let inString = false;
    let escaped = false;
    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        const next = text[i + 1];
        if (inString) {
            out += ch;
            if (escaped)
                escaped = false;
            else if (ch === '\\')
                escaped = true;
            else if (ch === '"')
                inString = false;
            continue;
        }
        if (ch === '"') {
            inString = true;
            out += ch;
            continue;
        }
        if (ch === '/' && next === '/') {
            i += 1;
            while (i < text.length && text[i] !== '\n')
                i += 1;
            out += '\n';
            continue;
        }
        if (ch === '/' && next === '*') {
            i += 2;
            while (i < text.length && !(text[i] === '*' && text[i + 1] === '/'))
                i += 1;
            i += 1; // 跳过收尾的 '/'
            continue;
        }
        out += ch;
    }
    return out;
}
/** 键名命中即不跨机搬运：密钥类、原型污染键。 */
function isPrivateConfigKey(key) {
    return DENYLIST_KEY_RE.test(key)
        || key === '__jsExpr' || key === '__proto__' || key === 'constructor' || key === 'prototype';
}
/** 值形如绝对路径或以 `!!js` 开头时不跨机搬运。 */
function isPrivateConfigValue(value) {
    return typeof value === 'string'
        && (PATH_VALUE_RE.test(value) || value.trimStart().startsWith('!!js'));
}
/**
 * 深合并：仓库没带的键（含嵌套键）保持本机原样。
 *
 * 恢复插件私有配置时必须用合并而不是整文件覆盖：备份已经把 token、绝对路径等
 * 敏感键剥掉了，整文件覆盖会把这些本机独有的键一并删掉，用户下次打开 dsh-pet
 * 就丢了凭据。数组按整体替换（配置项里的数组通常按位置校验，逐项合并没意义）。
 */
function deepMergeLocal(base, patch) {
    const result = { ...(base !== null && typeof base === 'object' && !Array.isArray(base) ? base : {}) };
    for (const [key, value] of Object.entries(patch)) {
        result[key] = value !== null && typeof value === 'object' && !Array.isArray(value)
            && result[key] !== null && typeof result[key] === 'object' && !Array.isArray(result[key])
            ? deepMergeLocal(result[key], value)
            : value;
    }
    return result;
}
/**
 * 解析 JSONC 文本；非法或不存在的文本返回 undefined（恢复侧据此跳过该文件）。
 */
function parseJsonc(text) {
    if (typeof text !== 'string')
        return undefined;
    try {
        const parsed = JSON.parse(stripJsonComments(text));
        return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : undefined;
    }
    catch {
        return undefined;
    }
}
/**
 * 递归清洗插件私有配置。与 dsh-writer 的 sanitizeForeign 同一原则：
 * 安全类剪除（密钥/路径/可执行）与缓存/身份类一律静默丢弃；
 * 容器被扣空就不再保留（避免把残骸搬到另一台机器上触发 schema 失败）。
 * @returns {unknown} 清洗后的值；整块被扣空时返回 undefined。
 */
function cleanPrivateConfig(value) {
    if (value === null || typeof value !== 'object')
        return value;
    if (Array.isArray(value)) {
        const items = [];
        for (const item of value) {
            const cleaned = cleanPrivateConfig(item);
            if (cleaned !== undefined)
                items.push(cleaned);
        }
        return items.length > 0 ? items : undefined;
    }
    const result = {};
    let kept = 0;
    for (const [key, child] of Object.entries(value)) {
        if (NON_SYNCED_KEYS.includes(key))
            continue;
        if (isPrivateConfigKey(key) || isPrivateConfigValue(child))
            continue;
        const cleaned = cleanPrivateConfig(child);
        if (cleaned !== undefined) {
            result[key] = cleaned;
            kept += 1;
        }
    }
    return kept > 0 ? result : undefined;
}

/**
 * 递归收集一个目录下符合要求的文件。
 *
 * 总量额度是**硬闸**，不是软预算：一旦某个文件会把总量顶过额度，整次采集直接
 * 失败，而不是"收满为止、后面的悄悄丢掉"。
 *
 * 为什么不能截断：备份的价值在于"仓库里就是这台机器的完整现状"。悄悄少收几个
 * 技能，备份仍然报成功，用户要到另一台机器恢复之后才发现技能不全——那时原始
 * 数据可能已经被覆盖了。宁可当场失败，让用户去调大额度或删掉大文件。
 *
 * @returns {Promise<Record<string,string>>} 仓库相对路径 -> 文本。
 */
async function collectTree(fs, root, subDir, prefix, accept, maxTotalBytes = MAX_TOTAL_BYTES) {
    const out = {};
    const base = join(root, subDir);
    // 总量额度按设置页传入；越界值由调用方夹过，这里再兜一层防止 NaN 让比较永远为假。
    const cap = Number.isFinite(maxTotalBytes) && maxTotalBytes > 0 ? maxTotalBytes : MAX_TOTAL_BYTES;
    let total = 0;
    async function walk(dir, relDir, depth) {
        if (depth > MAX_DEPTH)
            return;
        let entries;
        try {
            entries = await fs.readdir(dir, { withFileTypes: true });
        }
        catch {
            return; // 目录不存在或读不到：当它为空。
        }
        for (const entry of entries) {
            if (entry.isSymbolicLink())
                continue;
            const rel = relDir === '' ? entry.name : `${relDir}/${entry.name}`;
            const full = join(dir, entry.name);
            if (!inside(base, full))
                continue;
            if (entry.isDirectory()) {
                if (JUNK_DIRS.has(entry.name))
                    continue;
                await walk(full, rel, depth + 1);
            }
            else if (entry.isFile() && accept(rel) && isSyncableFile(rel)) {
                try {
                    const text = await fs.readFile(full, 'utf8');
                    const bytes = Buffer.byteLength(text, 'utf8');
                    if (bytes > MAX_FILE_BYTES)
                        continue;
                    // 额度是硬闸：这一份收下就超了，整次备份失败，绝不静默少收。
                    // 单个文件已经在上面的 MAX_FILE_BYTES 里单独报错过，这里管的是总量。
                    if (total + bytes > cap) {
                        fail('data', 'TOO_LARGE', `${prefix}${rel} (${sizeText(total + bytes)} > ${sizeText(cap)})`);
                    }
                    total += bytes;
                    out[`${prefix}${rel}`] = text;
                }
                catch (error) {
                    // 读失败仍然只影响这一个文件；但额度越界必须冒泡出去，
                    // 它是"这次备份不完整"的判定，不是一次偶发的 I/O 抖动。
                    if (isSyncError(error))
                        throw error;
                }
            }
        }
    }
    await walk(base, '', 0);
    return out;
}

/** 把一批仓库文件写回某个磁盘目录；返回实际写入数量。 */
async function applyTree(fs, root, subDir, prefix, entries) {
    const base = join(root, subDir);
    let written = 0;
    for (const [path, text] of Object.entries(entries)) {
        if (!path.startsWith(prefix))
            continue;
        const rel = path.slice(prefix.length);
        if (!safeRel(rel))
            continue;
        // 技能与预设是文件原文，按文件上限校验（与采集 side 同一个数），
        // 不能用配置字段那套 16 KB 的字符串上限。
        validateText(text, path);
        const full = join(base, ...rel.split('/'));
        if (!inside(base, full))
            continue;
        await writeFileEnsuringDir(fs, full, text);
        written += 1;
    }
    return written;
}

/**
 * 构造五类数据的采集/写回端口。
 *
 * @param {{ fs: object, homeDir: string, settings?: object, patchPath?: string,
 *   getMaxTotalBytes?: () => number }} deps
 */
export function createDataCollectors({ fs, homeDir, settings = undefined, patchPath = undefined, getMaxTotalBytes = undefined, pluginDataPaths = DEFAULT_PLUGIN_DATA_PATHS }) {
    const nonEmpty = (out) => (Object.keys(out).length > 0 ? out : undefined);
    // 每次采集时现取额度：设置页改完值会重建 orchestrator 与端口，惰性取也能
    // 照顾到"同一实例内额度被改写"的测试与调用方。
    const limit = () => (typeof getMaxTotalBytes === 'function' ? getMaxTotalBytes() : MAX_TOTAL_BYTES);
    /**
     * 采集一整棵目录，并区分"这台机器上没有这个目录"与"目录在、但里面空了"。
     *
     * 两者对同步的意义完全相反：前者说明这台机器根本不用这个模块，对仓库里的旧数据
     * 没有发言权；后者是用户真的把内容清空了，仓库必须跟着清空。都返回 undefined
     * 会让"删光所有技能"永远同步不出去。
     */
    async function readTree(subDir, prefix) {
        const dir = join(homeDir, subDir);
        let exists = false;
        if (typeof fs.stat === 'function') {
            try {
                await fs.stat(dir);
                exists = true;
            }
            catch {
                exists = false;
            }
        }
        else if (typeof fs.readdir === 'function') {
            // 没有 stat 的 Host 只能用"能不能列出目录"来判断。
            try {
                await fs.readdir(dir);
                exists = true;
            }
            catch {
                exists = false;
            }
        }
        const out = await collectTree(fs, homeDir, subDir, prefix, () => true, limit());
        return exists ? out : nonEmpty(out);
    }

    async function readSkills() {
        // 收整个技能目录的文本文件，不只是 SKILL.md：qiaomu-design 的预览脚本
        // （scripts/*.mjs）、manifest.json、design 系统参考里的 jsonl 都是技能的一部分，
        // 只收 md 会让同步过去的技能变成跑不起来的空壳。
        return readTree('skills', 'skills/');
    }
    async function readAgentPresets() {
        // 预设同样可能带配套的资源/配置，不再限制扩展名。
        return readTree('.agent-presets', 'agent-presets/');
    }
    async function readAgentInstructions() {
        try {
            const text = await fs.readFile(join(homeDir, 'AGENTS.md'), 'utf8');
            if (Buffer.byteLength(text, 'utf8') > MAX_FILE_BYTES)
                return undefined;
            return { [AGENT_INSTRUCTIONS_PATH]: text };
        }
        catch {
            return undefined;
        }
    }
    /**
     * 读取全部 settings namespace 的描述。
     *
     * DSH 0.2.x 暴露 `describeAll()`；0.3.0 起这个方法被移除，改为 `describe(options)`
     * 一次返回所有条目（两者都返回 `[{ ns, value, revision, ... }]`）。engines.dsh 仍
     * 覆盖两个大版本，所以这里按可用性择一，绝不假设只有一个 API 存在。
     */
    async function describeAllNamespaces() {
        if (settings === undefined)
            return undefined;
        if (typeof settings.describeAll === 'function')
            return settings.describeAll({ redactSecrets: true });
        if (typeof settings.describe === 'function')
            return settings.describe({ redactSecrets: true });
        return undefined;
    }
    async function readUiNamespaces() {
        try {
            const all = await describeAllNamespaces();
            if (all === undefined)
                return undefined;
            const namespaces = {};
            for (const row of all ?? []) {
                const ns = String(row?.ns ?? '');
                if (ns === '' || !isUiNamespace(ns))
                    continue;
                namespaces[ns] = { value: row.value ?? null, revision: row.revision ?? 0 };
            }
            if (Object.keys(namespaces).length === 0)
                return undefined;
            return { 'ui/namespaces.json': JSON.stringify({ version: 1, namespaces }, null, 2) };
        }
        catch {
            return undefined;
        }
    }
    async function readPrompts() {
        if (typeof patchPath !== 'string' || patchPath === '')
            return undefined;
        try {
            const text = await fs.readFile(patchPath, 'utf8');
            // 只存证 patch 里是否含 systemPrompt / planMode 段落。patch 是分层覆盖的，
            // 整份写回会冲掉本机其它配置，所以恢复侧不写回 patch，只把存证留在工作区。
            if (!/\b(systemPrompt|planMode)\s*:/.test(text))
                return undefined;
            return { 'prompts/prompts.json': JSON.stringify({ version: 1, patch: text }, null, 2) };
        }
        catch {
            return undefined;
        }
    }

    /**
     * 采集白名单里的插件私有配置。
     *
     * 每一条白名单路径都相对 DSH_HOME，做完整越界校验；被安全策略剥掉的键
     * （token/密码/路径等）直接静默丢弃，不搬运——dsh-pet 的
     * memory.powercontext.token 就是典型。
     * @returns {Record<string,string>|undefined} 仓库路径到 JSONC 原文文本的映射。
     */
    async function readPluginData() {
        const paths = Array.isArray(pluginDataPaths)
            ? pluginDataPaths
            : DEFAULT_PLUGIN_DATA_PATHS;
        const out = {};
        for (const rel of paths) {
            if (!safeRel(rel))
                continue;
            const diskPath = join(homeDir, rel);
            if (!inside(homeDir, diskPath))
                continue;
            let text;
            try {
                text = await fs.readFile(diskPath, 'utf8');
            }
            catch {
                // 这台机器上没有这个插件/这个文件：不发言，保住仓库旧数据。
                continue;
            }
            let parsed;
            try {
                parsed = JSON.parse(stripJsonComments(text));
            }
            catch {
                // 不是合法 JSON/JSONC：不猜、不搬，避免把坏文件同步到别的机器。
                continue;
            }
            const cleaned = cleanPrivateConfig(parsed);
            if (cleaned === undefined)
                continue;
            const repoPath = `${PLUGIN_DATA_PREFIX}${rel}`;
            const jsonc = JSON.stringify(cleaned, null, 2);
            validateText(jsonc, repoPath);
            out[repoPath] = jsonc;
        }
        return nonEmpty(out);
    }
    /**
     * 把仓库里的插件私有配置写回白名单路径。
     *
     * 只写白名单命中的路径：仓库由 git 同步，绝不能让一份恶意仓库借
     * `plugin-data/../../x` 在目标机器上写任意文件。
     */
    async function applyPluginData(entries) {
        const paths = Array.isArray(pluginDataPaths)
            ? pluginDataPaths
            : DEFAULT_PLUGIN_DATA_PATHS;
        const allowed = new Set(paths.filter((rel) => safeRel(rel)));
        let applied = 0;
        for (const [repoPath, text] of Object.entries(entries ?? {})) {
            if (!repoPath.startsWith(PLUGIN_DATA_PREFIX) || typeof text !== 'string')
                continue;
            const rel = repoPath.slice(PLUGIN_DATA_PREFIX.length);
            if (!allowed.has(rel))
                continue;
            const diskPath = join(homeDir, rel);
            if (!inside(homeDir, diskPath))
                continue;
            validateText(text, repoPath);
            // 入站再清洗一遍（与 MCP 通道同一道防线）。备份从不出库密钥/绝对路径，
            // 仓库里出现它们就说明被手改或伪造——绝不原样落到本机磁盘。
            const cleanedIncoming = cleanPrivateConfig(parseJsonc(text) ?? {});
            if (cleanedIncoming === undefined || Object.keys(cleanedIncoming).length === 0)
                continue;
            // 合并语义：仓库没带的键（尤其是本机 token / 路径）保持原样。
            // 整文件覆盖会静默删掉本机凭据，正是"往返一次就丢密钥"的根因。
            let local = undefined;
            try {
                local = parseJsonc(await fs.readFile(diskPath, 'utf8'));
            }
            catch {
                // 本机还没有这个文件：直接用清洗后的仓库内容。
            }
            const merged = deepMergeLocal(local ?? {}, cleanedIncoming);
            const output = JSON.stringify(merged, null, 2);
            validateText(output, repoPath);
            await writeFileEnsuringDir(fs, diskPath, output);
            applied += 1;
        }
        return applied;
    }
    async function applySkills(entries) {
        return applyTree(fs, homeDir, 'skills', 'skills/', entries);
    }
    async function applyAgentPresets(entries) {
        return applyTree(fs, homeDir, '.agent-presets', 'agent-presets/', entries);
    }
    async function applyAgentInstructions(entries) {
        const text = entries[AGENT_INSTRUCTIONS_PATH];
        if (typeof text !== 'string')
            return 0;
        validateText(text, AGENT_INSTRUCTIONS_PATH);
        await writeFileEnsuringDir(fs, join(homeDir, 'AGENTS.md'), text);
        return 1;
    }
    async function applyUiNamespaces(entries) {
        const raw = entries['ui/namespaces.json'];
        if (typeof raw !== 'string' || settings === undefined || typeof settings.replace !== 'function')
            return 0;
        validateData(raw, 'ui/namespaces.json');
        let parsed;
        try {
            parsed = JSON.parse(raw);
        }
        catch {
            return 0;
        }
        let applied = 0;
        for (const [ns, record] of Object.entries(parsed?.namespaces ?? {})) {
            if (!isUiNamespace(ns))
                continue;
            try {
                await settings.replace(ns, record?.value ?? {}, record?.revision ?? 0);
                applied += 1;
            }
            catch {
                // 本机没有这个 namespace：跳过，不能因为一个 UI 偏好中止整次恢复。
            }
        }
        return applied;
    }
    async function applyPrompts() {
        return 0; // 见 readPrompts：patch 不整份写回。
    }

    return {
        readPrompts, readSkills, readAgentPresets, readAgentInstructions, readUiNamespaces,
        readPluginData,
        applyPrompts, applySkills, applyAgentPresets, applyAgentInstructions, applyUiNamespaces,
        applyPluginData,
    };
}
