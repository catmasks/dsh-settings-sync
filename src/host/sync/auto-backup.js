/**
 * 定时调度：纯计时逻辑，定时器从外部注入。
 *
 * 用自调度而不是 setInterval，这样一次跑得慢也不会和下一次重叠，而且每轮都重新
 * 读取间隔。错误经 onError 上报，绝不从定时器回调里逃出来。
 *
 * 备份（推）与恢复（拉）是两条独立的时间线，因为用户可能希望任一方向无人值守。
 * 两者共用同一个 `createIntervalScheduler` 内核，行为不会各走各的。
 *
 * 启动时可以补跑一次：DSH 关掉时错过的周期不会自动累积，但重新打开后若已经
 * 过了一整个周期，就立刻跑一次再重新计时——用户关掉 DSH 不代表他不希望那次
 * 备份发生。补跑只做一次，错过的周期再多也只补这一回。
 */
import { AUTO_BACKUP_INTERVALS, AUTO_RESTORE_INTERVALS } from '../core/constants.js';
/** 默认的定时器实现。 */
const nodeTimers = {
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (handle) => clearTimeout(handle),
};
/**
 * 把任意输入收敛成允许的间隔值；不认识或关闭一律当 0。
 *
 * 这是失效安全的：手改过的配置不可能意外造出一个高频循环。
 *
 * @param {unknown} value 配置里的分钟数。
 * @param {readonly number[]} [allowed] 允许的取值清单。
 * @returns {number} 合法间隔，0 表示关闭。
 */
export function normalizeIntervalMinutes(value, allowed = AUTO_BACKUP_INTERVALS) {
    const minutes = typeof value === 'number' && Number.isFinite(value) ? value : 0;
    const match = allowed.find((candidate) => candidate === minutes);
    return match === undefined ? 0 : match;
}
/**
 * 分钟换算成毫秒（同样会先归一化）。
 *
 * @param {unknown} minutes 分钟数。
 * @param {readonly number[]} allowed 允许的取值清单。
 * @returns {number} 毫秒；0 表示关闭。
 */
export function intervalToMs(minutes, allowed) {
    return normalizeIntervalMinutes(minutes, allowed) * 60_000;
}
/**
 * 一次读出两个方向的间隔，省得 Host 每轮读两次配置。
 *
 * 0/0 是合法且常见的组合：两条线都关，插件就只在用户点按钮时动作。
 *
 * @param {unknown} backupMinutes 备份间隔。
 * @param {unknown} restoreMinutes 恢复间隔。
 * @returns {{ backup: number, restore: number }}
 */
export function normalizeAutoSchedules(backupMinutes, restoreMinutes) {
    const backup = normalizeIntervalMinutes(backupMinutes, AUTO_BACKUP_INTERVALS);
    const restore = normalizeIntervalMinutes(restoreMinutes, AUTO_RESTORE_INTERVALS);
    return { backup, restore };
}
/**
 * 一条时间线的通用实现。
 *
 * @param {{ getIntervalMinutes: () => unknown, run: () => Promise<unknown>, onError?: (error: unknown) => void, timers: typeof nodeTimers, allowed: readonly number[], getLastRunAt?: () => Promise<string | null> }} ports
 * @returns {{ start: (opts?: { catchUp?: boolean }) => void, stop: () => void, isRunning: () => boolean }}
 */
function createIntervalScheduler({ getIntervalMinutes, run, onError, timers, allowed, getLastRunAt }) {
    let handle = undefined;
    let running = false;
    /** 跑一轮，结束后（成功或失败）都从"此刻"重新计时。 */
    function fire() {
        if (!running)
            return;
        void run().then(() => { schedule(); }, (error) => {
            if (onError !== undefined) {
                try {
                    onError(error);
                }
                catch { /* 上报失败绝不能把定时器带崩 */ }
            }
            schedule();
        });
    }
    function schedule() {
        if (!running)
            return;
        const ms = intervalToMs(getIntervalMinutes(), allowed);
        if (ms <= 0) {
            handle = undefined;
            return;
        }
        handle = timers.setTimeout(() => {
            handle = undefined;
            fire();
        }, ms);
    }
    return {
        /**
         * @param {{ catchUp?: boolean }} [opts] `catchUp: true` 时，若距上次成功运行已经
         * 过去一整个周期，就立刻补跑一次，再重新计时。只补一次；错过的周期再多也不累积。
         * 配置变更引起的重启不要传它，否则改一次间隔就会多跑一次备份。
         */
        start(opts) {
            if (running)
                return;
            running = true;
            const ms = intervalToMs(getIntervalMinutes(), allowed);
            if (opts?.catchUp !== true || typeof getLastRunAt !== 'function' || ms <= 0) {
                schedule();
                return;
            }
            // 读时间可能要等域初始化完成，所以是异步的。期间 stop() 会把 running 置
            // 回 false，回调里再检查一次，避免给一个已经停掉的调度器补跑或排程。
            void Promise.resolve(getLastRunAt()).then((lastAt) => {
                if (!running)
                    return;
                if (typeof lastAt === 'string' && Number.isFinite(Date.parse(lastAt)) && Date.now() - Date.parse(lastAt) >= ms) {
                    fire();
                    return;
                }
                // 从没备份过、或还没到一整个周期：正常排程。
                schedule();
            }, () => {
                // 读时间失败不能阻止调度器工作，保守地按正常周期排程。
                if (running)
                    schedule();
            });
        },
        stop() {
            running = false;
            if (handle !== undefined)
                timers.clearTimeout(handle);
            handle = undefined;
        },
        isRunning() { return running; },
    };
}
/**
 * 备份线：按间隔把本机推到仓库。
 *
 * @param {{ getIntervalMinutes: () => unknown, runBackup: () => Promise<unknown>, onError?: (error: unknown) => void, timers?: typeof nodeTimers, allowed?: readonly number[], getLastRunAt?: () => Promise<string | null> }} ports
 * @returns {{ start: (opts?: { catchUp?: boolean }) => void, stop: () => void, isRunning: () => boolean }}
 */
export function createAutoBackup({ getIntervalMinutes, runBackup, onError, timers = nodeTimers, allowed = AUTO_BACKUP_INTERVALS, getLastRunAt, }) {
    return createIntervalScheduler({ getIntervalMinutes, run: runBackup, onError, timers, allowed, getLastRunAt });
}
/**
 * 恢复线：按间隔把仓库拉到本机。
 *
 * 与备份线分开，任一方向都能独立无人值守运行。
 *
 * @param {{ getIntervalMinutes: () => unknown, runRestore: () => Promise<unknown>, onError?: (error: unknown) => void, timers?: typeof nodeTimers, allowed?: readonly number[] }} ports
 * @returns {{ start: () => void, stop: () => void, isRunning: () => boolean }}
 */
export function createAutoRestore({ getIntervalMinutes, runRestore, onError, timers = nodeTimers, allowed = AUTO_RESTORE_INTERVALS, }) {
    return createIntervalScheduler({ getIntervalMinutes, run: runRestore, onError, timers, allowed });
}
