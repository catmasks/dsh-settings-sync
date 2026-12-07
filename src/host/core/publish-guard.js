/**
 * 判断一份要写进 volatile 字段的载荷，和上次写出去的相比有没有实质变化。
 *
 * 为什么需要它：volatile 字段写进配置条目后，宿主会把 patch 落盘并发出
 * `app-boot/config-reload`。只要有监听器在这个事件里再发布一次状态，就形成
 * "发布 → 落盘 → config-reload → 再发布"的闭环。载荷里带时间戳（`checkedAt`、
 * `at`）时，每一轮的内容都"不同"，闭环永远不会自己停下——宿主会不停 reconcile
 * patches、reload Loader，整台 DSH 卡到鼠标一直转圈。
 *
 * 所以比较时剔除那些"说明这次读于何时"的字段：它们不是状态，只是测量时刻。
 * 剔除后内容一样，就没有写的必要，也就没有下一次 config-reload。
 */

/**
 * @param {readonly string[]} dropKeys 比较时忽略的字段名（时间戳一类）
 */
export function createPublishGuard(dropKeys = []) {
    const ignored = new Set(dropKeys);
    let last;

    /** 这份载荷和上次成功写出去的相比，是不是只是时间戳变了。 */
    function isDuplicate(payload) {
        if (last === undefined) return false;
        return signatureOf(payload, ignored) === last;
    }

    /** 写入成功之后调用。失败时不要调：那会让一次瞬时失败被永久当成"已发布"。 */
    function remember(payload) {
        last = signatureOf(payload, ignored);
    }

    return { isDuplicate, remember };
}

/**
 * 载荷的稳定签名。
 *
 * 两点都不能含糊：
 * - 键顺序不影响签名。replacer 方案依赖调用方永远按同一顺序构造对象；一旦
 *   同一份内容换了个插入顺序，就会误判成"变化"，重新发布 → config-reload →
 *   再发布，正是这个模块要消灭的闭环。
 * - 只剔除**根对象**上被点名的键。`at` 这一类的含义是"这次读于何时"，只有根
 *   上的那个时间戳是测量时刻；每条 commit 里的 `at` 是提交本身的数据，跟着
 *   内容一起变。用 replacer 在任意深度剔除会把真正的数据也抹掉。
 */
function canonical(value) {
    if (value === null || typeof value !== 'object')
        return value;
    if (Array.isArray(value))
        return value.map(canonical);
    const out = {};
    for (const key of Object.keys(value).sort())
        out[key] = canonical(value[key]);
    return out;
}

export function signatureOf(payload, ignored = new Set()) {
    const root = {};
    for (const key of Object.keys(payload ?? {})) {
        if (!ignored.has(key))
            root[key] = payload[key];
    }
    return JSON.stringify(canonical(root));
}
