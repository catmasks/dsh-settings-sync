/**
 * 写回 DSH 的唯一通道。
 *
 * 只经 configEditor 与 pluginManager，绝不直接改 patch 文件或 package.json，
 * 也绝不调用 pnpm。服务从外部注入，因此每条分支都能用假实现测试。
 *
 * 本插件自己的配置永远不进同步负载：仓库、工作区路径和分支恰恰是恢复时会互相
 * 打架的东西——把 A 机的工作区路径搬到 B 机会让工作区悄悄换位置，仓库 URL 则会
 * 把所有机器钉在同一个仓库上。所以 readPluginConfigs/writePluginConfig 只处理
 * 其他 profile 行，按 id 跳过自己。
 */
import { isDeepStrictEqual } from 'node:util';
import { DENYLIST_KEY_RE, NON_SYNCED_KEYS, NON_SYNCED_ROWS, PLUGIN_ID, PATH_VALUE_RE } from '../core/constants.js';
import { fail } from '../core/errors.js';
import { validateData } from '../core/manifest.js';
/** 判断是否是普通对象（排除 null 与数组）。 */
const isRecord = (value) => (typeof value === 'object' && value !== null && !Array.isArray(value));
/**
 * 深合并：负载没带的键（含嵌套键）保持本机原样。
 *
 * 浅合并会在负载带了一个残缺容器时把本机对应容器整个换掉——例如仓库里旧的
 * `shell: { name, args }`（缺 `path`）会抹掉本机的 `shell.path`，让目标机 schema
 * 校验失败。逐层合并让本机独有的 `path` 活下来。数组整体替换（配置里数组常按
 * 位置校验，逐项合并没有意义）。
 */
function deepMerge(base, patch) {
    const result = { ...(isRecord(base) ? base : {}) };
    for (const [key, value] of Object.entries(patch)) {
        result[key] = isRecord(value) && isRecord(result[key]) ? deepMerge(result[key], value) : value;
    }
    return result;
}
/**
 * 宿主在 `configEditor.edit` 期间重载 Loader 时抛出的两类错误。
 *
 * 宿主先 `entries().includes(entry)` 再 `reconcileProfilePatches()`，而后者会触发
 * reload：我们刚拿到的 entry 随之失效（`fiber === undefined`，或已被新对象替换）。
 * 恢复过程中装包/启停插件正好会引发这种 reload，所以这是竞态而不是配置损坏。
 * 宿主抛的是裸 Error，没有稳定的 code，只能按文案识别。
 */
const STALE_ENTRY_RE = /Configuration entry (?:is no longer available|changed during reload)/;
/**
 * 哨兵：容器"有内容但内容全被剥掉"时的返回值。
 *
 * 别的插件完全可能合法地存着本插件绝不能存的东西：api key、token、本机专属的
 * 绝对路径。这些逐键丢弃并上报，既不夹带过去，也不许它中止整次备份——否则一个
 * 插件藏了个密钥，所有同步其他插件的人都按不了备份按钮。
 *
 * 只因内部被剥空而变空的容器也一并丢弃。留着 `skills: {}` 会让下次备份把它当成
 * 真实设置，永远重复上报同一个键，更糟的是恢复时会用空对象盖掉另一台机器真正
 * 有的内容。
 *
 * 上报粒度是顶层键：三层之下被剥的键报成它的顶层祖先，因为那才是调用方能处理的
 * 粒度（"skills 这块被扣下了"，而不是"某个叫 dir 的叶子"）。
 */
const PRUNED = Symbol('pruned');
/** 键名命中即拒绝：敏感名、原型污染键，以及可执行配置。 */
function isWithheldKey(key) {
    // `__jsExpr` 是 DSH 表示"这段配置按代码求值"的写法（面板会往 patch 里写
    // `!!js "..."`）。这里按名字拦，是因为 config editor 交回来的序列化形式是裸
    // 脚本、并不以 `!!js` 开头，只查值形状会放一段程序过去。同步绝不能在机器之间
    // 搬运可执行配置。
    return DENYLIST_KEY_RE.test(key) || key === '__jsExpr' || key === '__proto__' || key === 'constructor' || key === 'prototype';
}
/** 值形如绝对路径或以 `!!js` 开头时拒绝。 */
function isWithheldValue(value) {
    return typeof value === 'string' && (PATH_VALUE_RE.test(value) || value.trimStart().startsWith('!!js'));
}
/**
 * 两种"留下不带走"的原因，故意分开：
 *
 * - 扣下（withheld）：密钥、绝对路径、可执行配置。永不记录；入站负载若带着它们
 *   会被整份拒绝，因为它不可能出自本插件。记录在 settings/excluded.json 里。
 * - 丢弃（dropped）：缓存与身份信息（`lastCatalog`、`accounts`）。不是用户设置，
 *   所以不报任何东西，出入两个方向都静默丢弃。
 */
