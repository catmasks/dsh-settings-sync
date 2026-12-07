/**
 * 插件清单的纯数据层：本机装了哪些包，以及能让另一台机器重放的形式。
 * 不做 I/O，不碰任何服务。
 *
 * 清单回答的是"我恢复了设置，我的插件呢？"。设置与启用状态的恢复只能把磁盘上
 * 已存在的包*打开*，造不出包来。记下名字、版本和确切的安装 spec，恢复才有能力
 * 把这一套装回来。
 */
import { INVENTORY_SCHEMA_VERSION, MAX_INVENTORY_ENTRIES, MAX_TEXT_LENGTH, } from '../core/constants.js';
import { fail, redactError } from '../core/errors.js';
/** npm 会接受的包名：可选 scope，小写 URL 安全字符。 */
const PACKAGE_NAME_RE = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;
/** 精确的发布版本。拒绝范围与 tag：重放必须是确定性的。 */
const EXACT_VERSION_RE = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
/** registry spec：`name@1.2.3`。 */
const REGISTRY_SPEC_RE = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*@\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
/** https 的 git URL，可选 pnpm 的 `git+https:` 形式。其它一律不接受。 */
const HTTPS_GIT_SPEC_RE = /^(?:git\+)?https:\/\/[A-Za-z0-9.-]+(?::\d+)?\/[^\s]+$/;
const isRecord = (value) => (typeof value === 'object' && value !== null && !Array.isArray(value));
/**
 * 别的机器记下的 spec 能不能在本机交给 `pnpm add`。
 *
 * 只有两种形状放行：精确的 registry 版本与 https 的 git URL。`file:`/`link:`
 * 指向的路径只在记录它的那台机器上有意义，scp 形式或明文 http 主机根本无法校验
 * ——把这两种从仓库里重放，等于让任何能写该仓库的人决定本机装什么。拒绝是安全的
 * 默认，跳过的条目会如实上报而不是悄悄忽略。
 */
export function isReplayableSpec(spec) {
    if (typeof spec !== 'string' || spec.length === 0 || spec.length > MAX_TEXT_LENGTH)
        return false;
    // 在两个正则看到之前先挡掉空白与控制字符。
    if (/[\u0000-\u001f\u007f\s]/u.test(spec))
        return false;
    return REGISTRY_SPEC_RE.test(spec) || HTTPS_GIT_SPEC_RE.test(spec);
}
/** 记录项无法在本机重放的原因；能重放时返回 undefined。 */
export function unreplayableReason(entry) {
    if (typeof entry.source !== 'string' || entry.source === '') {
        return 'installed by the DSH installation; nothing to install';
    }
    if (!isReplayableSpec(entry.source)) {
        // spec 可能是一个带 token 的 URL，这条 reason 会显示到面板并落进清单：
        // 绝不能原样拼进去，先脱敏。
        return `unsupported install spec: ${redactError(entry.source)}`;
    }
    return undefined;
}
/**
 * 按 `pluginManager.listBundles()` 的报告构建清单。
 *
 * 只保留装在 profile 里的包。随安装包一起分发的 bundle 每台机器本来就有，而没有
 * source 的条目没有可重放的 spec ——记下这两种只会制造看起来像待安装的噪音。
 */
export function buildInventory(bundles, generatedAt) {
    const seen = new Set();
    const entries = [];
    for (const bundle of bundles) {
        if (typeof bundle.name !== 'string' || bundle.name === '')
            continue;
        if (typeof bundle.source !== 'string' || bundle.source === '')
            continue;
        if (seen.has(bundle.name))
            continue;
        seen.add(bundle.name);
        entries.push({
            name: bundle.name,
            version: typeof bundle.version === 'string' ? bundle.version : '',
            source: bundle.source,
            enabled: bundle.enabled === true,
        });
    }
    entries.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
    if (entries.length > MAX_INVENTORY_ENTRIES) {
        fail('inventory', 'TOO_LARGE', `inventory has more than ${MAX_INVENTORY_ENTRIES} entries`);
    }
    return { schemaVersion: INVENTORY_SCHEMA_VERSION, generatedAt, entries };
}
/** 序列化成同步用的 JSON。调用方再用 normalizeJson() 归一化。 */
export function inventoryToJson(inventory) {
    return {
        schemaVersion: inventory.schemaVersion,
        generatedAt: inventory.generatedAt,
        entries: inventory.entries.map((entry) => ({
            name: entry.name,
            version: entry.version,
            ...(entry.source === undefined ? {} : { source: entry.source }),
            enabled: entry.enabled,
        })),
    };
}
/**
 * 从仓库内容读回清单。宁可抛错也不返回残缺结果：被悄悄截断的清单会让恢复声称
 * 插件集完整，而实际缺包。
 */
