/**
 * 功能开关的纯逻辑：读取 volatile 配置、校验、守卫。
 *
 * 不碰任何服务、没有副作用，因此可以脱离 Host 单独测试。
 */
import { DEFAULT_FEATURE_FLAGS, FEATURE_IDS, SYNC_LAYER_IDS } from './constants.js';
import { fail } from './errors.js';
/** 开关是否打开；未配置时回落到默认值。未知 id 直接报错。 */
export function isFeatureEnabled(flags, id) {
    if (!FEATURE_IDS.includes(id))
        fail('feature', 'UNKNOWN_FEATURE', `unknown feature: ${String(id)}`);
    const current = flags[id];
    if (current === undefined)
        return DEFAULT_FEATURE_FLAGS[id];
    return current === true;
}
/**
 * 数据类别是否勾选。
 *
 * 未知 id 一律返回 false（fail closed）：这里只接受九类数据类别，
 * 旧的 `join/backup/restore/resolve` 动作闸门早已从面板移除，不再参与判断。
 * 动作本身是否可做由 guardFeature + "至少有一层数据开着"决定，而不是靠往这里
 * 传动作 id。
 */
export function isDataEnabled(flags, id) {
    if (!FEATURE_IDS.includes(id))
        return false;
    return isFeatureEnabled(flags, id);
}
/** 兼容旧的守卫调用：数据类别关掉就报错，动作 id 则永远放行。 */
export function guardFeature(flags, id) {
    if (FEATURE_IDS.includes(id) && !isFeatureEnabled(flags, id))
        fail('feature', 'FEATURE_DISABLED', `data category is disabled: ${id}`);
}
/** 是否至少有一层数据开着。 */
export function hasSyncLayer(flags) {
    return SYNC_LAYER_IDS.some((id) => isFeatureEnabled(flags, id));
}
/** 所有同步层都关着就抛错：此时备份或恢复无事可做。 */
export function guardSyncLayers(flags) {
    if (!hasSyncLayer(flags))
        fail('feature', 'NO_SYNC_LAYER', `no enabled sync layer (${SYNC_LAYER_IDS.join(', ')})`);
}
/**
 * 把配置里的开关拍平成普通对象。
 *
 * 配置项在 Host 里可能是 schemastery 的 slot（有 get()），也可能已是普通值，
 * 两种都要认。
 */
export function readFeatureFlags(config) {
    const result = {};
    for (const id of FEATURE_IDS) {
        const features = config?.features;
        const slot = (features !== null && typeof features === 'object' && !Array.isArray(features))
            ? features[id]
            : undefined;
        const maybeSlot = slot;
        const value = (slot !== null && typeof slot === 'object' && typeof maybeSlot?.get === 'function')
            ? maybeSlot.get()
            : slot;
        result[id] = (value === undefined ? DEFAULT_FEATURE_FLAGS[id] : value) === true;
    }
    return result;
}
