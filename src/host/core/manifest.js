/**
 * 纯数据层：路径安全、manifest 校验、数据清洗、哈希。
 *
 * 只用 Node 内置的 crypto——不碰服务、不碰网络、不碰文件系统。
 */
import { createHash } from 'node:crypto';
import { AGENT_INSTRUCTIONS_PATH, DENYLIST_KEY_RE, MAX_ARRAY_LENGTH, MAX_DEPTH, MAX_FILE_BYTES, MAX_OBJECT_KEYS, MAX_PATH_LENGTH, MAX_TEXT_LENGTH, MAX_TOTAL_BYTES, PLUGIN_DATA_PREFIX, PRIVATE_KEY_BLOCK_RE, SAFE_PATH_RE, SCHEMA_VERSION, SECRET_PATH_RE, SYNC_LAYER_IDS, } from './constants.js';
import { fail } from './errors.js';
/** 文本的 sha256 十六进制摘要。 */
export function sha256(text) {
    return createHash('sha256').update(text, 'utf8').digest('hex');
}
/**
 * 把字节数说成面板能直接念出来的大小。
 *
 * 额度报错必须写清"多少"对"多少"：只说 exceeded the limit 的话，用户还得自己
 * 去设置页猜是哪一档。小额度下按 B/KB 说，否则会出现 "0.0 MB > 0.0 MB" 这种
 * 自相矛盾的提示。
 */
