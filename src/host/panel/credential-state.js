/**
 * Host（探测 git）与面板（渲染）共用的凭据助手状态。
 *
 * 探测结果由 Host 写进插件私有存储域的 `credentialState` 通道，面板经同源
 * HTTP 状态接口读回——和 `syncResult` 走的是同一条通道，不占配置文件。
 * 这里存的只是助手的**名字**，绝不是凭据。
 */

/**
 * 组装一次成功的探测结果。
 *
 * @param {string[]} helpers 探测到的助手名。
 * @param {number} checkedAt 探测时刻（毫秒时间戳）。
 * @returns {{ ready: boolean, helpers: string[], checkedAt: number }}
 */
export function buildCredentialState(helpers, checkedAt) {
    if (!Number.isFinite(checkedAt)) {
        throw new RangeError(`checkedAt must be a finite number, received ${String(checkedAt)}`);
    }
    return { ready: helpers.length > 0, helpers: [...helpers], checkedAt };
}
/**
 * 组装一次失败的探测结果：`ready: null` 表示"不知道"，与"明确不可用"区分开。
 *
 * @param {number} checkedAt 探测时刻。
 * @returns {{ ready: null, helpers: string[], checkedAt: number }}
 */
export function buildCredentialFailureState(checkedAt) {
    if (!Number.isFinite(checkedAt)) {
        throw new RangeError(`checkedAt must be a finite number, received ${String(checkedAt)}`);
    }
    return { ready: null, helpers: [], checkedAt };
}
/**
 * 宽容的读取器：任何认不出的内容都返回 null，让面板回落到"未知"，而不是渲染出
 * 一个假的"已就绪"标记。
 *
 * @param {unknown} raw 配置字段里的原始字符串。
 * @returns {{ ready: boolean | null, helpers: string[], checkedAt: number } | null}
 */
export function parseCredentialState(raw) {
    if (typeof raw !== 'string' || raw === '')
        return null;
    let parsed;
    try {
        parsed = JSON.parse(raw);
    }
    catch {
        return null;
    }
    if (parsed === null || typeof parsed !== 'object')
        return null;
    const candidate = parsed;
    const ready = candidate.ready;
    if (ready !== true && ready !== false && ready !== null)
        return null;
    if (!Array.isArray(candidate.helpers))
        return null;
    if (!candidate.helpers.every((entry) => typeof entry === 'string'))
        return null;
    if (typeof candidate.checkedAt !== 'number' || !Number.isFinite(candidate.checkedAt))
        return null;
    return { ready, helpers: candidate.helpers, checkedAt: candidate.checkedAt };
}
