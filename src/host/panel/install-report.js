/**
 * 安装报告的净化层。
 *
 * 这份数据从泛化的动作分发（类型上是 `unknown`）跨到设置面板，所以这里重新
 * 校验一遍而不是直接相信。畸形报告绝不能把释放按钮的监听器搞崩——那会让界面
 * 永远卡在"同步中"，出不来。
 */

/** 只留下非空字符串。 */
function names(value) {
    return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
}
/** 只留下同时带 name 与 reason 的条目。 */
function reasons(value) {
    if (!Array.isArray(value))
        return [];
    return value.filter((item) => (item !== null
        && typeof item === 'object'
        && typeof item.name === 'string'
        && typeof item.reason === 'string'));
}
/** 只留下同时带 name、local、remote 的版本漂移条目。 */
function drift(value) {
    if (!Array.isArray(value))
        return [];
    return value.filter((item) => (item !== null
        && typeof item === 'object'
        && typeof item.name === 'string'
        && typeof item.local === 'string'
        && typeof item.remote === 'string'));
}
/**
 * 收敛一份未知的安装报告；没什么可报时返回 undefined。
 *
 * 报告缺省意味着这次变更与包无关，面板必须渲染成"没有安装区块"，而不是一个
 * 空区块。
 *
 * @param {unknown} raw 动作返回体里的 installs。
 * @returns {{ installed: string[], failed: object[], skipped: object[], pendingBuilds: string[], drift: object[] } | undefined}
 */
export function sanitizeInstallReport(raw) {
    if (raw === null || typeof raw !== 'object')
        return undefined;
    const candidate = raw;
    return {
        installed: names(candidate.installed),
        failed: reasons(candidate.failed),
        skipped: reasons(candidate.skipped),
        pendingBuilds: names(candidate.pendingBuilds),
        drift: drift(candidate.drift),
    };
}
/**
 * 备份里有、但本机无处安放的设置——它们所属的插件没装。
 *
 * 这不算失败：恢复的其他部分照常应用了。但必须让用户看见，否则他会以为某个
 * 插件已经配置好，其实是被跳过了。
 *
 * @param {unknown} raw 动作返回体里的 settingsSkipped。
 * @returns {Array<{ name: string, reason: string }> | undefined}
 */
export function sanitizeSkippedSettings(raw) {
    if (!Array.isArray(raw))
        return undefined;
    // 条目按插件行 id 归类，所以 `id` 也算名字。
    const list = raw
        .filter((item) => item !== null && typeof item === 'object' && typeof item.reason === 'string')
        .map((item) => ({
        name: typeof item.name === 'string' ? item.name : item.id,
        reason: item.reason,
    }))
        .filter((item) => typeof item.name === 'string' && item.name !== '');
    return list.length === 0 ? undefined : list;
}
/**
 * 备份时因安全/身份策略被挡在仓库之外的设置键（同步缺口）。
 *
 * 每条形如 { id, keys }：`id` 是插件行 id，`keys` 是被剥掉的叶子键名。
 * 归一成面板能直接渲染的 { name, reason }，reason 交给客户端按 locale 决定。
 *
 * @param {unknown} raw 动作返回体里的 syncGaps。
 * @returns {Array<{ name: string, keys: string[] }> | undefined}
 */
export function sanitizeSyncGaps(raw) {
    if (!Array.isArray(raw))
        return undefined;
    const list = raw
        .filter((item) => item !== null && typeof item === 'object' && typeof item.id === 'string' && item.id !== '')
        .map((item) => ({
            name: item.id,
            keys: Array.isArray(item.keys) ? item.keys.filter((key) => typeof key === 'string') : [],
        }));
    return list.length === 0 ? undefined : list;
}
/**
 * 冲突两侧的内容差异，收紧成面板能直接渲染的形状。
 *
 * 这些行会原样显示在冲突卡片里，所以每一项都只放行已知的操作符；一段被手改过的
 * 负载不该能塞进任意文本、或者伪装成"未改动"的行。
 *
 * @param {unknown} raw 动作返回体里的 conflictDetails。
 * @returns {Array<object> | undefined}
 */
export function sanitizeConflictDetails(raw) {
    if (!Array.isArray(raw))
        return undefined;
    const list = raw
        .filter((item) => item !== null && typeof item === 'object' && typeof item.path === 'string' && item.path !== '')
        .map((item) => ({
        path: item.path,
        missing: item.missing === 'local' || item.missing === 'remote' ? item.missing : null,
        binary: item.binary === true,
        truncated: item.truncated === true,
        // 负载总量兜底触发：这条冲突只有路径、没有正文。面板必须明说"内容过大未展示"，
        // 不能让用户以为两边没差别。
        oversized: item.oversized === true,
        added: typeof item.added === 'number' && Number.isFinite(item.added) ? Math.max(0, Math.trunc(item.added)) : 0,
        removed: typeof item.removed === 'number' && Number.isFinite(item.removed) ? Math.max(0, Math.trunc(item.removed)) : 0,
        hunks: Array.isArray(item.hunks)
            ? item.hunks
                .filter((hunk) => hunk !== null && typeof hunk === 'object' && Array.isArray(hunk.lines))
                .map((hunk) => ({
                oldStart: typeof hunk.oldStart === 'number' ? Math.max(1, Math.trunc(hunk.oldStart)) : 1,
                newStart: typeof hunk.newStart === 'number' ? Math.max(1, Math.trunc(hunk.newStart)) : 1,
                lines: hunk.lines
                    .filter((line) => line !== null && typeof line === 'object' && typeof line.text === 'string'
                    && (line.op === ' ' || line.op === '-' || line.op === '+'))
                    .map((line) => ({ op: line.op, text: line.text })),
            }))
                .filter((hunk) => hunk.lines.length > 0)
            : [],
    }))
        .filter((item) => item.hunks.length > 0 || item.missing !== null || item.binary || item.oversized);
    return list.length === 0 ? undefined : list;
}
/**
 * 这次恢复会改什么，整理成面板确认步骤需要的形状。
 *
 * 预览存在的意义，是让恢复不再是一次点击下去、影响范围未知的操作。这里全都是
 * Host 只读算出来的信息，所以某个字段读不懂时降级为"不列出"，而不是假装会有
 * 这么一次改动。
 *
 * @param {unknown} raw 动作返回体里的 preview。
 * @returns {object | undefined}
 */