export function sizeText(bytes) {
    if (bytes < 1024)
        return `${bytes} B`;
    if (bytes < 1024 * 1024)
        return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
/**
 * 校验一条同步路径，返回原值或抛错。
 *
 * 拒绝绝对路径、`..`、反斜杠、空段、控制字符、超长以及任何指向密钥库或密钥
 * 文件的路径。这是唯一在"读到内容之前"就生效的过滤。
 *
 * @param {unknown} value 待校验的路径。
 * @param {string} [stage] 出错时归到哪一层，影响错误码前缀。
 * @returns {string} 校验通过的路径。
 */
export function safePath(value, stage = 'manifest') {
    if (typeof value !== 'string' || value.length === 0 || value.length > MAX_PATH_LENGTH) {
        fail(stage, 'INVALID_PATH', 'path must be a non-empty string within the length limit');
    }
    const path = value;
    if (path.includes('\0') || path.includes('\\')) {
        fail(stage, 'INVALID_PATH', 'path contains a forbidden character');
    }
    if (path.startsWith('/') || path.split('/').some((segment) => segment === '..' || segment === '' || segment === '.')) {
        fail(stage, 'INVALID_PATH', 'path contains an absolute or traversing segment');
    }
    if (!SAFE_PATH_RE.test(path)) {
        fail(stage, 'INVALID_PATH', 'path contains an unsupported character');
    }
    // 字段级脱敏救不了"文件本身就是密钥"的情况：私钥、vault 目录、凭据包。
    // 拒绝路径是唯一在读取字节之前就能生效的过滤。
    if (SECRET_PATH_RE.test(path)) {
        fail(stage, 'SECRET_PATH', 'path names a secret store and is never synced');
    }
    return path;
}
/** 递归按键名排序，让同一份数据的 JSON 文本永远一致。 */
function canonical(value) {
    if (Array.isArray(value))
        return value.map(canonical);
    if (value !== null && typeof value === 'object') {
        const result = {};
        for (const key of Object.keys(value).sort())
            result[key] = canonical(value[key]);
        return result;
    }
    return value;
}
/** 把任意数据序列化成稳定的 JSON 文本（2 空格缩进 + 结尾换行）。 */
export function normalizeJson(value) {
    return `${JSON.stringify(canonical(value), null, 2)}\n`;
}
/**
 * 这条仓库路径上装的是不是"原样文本"。
 *
 * 九类数据里只有五类是真的 JSON：插件清单、启用状态、插件配置、连接集、UI 偏好。
 * 另外四类（技能、Agent 预设、全局指令、插件私有配置）是用户/插件写的
 * Markdown/YAML/JSONC，仓库里存的就是文件原文。把它们当 JSON 处理会在三个地方各坏一次：
 *
 * - 读回时 `JSON.parse()` 直接抛语法错；
 * - 写工作区时 `normalizeJson()` 会给整份文本加引号并转义换行；
 * - 校验时 `validateData()` 按"单个字符串值"的上限卡长度，几千字的技能文档必然超限。
 *
 * 所以路径先分类，再决定走 JSON 通道还是文本通道。
 *
 * @param {string} path 仓库相对路径。
 * @returns {boolean} true 表示内容是文件原文，不是 JSON。
 */
export function isTextPath(path) {
    if (typeof path !== 'string')
        return false;
    if (path === AGENT_INSTRUCTIONS_PATH)
        return true;
    // 插件私有配置是 JSONC 原文（可能带注释），不能按 JSON 解析后重排——
    // 原样按文本通道搬运，文件上限与 `!!js`/私钥块检查照样生效。
    if (path.startsWith(PLUGIN_DATA_PREFIX))
        return true;
    return path.startsWith('skills/') || path.startsWith('agent-presets/');
}
/**
 * 校验一份将要落盘的**文本**文件。
 *
 * 与 `validateData()` 的区别只在长度口径：配置里的单个字符串是"一个值"，超过 16 KB
 * 几乎肯定是把整份文件塞进了某个字段；而技能文档本身就是一篇文档，必须按文件上限
 * （`MAX_FILE_BYTES`，与采集侧同一个数）来卡。其余检查（路径安全、`!!js` 表达式）
 * 仍然照做——文本通道不是"什么都放行"的通道。
 *
 * @param {string} text 文件原文。
 * @param {string} path 仓库相对路径，用于越界与报错定位。
 * @returns {string} 原文本。
 */
export function validateText(text, path = 'root') {
    if (typeof text !== 'string') {
        fail('data', 'UNSUPPORTED_VALUE', `text expected at ${path}`);
    }
    safePath(path, 'data');
    const bytes = Buffer.byteLength(text, 'utf8');
    if (bytes > MAX_FILE_BYTES) {
        fail('data', 'TOO_LARGE', `file too large at ${path} (${bytes} > ${MAX_FILE_BYTES} bytes)`);
    }
    // 技能与预设是 YAML/Markdown，前端工具链里 `!!js` 会被当成可执行表达式求值。
    // 用户文件里真的出现这种前缀时拒绝同步，而不是把它带到另一台机器上执行。
    if (/(^|\n)\s*!!js/.test(text)) {
        fail('data', 'JS_EXPRESSION', `!!js expression rejected at ${path}`);
    }
    // 整块私钥被粘进某个无害键的值里时，键名过滤看不到它。这里按内容拦：
    // 一个 PEM 私钥块的每个字节都是秘密，绝不能落进仓库。
    if (PRIVATE_KEY_BLOCK_RE.test(text)) {
        fail('data', 'SECRET_VALUE', `private key block rejected at ${path}`);
    }
    return text;
}
/**
 * 按路径形状校验一份负载，自动在 JSON 与文本两条通道之间选。
 *
 * @param {unknown} value 待校验的负载。
 * @param {string} path 仓库相对路径。
 * @returns {unknown} 原值。
 */
export function validateEntry(value, path) {
    return isTextPath(path) ? validateText(value, path) : validateData(value, path);
}
function isPrimitive(value) {
    return typeof value === 'string' || typeof value === 'boolean'
        || (typeof value === 'number' && Number.isFinite(value)) || value === null;
}
/**
 * 递归校验一份将要落盘的数据。
 *
 * 深度、长度、键数、循环引用、敏感键名、原型污染键、`!!js` 表达式全部
 * fail-loud——宁可备份失败，也不把危险内容写进仓库。
 *
 * @param {unknown} value 待校验的数据。
 * @param {string} [path] 出错信息里的定位前缀。
 * @returns {unknown} 原值。
 */
export function validateData(value, path = 'root') {
    // 只把"当前递归路径上的祖先"当作环。用全局 seen 会把合法 JSON DAG
    // （同一子对象被多个兄弟字段共享，例如 {a: shared, b: shared}）误判成
    // CIRCULAR；真正的环是节点在自己到根的路径上再次出现。
    const ancestors = new Set();
    function enter(node, at) {
        if (ancestors.has(node))
            fail('data', 'CIRCULAR', `circular reference at ${at}`);
        ancestors.add(node);
    }
    function leave(node) {
        ancestors.delete(node);
    }
    function walk(current, at, depth) {
        if (depth > MAX_DEPTH)
            fail('data', 'TOO_DEEP', `structure deeper than ${MAX_DEPTH} at ${at}`);
        if (isPrimitive(current)) {
            if (typeof current === 'string') {
                if (current.length > MAX_TEXT_LENGTH) {
                    fail('data', 'TOO_LARGE', `string too long at ${at}`);
                }
                // 键名过滤只按 key 拦；被粘进值里的整块私钥从这里兜住。
                if (PRIVATE_KEY_BLOCK_RE.test(current)) {
                    fail('data', 'SECRET_VALUE', `private key block rejected at ${at}`);
                }
            }
            return;
        }
        if (Array.isArray(current)) {
            if (current.length > MAX_ARRAY_LENGTH)
                fail('data', 'TOO_LARGE', `array too long at ${at}`);
            enter(current, at);
            for (let index = 0; index < current.length; index += 1)
                walk(current[index], `${at}[${index}]`, depth + 1);
            leave(current);
            return;
        }
        if (typeof current !== 'object' || current === null) {
            fail('data', 'UNSUPPORTED_VALUE', `unsupported value type at ${at}`);
        }
        const object = current;
        enter(object, at);
        const keys = Object.keys(object);
        if (keys.length > MAX_OBJECT_KEYS)
            fail('data', 'TOO_LARGE', `too many keys at ${at}`);
        for (const key of keys) {
            if (DENYLIST_KEY_RE.test(key))
                fail('data', 'DENIED_KEY', `key is on the sensitive denylist at ${at}`);
            if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
                fail('data', 'DENIED_KEY', `key is a prototype-pollution vector at ${at}`);
            }
            const child = object[key];
            if (typeof child === 'string' && child.trimStart().startsWith('!!js')) {
                fail('data', 'JS_EXPRESSION', `!!js expression rejected at ${at}.${key}`);
            }
            walk(child, `${at}.${key}`, depth + 1);
        }
        leave(object);
    }
    walk(value, path, 0);
    return value;
}
/**
 * 按同步层汇总这次备份到底装了什么。
 *
 * manifest 是用户唯一能直接打开看的文件，而光有路径列表，只有已经知道"哪个
 * 路径属于哪一层"的人才读得懂。所以每一层都给一行，哪怕它什么都没贡献：
 * `on: false` 是开关关着，`on: true` 配 `files: 0` 是这层跑了但没东西可记。
 * 这两种状态在路径列表里长得一模一样，对排查恢复的人来说含义却完全不同。
 *
 * @param {Array<{ kind: string, size: number }>} entries manifest 条目。
 * @param {Record<string, boolean | undefined>} enabled 功能开关。
 * @returns {Array<{ id: string, on: boolean, files: number, bytes: number }>} 每层一行。
 */