function isOmittedKey(key) {
    return NON_SYNCED_KEYS.includes(key);
}
/**
 * 递归清洗一个值。
 *
 * `stats.withheld` 记录的是"安全类"剪除（密钥、绝对路径、可执行配置）的次数，
 * 与 omitted 键（缓存/身份的静默丢弃）分开：前者会让整个容器失效——
 * 把 `shell: { path: 'D:/git/bash.exe', name: 'Git Bash', args: ['-i'] }` 剥成
 * 缺少 `path` 的残骸，会在另一台 DSH 上触发 schema 校验失败，让整次恢复回滚。
 * 宁可整块不备份，让目标机保留自己的本机路径，也不搬一份会炸掉对方的残骸。
 *
 * @param {unknown} value 待清洗的值。
 * @param {{ withheld: number }} stats 累计安全类剪除的数量。
 * @returns {unknown} 清洗后的值；容器被扣空或含安全类剪除时返回 {@link PRUNED}。
 */
function sanitizeValue(value, stats) {
    if (value === null || typeof value !== 'object')
        return value;
    if (Array.isArray(value)) {
        const items = [];
        const before = stats.withheld;
        for (const item of value) {
            const cleaned = sanitizeValue(item, stats);
            if (cleaned !== PRUNED)
                items.push(cleaned);
        }
        // 数组里只要有一个元素因安全原因被剪掉，整段就不再可靠：元素数量变了，
        // 目标插件的 schema 很可能按位置校验。整块丢弃。
        return stats.withheld > before ? PRUNED : items;
    }
    const result = {};
    let kept = 0;
    const total = Object.keys(value).length;
    const before = stats.withheld;
    for (const [key, child] of Object.entries(value)) {
        if (isOmittedKey(key))
            continue;
        if (isWithheldKey(key) || isWithheldValue(child)) {
            stats.withheld += 1;
            continue;
        }
        const cleaned = sanitizeValue(child, stats);
        if (cleaned === PRUNED)
            continue;
        result[key] = cleaned;
        kept += 1;
    }
    // 容器内有安全类剪除就整块丢弃，不能只把它剪残后继续备份。
    return stats.withheld > before || (kept === 0 && total > 0) ? PRUNED : result;
}
/**
 * 清洗一个插件的配置，并报出哪些顶层键被扣下。
 *
 * 键下有任何东西被丢就报这个键，这样提示里出现的是用户认得出的块，而不是某个
 * 匿名的嵌套叶子。
 *
 * @param {Record<string, unknown>} value 该插件的 override 配置。
 * @returns {{ value: unknown, dropped: string[] }} 清洗后的值与被扣下的顶层键。
 */
function sanitizeForeign(value) {
    const dropped = [];
    const result = {};
    let kept = 0;
    const total = Object.keys(value).length;
    for (const [key, child] of Object.entries(value)) {
        const stats = { withheld: 0 };
        if (isOmittedKey(key))
            continue;
        if (isWithheldKey(key) || isWithheldValue(child)) {
            dropped.push(key);
            continue;
        }
        const cleaned = sanitizeValue(child, stats);
        // 掉了东西的块只在上报一次，报在用户能处理的层级。
        // - omitted（缓存/身份）只丢叶子，块里其余内容还是真配置，仍值得同步；
        // - withheld（密钥/路径/可执行）让整块失效，sanitizeValue 已返回 PRUNED，
        //   这里整块不写回，并上报这个顶层键。
        if (stats.withheld > 0)
            dropped.push(key);
        if (cleaned === PRUNED || stats.withheld > 0) {
            if (cleaned !== PRUNED && cleaned !== undefined) {
                result[key] = cleaned;
                kept += 1;
            }
            continue;
        }
        result[key] = cleaned;
        kept += 1;
    }
    const pruned = kept === 0 && total > 0 ? PRUNED : result;
    return { value: pruned, dropped };
}
/**
 * 构造写回器。
 *
 * @param {{ configEditor: object, pluginManager: object }} services
 *   `ctx.get('configEditor')` 与 `ctx.get('pluginManager')`。
 * @returns {object} 只暴露必要方法、且自带守卫的写回器。
 */