export function parseInventory(raw) {
    if (!isRecord(raw))
        fail('inventory', 'INVALID', 'inventory must be an object');
    if (raw.schemaVersion !== INVENTORY_SCHEMA_VERSION) {
        fail('inventory', 'VERSION_MISMATCH', `expected inventory schemaVersion ${INVENTORY_SCHEMA_VERSION}`);
    }
    if (typeof raw.generatedAt !== 'string' || Number.isNaN(Date.parse(raw.generatedAt))) {
        fail('inventory', 'INVALID', 'generatedAt must be an ISO timestamp');
    }
    if (!Array.isArray(raw.entries))
        fail('inventory', 'INVALID', 'entries must be an array');
    if (raw.entries.length > MAX_INVENTORY_ENTRIES) {
        fail('inventory', 'TOO_LARGE', `inventory has more than ${MAX_INVENTORY_ENTRIES} entries`);
    }
    const seen = new Set();
    const entries = [];
    for (const item of raw.entries) {
        if (!isRecord(item))
            fail('inventory', 'INVALID', 'entry must be an object');
        const name = item.name;
        if (typeof name !== 'string' || !PACKAGE_NAME_RE.test(name) || name.length > MAX_TEXT_LENGTH) {
            fail('inventory', 'INVALID_NAME', `invalid package name: ${String(name)}`);
        }
        if (seen.has(name))
            fail('inventory', 'DUPLICATE_NAME', `duplicate package name: ${name}`);
        seen.add(name);
        const version = item.version;
        if (version !== undefined && (typeof version !== 'string' || (version !== '' && !EXACT_VERSION_RE.test(version)))) {
            fail('inventory', 'INVALID_VERSION', `invalid version for ${name}: ${String(version)}`);
        }
        const source = item.source;
        if (source !== undefined && (typeof source !== 'string' || source.length > MAX_TEXT_LENGTH)) {
            fail('inventory', 'INVALID_SOURCE', `invalid source for ${name}`);
        }
        entries.push({
            name,
            version: typeof version === 'string' ? version : '',
            ...(typeof source === 'string' && source !== '' ? { source } : {}),
            enabled: item.enabled === true,
        });
    }
    return { schemaVersion: INVENTORY_SCHEMA_VERSION, generatedAt: raw.generatedAt, entries };
}
/**
 * 两组包描述的是不是同一批包。
 *
 * 故意与顺序无关：这个比较只用来决定记录里的清单要不要重写，registry 换个顺序
 * 返回列表并不代表有任何变化。`generatedAt` 被排除——它正是我们想保持稳定的字段。
 */
export function sameInventoryEntries(a, b) {
    if (a.length !== b.length)
        return false;
    const index = new Map(a.map((entry) => [entry.name, entry]));
    for (const entry of b) {
        const mine = index.get(entry.name);
        if (mine === undefined)
            return false;
        if (mine.version !== entry.version)
            return false;
        if (mine.source !== entry.source)
            return false;
        if (mine.enabled !== entry.enabled)
            return false;
    }
    return true;
}
/**
 * 本机缺哪些包，按仓库列出的顺序。
 *
 * 本机已有但版本不同的包故意**不算**待安装：把一个能用的包悄悄换成仓库里的版本
 * 可能造成降级并重启插件。它会被单独上报，让用户自己决定——这正是动手前先给出
 * 计划的意义。
 */
export function planInstalls(local, remote) {
    const localNames = new Set(local.map((entry) => entry.name));
    const installable = [];
    const skipped = [];
    for (const entry of remote) {
        if (localNames.has(entry.name))
            continue;
        const reason = unreplayableReason(entry);
        if (reason === undefined)
            installable.push(entry);
        else
            skipped.push({ name: entry.name, reason });
    }
    return { installable, skipped };
}
/** 两边都有但版本不同的包。只上报，从不自动改。 */
export function versionDrift(local, remote) {
    const byName = new Map(local.map((entry) => [entry.name, entry]));
    const drift = [];
    for (const entry of remote) {
        const mine = byName.get(entry.name);
        if (mine === undefined)
            continue;
        if (mine.version === '' || entry.version === '')
            continue;
        if (mine.version === entry.version)
            continue;
        drift.push({ name: entry.name, local: mine.version, remote: entry.version });
    }
    return drift;
}