export function buildSections(entries, enabled = {}) {
    return SYNC_LAYER_IDS.map((id) => {
        const owned = entries.filter((entry) => entry.kind === id);
        return {
            id,
            on: enabled[id] !== false,
            files: owned.length,
            bytes: owned.reduce((sum, entry) => sum + entry.size, 0),
        };
    });
}
/** 校验可选的 sections 表；缺省视为旧版 manifest，允许通过。 */
function validateSections(raw) {
    if (raw === undefined)
        return;
    if (!Array.isArray(raw))
        fail('manifest', 'INVALID', 'sections must be an array');
    for (const item of raw) {
        if (typeof item !== 'object' || item === null || Array.isArray(item))
            fail('manifest', 'INVALID', 'section must be an object');
        const section = item;
        if (!SYNC_LAYER_IDS.some((layer) => section.id === layer))
            fail('manifest', 'INVALID', `unsupported section id: ${String(section.id)}`);
        if (typeof section.on !== 'boolean')
            fail('manifest', 'INVALID', `section ${String(section.id)} must declare on`);
        if (!Number.isInteger(section.files) || section.files < 0)
            fail('manifest', 'INVALID', `section ${String(section.id)} has an invalid file count`);
        if (!Number.isInteger(section.bytes) || section.bytes < 0)
            fail('manifest', 'INVALID', `section ${String(section.id)} has an invalid byte count`);
    }
}
/**
 * 校验从仓库读回的 manifest。
 *
 * 任何字段不符都直接抛错，不做"尽量修复"——恢复的依据只有这一份文件，
 * 猜错的代价是写坏用户的本机配置。
 *
 * @param {unknown} raw 解析后的 manifest。
 * @returns {unknown} 原值。
 */