export function createDshWriter({ configEditor, pluginManager }) {
    if (configEditor === undefined || typeof configEditor.configuration !== 'function' || typeof configEditor.edit !== 'function') {
        fail('writer', 'CONFIG_EDITOR_UNAVAILABLE', 'ctx.get("configEditor") is required');
    }
    /** 找到某个配置条目；找不到就报错，绝不静默跳过。 */
    function requireEntry(id, stage = 'writer') {
        const entry = configEditor.entries().find((candidate) => candidate.options?.id === id);
        if (entry === undefined)
            fail(stage, 'ENTRY_NOT_FOUND', `config entry '${id}' not found`);
        return entry;
    }
    /**
     * 写入配置，容忍宿主在写入途中 reload 造成的 entry 失效。
     *
     * 宿主在 `edit()` 内部 reconcile patch 时可能重载 Loader，让传入的 entry
     * 变成 stale；这类错误只说明"指向的 entry 过时了"，重试一次即可。重试仍失败
     * 说明目标确实不在（或持续不可用），转成 ENTRY_NOT_FOUND，交给调用方的
     * 跳过＋排队逻辑，而不是让整次恢复回滚。
     *
     * @param {string} id 目标插件的 profile 行 id。
     * @param {(current: object) => object} change 合并函数。
     * @returns {Promise<void>}
     */
    async function editWithReloadRetry(id, change) {
        for (let attempt = 0; attempt < 2; attempt += 1) {
            const entry = requireEntry(id);
            try {
                await configEditor.edit(entry, change);
                return;
            }
            catch (error) {
                const stale = error instanceof Error && STALE_ENTRY_RE.test(error.message);
                // 不是 reload 竞态的错误（schema 校验、锁竞争等）原样抛出，让调用方
                // 看到真实原因；只有确认是 stale entry 才做转换。
                if (!stale)
                    throw error;
                if (attempt === 1)
                    fail('writer', 'ENTRY_NOT_FOUND', `config entry '${id}' not found`, error);
                // 下一轮重新取最新 entry；change 是纯函数，可以安全地重放。
            }
        }
    }
    const writer = {
        /**
         * 收集其他插件的显式配置，按 profile 行 id 归类。
         *
         * 只取 `override`——那是用户真正设过的值。回落到 `inherited` 会把插件
         * 默认值推进仓库，再在每台机器上重新应用，每次备份都像有改动，manifest
         * 会一直翻新。
         *
         * @returns {{ configs: Record<string, object>, excluded: Array<{ id: string, keys: string[] }> }}
         */
        readPluginConfigs() {
            const configs = {};
            const excluded = [];
            for (const row of configEditor.configuration()) {
                const id = row.entry?.options?.id;
                if (typeof id !== 'string' || id === '' || id === PLUGIN_ID)
                    continue;
                // 整行都不是"偏好"的条目。在这里跳过而不是在编排层，是为了让
                // "到底同步了什么"始终能从一个文件里答出来。不报任何东西：复制
                // 引导进度或本机日志开关本身就是错的，没什么缺口要解释。
                if (NON_SYNCED_ROWS.includes(id))
                    continue;
                const override = isRecord(row.override) ? row.override : {};
                // 扣不扣由键名和值的形状决定，绝不靠"本插件自己的字段名清单"。
                // `features` 对本插件是本机专属，但别的插件完全可能合法地在这个
                // 名字下存设置，共用一份名单会把它们悄悄丢掉。
                const { value: cleaned, dropped } = sanitizeForeign(override);
                // 即使一个键都没留下也要记录被扣下的键，这样"设置全是密钥"的
                // 插件仍然会显示成"没有可同步内容"，而不是无声消失。
                if (dropped.length > 0)
                    excluded.push({ id, keys: [...new Set(dropped)].sort() });
                // 空配置不值得占一个文件：否则从没改过设置的插件会在每次 manifest
                // 里贡献一个空对象。
                if (cleaned === PRUNED || Object.keys(cleaned).length === 0)
                    continue;
                configs[id] = cleaned;
            }
            return { configs, excluded };
        },
        /**
         * 应用某个插件的设置。
         *
         * 只动负载里带的键；该插件配置里的其他内容（包括它自己的本机路径）
         * 原样保留。
         *
         * @param {string} id profile 行 id。
         * @param {Record<string, unknown>} settings 要写入的键。
         * @returns {Promise<{ written: number, previous: object, unchanged?: boolean, pruned?: boolean }>}
         */
        async writePluginConfig(id, settings) {
            if (typeof id !== 'string' || id === '' || id === PLUGIN_ID) {
                fail('writer', 'INVALID_PLUGIN_ID', 'refusing to write settings for this plugin or an empty id');
            }
            if (!isRecord(settings))
                fail('writer', 'INVALID_PLUGIN_CONFIG', `settings for '${id}' must be an object`);
            // 出站那套过滤，入站也跑一遍。备份从不记录密钥或绝对路径，所以带着
            // 它们的负载不是本插件产生的——要么被手改过，要么是伪造的。大声拒绝，
            // 好过悄悄写进一个会让对方插件工作区换位置的路径。
            // 被丢弃的键（缓存、账号 id）则直接丢掉：不值得为它们让恢复失败，静默
            // 处理也让写回器不必生成没人要看的上报。
            const { value: cleaned, dropped } = sanitizeForeign(settings);
            if (dropped.length > 0) {
                fail('writer', 'UNSYNCABLE_KEYS', `refusing to write keys that are never synced: ${[...new Set(dropped)].sort().join(', ')}`);
            }
            // 整份负载都是"永不同步"的键（缓存、账号 id）：没什么可写的，但不是
            // "写成功"。`pruned` 让调用方能把这一种和"值本来就一致"分开记账——
            // 否则队列会把它当成已应用而删掉，面板上看起来一切正常，机器上却空着。
            if (cleaned === PRUNED)
                return { written: 0, previous: {}, pruned: true };
            if (Object.keys(cleaned).length === 0)
                return { written: 0, previous: {} };
            validateData(cleaned, `config.${id}`);
            const entry = requireEntry(id);
            const row = configEditor.configuration().find((item) => item.entry === entry);
            const previous = row?.override ?? {};
            // 生效值 = 继承值 + 用户覆盖。比的是"用户最终看到的值"，不是 patch 里
            // 有没有这一行：patch 少了某个键、但插件默认值恰好等于我们要写的值，
            // 那次写入对用户毫无影响，写进去也只是让 edit() 自己再把它删掉。
            const effective = deepMerge(row?.inherited, previous);
            const changed = Object.keys(cleaned).filter((key) => !isDeepStrictEqual(effective[key], cleaned[key]));
            // 记账：只有真正改变了值的键才算写入。
            //
            // 这一个判断同时解决两件事。其一，报数诚实——以前这里报的是负载的键数，
            // 因此"回滚到一个本来就相同的值"和"回滚成功"在面板上一模一样，用户看到
            // 的是"回滚成功"而机器上什么都没变。其二，省掉一次 reload：edit() 每次
            // 成功都会让宿主 reconcile patches 并重载 Loader，回滚一份几百项的启用清单
            // 时，这些"写了等于没写"的调用是卡死的主要来源。
            if (changed.length === 0)
                return { written: 0, unchanged: true, previous };
            // configEditor.edit 会把配置设成 change() 的返回值，所以合并必须在这里
            // 做。负载没带的键保持本机原样——正是这一点让恢复不会抹掉它根本不知道
            // 的本机路径。
            const merged = deepMerge(previous, cleaned);
            await editWithReloadRetry(id, (currentValue) => deepMerge(currentValue, cleaned));
            // 核对：edit() 不抛错不代表值真的落地了。宿主在"家目录 patch 或命令行
            // 覆盖"这类情况下会把我们的值静默压回去，面板却会据此报成功。重读一次，
            // 只核对本次真的想改的键。
            const after = configEditor.configuration().find((item) => item.entry?.options?.id === id);
            if (after !== undefined) {
                const landed = deepMerge(after.inherited, after.override ?? {});
                const lost = changed.filter((key) => !isDeepStrictEqual(landed[key], merged[key]));
                if (lost.length > 0) {
                    fail('writer', 'APPLY_NOT_LANDED', `settings for '${id}' did not take effect: ${lost.sort().join(', ')}`);
                }
            }
            return { written: changed.length, unchanged: false, previous };
        },
        /**
         * 清空某个插件的用户配置，让它回到插件自己的默认值。
         *
         * `writePluginConfig` 是合并语义：负载没带的键保持本机原样。这对「恢复」是对的
         * ——恢复不该抹掉它根本不知道的本机路径。但对「回滚到某个快照」就不对了：
         * 用户点的是"回到那一刻"，那一刻没有的配置就该消失，否则回滚只会把值改回去，
         * 却把后来新加的东西一直留着，回滚完再恢复时这些残留还会被当成"本机有意保留"
         * 而不再写回。
         *
         * 只清 `override`，不动 `inherited`：用户自己的覆盖被撤掉，插件默认值仍在。
         * 目标是本机没装的插件时不报错而是如实返回 `missing`——换机器回滚时快照里
         * 的插件很可能本机就没有，那不是失败。
         *
         * @param {string} id profile 行 id。
         * @returns {Promise<{ cleared: number, unchanged?: true, missing?: true, previous: object }>}
         */
        async clearPluginConfig(id) {
            if (typeof id !== 'string' || id === '' || id === PLUGIN_ID) {
                fail('writer', 'INVALID_PLUGIN_ID', 'refusing to clear settings for this plugin or an empty id');
            }
            let entry;
            try {
                entry = requireEntry(id);
            }
            catch (error) {
                if (error?.code === 'ENTRY_NOT_FOUND')
                    return { cleared: 0, missing: true, previous: {} };
                throw error;
            }
            const row = configEditor.configuration().find((item) => item.entry === entry);
            const previous = row?.override ?? {};
            const keys = Object.keys(previous);
            // 本来就没有覆盖：这次清空什么都没做，不能记成"清掉了 N 项"。
            if (keys.length === 0)
                return { cleared: 0, unchanged: true, previous };
            // 把 override 收回空对象，等于让每个键都回落到插件的 inherited 值。
            await editWithReloadRetry(id, () => ({}));
            return { cleared: keys.length, previous };
        },
        /**
         * 切换本机功能开关。
         *
         * 和其他配置写入一样走 configEditor；features 是 volatile 的，改完立即生效。
         *
         * @param {string} id 功能 id。
         * @param {boolean} enabled 是否启用。
         * @returns {Promise<{ id: string, enabled: boolean }>}
         */
        async setFeatureFlag(id, enabled) {
            if (typeof enabled !== 'boolean')
                fail('writer', 'INVALID_FLAG', `feature flag ${String(id)} must be a boolean`);
            const entry = requireEntry(PLUGIN_ID);
            await configEditor.edit(entry, (currentValue) => {
                const current = isRecord(currentValue) ? currentValue : {};
                const features = isRecord(current.features) ? { ...current.features } : {};
                features[id] = enabled;
                return { ...current, features };
            });
            return { id, enabled };
        },
        /**
         * 列出本机的启用状态（bundle 与插件两级），已排除本插件。
         *
         * PluginInventoryEntry 没有 `id`，唯一稳定的标识是 `entryId`（
         * setPluginEnabled 收的也是它）。读 `p.id` 会得到 undefined，序列化时变成
         * 缺键，随后在校验时报
         * "[data] UNSUPPORTED_VALUE: ... at enabled-state.plugins[0].id"。
         *
         * @returns {Promise<{ bundles: Array<{ name: string, enabled: boolean }>, plugins: Array<{ id: string, enabled: boolean }> }>}
         */
        async listEnabledState() {
            if (pluginManager === undefined || typeof pluginManager.listBundles !== 'function') {
                fail('writer', 'PLUGIN_MANAGER_UNAVAILABLE', 'ctx.get("pluginManager") is required');
            }
            const [bundles, plugins] = await Promise.all([pluginManager.listBundles(), pluginManager.listPlugins()]);
            return {
                bundles: bundles
                    .filter((b) => b.name !== PLUGIN_ID && b.name !== 'dsh-settings-sync')
                    .map((b) => ({ name: b.name, enabled: b.enabled === true })),
                plugins: plugins
                    .map((p) => ({ id: p.entryId, enabled: p.enabled === true }))
                    .filter((p) => p.id !== PLUGIN_ID),
            };
        },
        /**
         * 已安装的包集合，带别的机器可以重放的安装来源。
         *
         * 只问已经掌握这些知识的 pluginManager：自己读 package.json 会重复实现它
         * 的路径处理和"什么算已安装"的判断。本插件被排除——恢复绝不能去安装或
         * 重新启用正在执行恢复的那个东西。
         *
         * @returns {Promise<Array<{ name: string, version: string, source: string, enabled: boolean }>>}
         */
        async listInventory() {
            if (pluginManager === undefined || typeof pluginManager.listBundles !== 'function') {
                fail('writer', 'PLUGIN_MANAGER_UNAVAILABLE', 'ctx.get("pluginManager") is required');
            }
            const bundles = await pluginManager.listBundles();
            return bundles
                .filter((bundle) => bundle.name !== 'dsh-settings-sync' && bundle.name !== PLUGIN_ID)
                .map((bundle) => ({
                name: bundle.name,
                version: bundle.version,
                source: bundle.source,
                enabled: bundle.enabled === true,
            }));
        },
        /**
         * 通过官方插件管理器安装一个记录下来的包。
         *
         * `saveExact` 让重放可复现；从不传 `approvedBuilds`，因此 pnpm 的构建脚本
         * 策略原样保留：想跑安装脚本的包会留给用户确认，而不是被悄悄放行。
         *
         * @param {string} spec 安装来源。
         * @param {{ enabled?: boolean }} [options]
         * @returns {Promise<object>} 管理器返回的安装结果。
         */
        async installBundle(spec, options) {
            if (typeof pluginManager?.installBundle !== 'function') {
                fail('writer', 'PLUGIN_MANAGER_UNAVAILABLE', 'installBundle unavailable on this Host');
            }
            const result = await pluginManager.installBundle(spec, {
                enabled: options?.enabled,
                saveExact: true,
            });
            return result;
        },
        /**
         * 撤销一次失败恢复装上的包。
         *
         * 没有这一步，回滚只把设置放回去，却把下载过的包全留在机器上，用户能看到
         * 一次本该被撤销的恢复留下的痕迹。卸载交给管理器自己的操作：它会拒绝自己
         * 认为不可卸载的包或仍在运行的 bundle，这些拒绝会被如实上报而不是强行绕过。
         *
         * @param {string} name 包名。
         * @returns {Promise<object>} 管理器结果；本插件自己直接跳过。
         */
        async removeBundle(name) {
            if (typeof pluginManager?.removeBundle !== 'function') {
                fail('writer', 'PLUGIN_MANAGER_UNAVAILABLE', 'removeBundle unavailable on this Host');
            }
            // 卸载正在运行的插件，等于删掉正在执行这段代码的程序本身。
            if (name === 'dsh-settings-sync' || name === PLUGIN_ID)
                return { skipped: true };
            return pluginManager.removeBundle(name);
        },
        /**
         * 启用或停用一个 bundle。
         *
         * @param {string} name 包名。
         * @param {boolean} enabled 是否启用。
         * @returns {Promise<object>}
         */
        async enableBundle(name, enabled) {
            if (typeof pluginManager?.setBundleEnabled !== 'function')
                fail('writer', 'PLUGIN_MANAGER_UNAVAILABLE', 'setBundleEnabled unavailable');
            // 绝不让恢复把本插件关掉：它就是正在运行的那一个。
            if (name === 'dsh-settings-sync' || name === PLUGIN_ID)
                return { skipped: true };
            return pluginManager.setBundleEnabled(name, enabled);
        },
        /**
         * 启用或停用一个插件条目。
         *
         * @param {string} id profile 行 id。
         * @param {boolean} enabled 是否启用。
         * @returns {Promise<object>}
         */
        async enablePlugin(id, enabled) {
            if (typeof pluginManager?.setPluginEnabled !== 'function')
                fail('writer', 'PLUGIN_MANAGER_UNAVAILABLE', 'setPluginEnabled unavailable');
            if (id === PLUGIN_ID)
                return { skipped: true };
            return pluginManager.setPluginEnabled(id, enabled);
        },
    };
    return writer;
}