export function sanitizePreview(raw) {
    if (raw === null || typeof raw !== 'object')
        return undefined;
    const writes = Array.isArray(raw.writes)
        ? raw.writes
            // 空路径不是文件。留着只会渲染出一行用户看不懂、也没法确认的空白。
            .filter((item) => item !== null && typeof item === 'object' && typeof item.path === 'string' && item.path !== '')
            .map((item) => ({
            path: item.path,
            ...(typeof item.plugin === 'string' && item.plugin !== '' ? { plugin: item.plugin } : {}),
        }))
        : [];
    const installs = Array.isArray(raw.installs)
        ? raw.installs.filter((name) => typeof name === 'string' && name !== '')
        : [];
    const conflicts = Array.isArray(raw.conflicts)
        ? raw.conflicts.filter((path) => typeof path === 'string' && path !== '')
        : [];
    // 连接条数，以及恢复后需要重新填写的字段。两者都属于"恢复会改变的东西"，
    // 后者更是用户在某个服务器恢复回来却连不上之前，能得到的唯一提醒。
    const connections = raw.connections !== null && typeof raw.connections === 'object' && typeof raw.connections.count === 'number'
        ? {
            count: Math.max(0, Math.trunc(raw.connections.count)),
            withheld: Array.isArray(raw.connections.withheld)
                ? raw.connections.withheld
                    .filter((item) => item !== null && typeof item === 'object' && typeof item.key === 'string' && item.key !== '')
                    .map((item) => ({
                    key: item.key,
                    keys: Array.isArray(item.keys) ? item.keys.filter((key) => typeof key === 'string' && key !== '') : [],
                }))
                : [],
        }
        : undefined;
    const conflictDetails = sanitizeConflictDetails(raw.conflictDetails);
    // 从 git 树补登记、不在 manifest 里的历史孤儿文件（典型是一整棵旧 skills/）。
    // 它们也列在 writes 里，这里单独保留一份供面板标注"从仓库补回"。
    const orphans = Array.isArray(raw.orphans)
        ? raw.orphans.filter((path) => typeof path === 'string' && path !== '')
        : [];
    return {
        revision: typeof raw.revision === 'number' ? raw.revision : 0,
        writes,
        installs,
        conflicts,
        ...(orphans.length > 0 ? { orphans } : {}),
        ...(conflictDetails === undefined ? {} : { conflictDetails }),
        ...(connections === undefined ? {} : { connections }),
    };
}
/**
 * 净化仓库提交列表。
 *
 * 这些 sha 会原样回到 Host 当动作参数（回退到某个版本），所以形状必须在这里
 * 收紧：被手改过的负载不该能把任意字符串塞进 `git show` 的参数里。
 * 解析不出类型的老提交保留下来——它们仍然可以回退，只是面板上标成未标注版本。
 *
 * @param {unknown} raw `listCommits` 的返回值。
 * @returns {Array<{ sha: string, at: string, kind: string | null, revision: number | null, subject: string }>}
 */
export function sanitizeCommits(raw) {
    if (raw === null || typeof raw !== 'object' || !Array.isArray(raw.commits))
        return [];
    return raw.commits
        .filter((item) => item !== null && typeof item === 'object' && typeof item.sha === 'string' && /^[0-9a-f]{4,64}$/i.test(item.sha))
        .map((item) => ({
        sha: item.sha.toLowerCase(),
        at: typeof item.at === 'string' ? item.at : '',
        kind: item.kind === 'backup' || item.kind === 'restore' ? item.kind : null,
        revision: typeof item.revision === 'number' && Number.isInteger(item.revision) && item.revision >= 0 ? item.revision : null,
        subject: typeof item.subject === 'string' ? item.subject : '',
    }));
}
/**
 * 净化本地快照列表。
 *
 * 快照 id 会原样回到 Host 当作动作参数，所以这里只放行合法形状的 id：
 * 一个被手改过的 `syncState` 不该能把任意字符串塞进文件路径。
 *
 * @param {unknown} raw `listSnapshots` 的返回值。
 * @returns {Array<{ id: string, files: number, revision: number|null, generatedAt: string|null }>}
 */
export function sanitizeSnapshots(raw) {
    if (raw === null || typeof raw !== 'object' || !Array.isArray(raw.snapshots))
        return [];
    return raw.snapshots
        .filter((item) => item !== null && typeof item === 'object' && typeof item.id === 'string' && /^[A-Za-z0-9_.-]+$/.test(item.id))
        .map((item) => ({
        id: item.id,
        files: typeof item.files === 'number' ? Math.max(0, Math.trunc(item.files)) : 0,
        revision: typeof item.revision === 'number' ? item.revision : null,
        generatedAt: typeof item.generatedAt === 'string' && item.generatedAt !== '' ? item.generatedAt : null,
    }));
}