export function validateManifest(raw, options = {}) {
    // 写侧按本机设置页的额度收；读侧不传 `maxTotalBytes`，用下面的硬顶。
    // 这样另一台机器配置了更大额度写出的仓库，本机照样能读回来——本机的采集
    // 额度只管"往仓库里放多少"，不该限制"能从仓库里拿多少"。
    const configured = options?.maxTotalBytes;
    const limit = typeof configured === 'number' && Number.isFinite(configured)
        ? Math.min(configured, MAX_TOTAL_BYTES)
        : MAX_TOTAL_BYTES;
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
        fail('manifest', 'INVALID', 'manifest must be an object');
    const candidate = raw;
    if (candidate.schemaVersion !== SCHEMA_VERSION)
        fail('manifest', 'VERSION_MISMATCH', `expected schemaVersion ${SCHEMA_VERSION}`);
    if (!Number.isInteger(candidate.revision) || candidate.revision < 1)
        fail('manifest', 'INVALID', 'revision must be a positive integer');
    if (typeof candidate.generatedAt !== 'string' || Number.isNaN(Date.parse(candidate.generatedAt))) {
        fail('manifest', 'INVALID', 'generatedAt must be an ISO timestamp');
    }
    if (!Array.isArray(candidate.entries) || candidate.entries.length === 0)
        fail('manifest', 'INVALID', 'entries must be a non-empty array');
    const paths = new Set();
    let total = 0;
    for (const rawEntry of candidate.entries) {
        if (typeof rawEntry !== 'object' || rawEntry === null || Array.isArray(rawEntry))
            fail('manifest', 'INVALID', 'entry must be an object');
        const entry = rawEntry;
        if (!SYNC_LAYER_IDS.some((layer) => entry.kind === layer))
            fail('manifest', 'INVALID', `unsupported entry kind: ${String(entry.kind)}`);
        const path = safePath(entry.path, 'manifest');
        if (paths.has(path))
            fail('manifest', 'DUPLICATE_PATH', `duplicate path: ${path}`);
        paths.add(path);
        if (typeof entry.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(entry.sha256)) {
            fail('manifest', 'INVALID_HASH', `invalid sha256 for ${path}`);
        }
        if (!Number.isInteger(entry.size) || entry.size < 0 || entry.size > MAX_FILE_BYTES) {
            fail('manifest', 'INVALID_SIZE', `invalid size for ${path}`);
        }
        total += entry.size;
    }
    if (total > limit)
        fail('manifest', 'TOO_LARGE', `total entry size ${sizeText(total)} exceeds the limit ${sizeText(limit)}`);
    validateSections(candidate.sections);
    return raw;
}
/**
 * 组装并校验一份新的 manifest。
 *
 * @param {number} revision 递增的版本号。
 * @param {Array<{ kind: string, path: string, sha256: string, size: number }>} entries 文件条目。
 * @param {string} [generatedAt] 生成时间，默认取当前时刻。
 * @param {Record<string, boolean>} [enabled] 功能开关；给出时写入 sections 表。
 * @param {{ maxTotalBytes?: number }} [options] 写侧的总量额度（来自设置页）。
 * @returns {object} 通过校验的 manifest。
 */
export function buildManifest(revision, entries, generatedAt = new Date().toISOString(), enabled = undefined, options = {}) {
    const mapped = entries.map((entry) => ({
        kind: entry.kind,
        path: safePath(entry.path, 'backup'),
        sha256: entry.sha256,
        size: entry.size,
    }));
    const manifest = {
        schemaVersion: SCHEMA_VERSION,
        revision,
        generatedAt,
        entries: mapped,
        // 可选字段，好让旧 manifest 仍然能通过校验：sections 是首个版本之后
        // 才加的，由旧版本写下的仓库必须继续可读。
        ...(enabled === undefined ? {} : { sections: buildSections(mapped, enabled) }),
    };
    return validateManifest(manifest, options);
}
/**
 * 校验一个远端文件的内容与 manifest 记录一致。
 *
 * 先比字节数再比 sha256，最后还要过一遍 JSON 与数据校验——哈希对得上不代表
 * 内容安全，两边都要过。
 *
 * @param {string} text 文件原文。
 * @param {{ path: string, size: number, sha256: string }} entry manifest 条目。
 * @param {string} [stage] 出错时归到哪一层。
 * @returns {unknown} 解析后的数据。
 */
export function verifyBlob(text, entry, stage = 'restore') {
    const bytes = Buffer.byteLength(text, 'utf8');
    if (bytes !== entry.size)
        fail(stage, 'HASH_MISMATCH', `size mismatch for ${entry.path}`);
    if (sha256(text) !== entry.sha256)
        fail(stage, 'HASH_MISMATCH', `sha256 mismatch for ${entry.path}`);
    // 文本类条目（技能、Agent 预设、全局指令）仓库里存的就是文件原文，
    // 解析成 JSON 只会得到 `INVALID_JSON`。校验走文本通道后原样返回。
    if (isTextPath(entry.path)) {
        validateText(text, entry.path);
        return text;
    }
    let parsed;
    try {
        parsed = JSON.parse(text);
    }
    catch (cause) {
        fail(stage, 'INVALID_JSON', `invalid JSON in ${entry.path}`, cause);
    }
    validateData(parsed, entry.path);
    return parsed;
}
