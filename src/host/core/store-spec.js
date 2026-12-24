/**
 * 插件私有状态的存储域声明。
 *
 * 记录 schema 用 zod——这是 dsh-storage-domain 文档里指定的类型。`defineDomain()`
 * 辅助函数在 DSH 的 asar 内部，bundle 里 import 不到，但 `open()` 只消费一个普通
 * 的 spec 对象（已从 dsh-storage-domain/lib/index.js 核实），所以这里直接声明。
 */
import { z } from 'zod';
import { DOMAIN_NAME, DOMAIN_VERSION, SCHEMA_VERSION } from './constants.js';
const stateSchema = z.strictObject({
    schemaVersion: z.number().int(),
    machineId: z.string().nullable(),
    revision: z.number().int().min(0),
    remoteHeadSha: z.string().nullable(),
    // 定时恢复用这个字段判断"本机已经恢复过远端哪个版本"，避免同一版本重复恢复。
    // 与 remoteHeadSha 分开：后者在备份路径里兼作"是否曾推送"的语义（null=从未推送），
    // 回滚清理时不能碰它，否则下次备份会把回滚后的旧内容当成首次推送覆盖远端。
    lastRestoredHead: z.string().nullable(),
    fileHashes: z.record(z.string(), z.string()),
    workspacePath: z.string().nullable(),
    repo: z.string().nullable(),
    lastSyncAt: z.string().nullable(),
});
export const initialState = {
    schemaVersion: SCHEMA_VERSION,
    machineId: null,
    revision: 0,
    remoteHeadSha: null,
    lastRestoredHead: null,
    fileHashes: {},
    workspacePath: null,
    repo: null,
    lastSyncAt: null,
};
const rollbackSchema = z.strictObject({
    createdAt: z.string(),
    kind: z.string(),
    payload: z.record(z.string(), z.unknown()),
});
const journalSchema = z.strictObject({
    steps: z.array(z.string()),
    cursor: z.number().int().min(0),
    status: z.enum(['started', 'done', 'rolled-back', 'aborted']),
});
/**
 * 恢复时目标插件还没加载、因此暂时写不进去的设置。
 *
 * 存下来而不是丢掉：全新机器上恢复会顺手安装插件，Host 回的是
 * "restart-required"，配置目标要到下次启动才存在。没有这张表，用户就得恢复两次。
 *
 * 表名必须满足 dsh-storage 的 UNIT_NAME_RE（`^[a-z][a-z0-9_]*$`），所以叫
 * `pending_settings` 而不是 `pendingSettings`：驼峰名在定义域时就会被拒，
 * 而这个错误只会在用户机器上运行时才暴露。
 */
const pendingSettingSchema = z.strictObject({
    config: z.record(z.string(), z.unknown()),
    reason: z.string(),
    queuedAt: z.string(),
    revision: z.number().int().min(0),
});
/**
 * 远端操作历史：每次成功的推送与恢复各记一条。
 *
 * 这是面板「远端历史」卡片的数据源——用户要知道的是"什么时候推了、什么时候拉了"，
 * 而不是一个抽象的"上次同步时间"。键用 `${at}-${随机串}` 保证同毫秒内也能排序，
 * 表本身由 local-state 按上限裁剪。
 */
const syncHistorySchema = z.strictObject({
    at: z.string(),
    kind: z.enum(['backup', 'restore', 'snapshot', 'rollback']),
    revision: z.number().int().min(0),
    // 这次操作成没成：成功为 true，失败为 false（失败时 error 有意义）。
    ok: z.boolean(),
    // 失败原因。只在 ok === false 时有意义，成功时省掉这个键。
    error: z.string().optional(),
});
/**
 * 正在进行的面板动作。
 *
 * 单行表，键恒为 `current`。它存在的唯一理由是**装包会 reload 宿主，连带把本插件
 * 重建**：恢复/回滚的第一步就是启用或安装 bundle，那一刻发起动作的这个实例被销毁，
 * 新的实例内存里空空如也。如果"有没有动作在跑"只存在内存里，新实例就会向面板
 * 发布 `running: false`，进度对话框当场消失、界面退回设置页——而真正在写配置的
 * 工作还在继续。用户看到的就是「插件装完弹窗就没了，后面全在设置页里」。
 *
 * 所以进度通道的内存状态之外，还要有一份落在磁盘上的、熬得过 reload 的记录。
 * 新实例启动时读它，就能继续声称"有动作在跑"，直到动作真正结束（或被判定为死掉）。
 *
 * `beatAt` 是判断生死的唯一依据：动作每 `PROGRESS_HEARTBEAT_MS` 更新一次。
 * 不动了就不再声称在跑，否则一次失败会永久锁死面板。
 */
const activeActionSchema = z.strictObject({
    nonce: z.number(),
    id: z.string(),
    startedAt: z.string(),
    beatAt: z.string(),
});
/** 单行表的键。存域要求键是字符串，用固定名比随机 id 更省事也更好读。 */
export const ACTIVE_ACTION_KEY = 'current';
/**
 * 定时调度器的落盘状态。
 *
 * 只记一件事：上一次成功备份是什么时候。启动时的"补跑一次"要拿它和当前间隔比，
 * 超过一整个周期就立刻补一次。之所以不复用 global 的 `lastSyncAt`，是因为那个字段
 * 备份与恢复都会写——一次恢复会把"上次备份"洗成刚刚，于是关掉 DSH 很久之后再打开
 * 就永远补不了备份。也不复用 `sync_history`：它按上限裁剪，而且手动备份也记在里面，
 * 语义比"上一次成功备份"宽。
 */
const schedulerStateSchema = z.strictObject({
    lastBackupAt: z.string().nullable(),
});
/** 调度器状态也是单行表，键固定。 */
export const SCHEDULER_STATE_KEY = 'current';
/**
 * 面板运行时通道（Host → 面板的活数据）。
 *
 * 键是 `PANEL_CHANNELS` 里的 snake_case 通道名，`value` 是已经过净化与归一化的
 * JSON 字符串。`z.string()` 只约束容器类型；内容由各发布点与客户端读取器各自校验，
 * 避免把整份面板协议在宿主 schema 里再抄一遍。
 */
const panelChannelSchema = z.strictObject({
    value: z.string(),
    at: z.number().int().nonnegative(),
});
/** 组装交给 `storageDomain.open()` 的完整域声明。 */
export function createDomainSpec() {
    return {
        name: DOMAIN_NAME,
        version: DOMAIN_VERSION,
        global: { schema: stateSchema, initial: initialState },
        tables: {
            rollback: { valueSchema: rollbackSchema },
            journal: { valueSchema: journalSchema },
            pending_settings: { valueSchema: pendingSettingSchema },
            sync_history: { valueSchema: syncHistorySchema },
            active_action: { valueSchema: activeActionSchema },
            scheduler_state: { valueSchema: schedulerStateSchema },
            panel_channel: { valueSchema: panelChannelSchema },
        },
    };
}
