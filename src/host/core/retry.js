/**
 * 有上限的异步重试，用于预料之中会偶发失败的地方（写 volatile 字段、发布状态）。
 *
 * 只有失败才会重试；第一次就成功时不会排任何定时器。最后一次失败原样抛出，
 * 由调用方决定怎么报告。
 *
 * 重试间隔采用**指数退避**：第一次重试等 `delayMs`，之后每次翻倍，封顶于
 * `maxDelayMs`。固定间隔在下游持续拥塞时会以恒定频率猛撞，放大故障；指数退避
 * 让压力随失败次数迅速降下来。默认封顶 30 秒，避免极端情况下等待无界。
 *
 * 注意：在这里排一个重试，并不能让工作脱离当前的 AsyncLocalStorage 事务——
 * Node 会把活动的 store 传播进在其内部创建的定时器。要真正脱离，见
 * {@link createDetachedScope}。
 *
 * @param {() => Promise<unknown>} operation 要执行的操作。
 * @param {{ attempts: number, delayMs: number, maxDelayMs?: number, schedule?: (cb: () => void, ms: number) => void }} options
 *   总尝试次数（含首次）、首次重试前的等待毫秒数、退避上限，以及可注入的调度器
 *   （便于测试）。`delayMs` 为 0 时退避序列恒为 0（保持旧的零延迟语义）。
 * @returns {Promise<unknown>} 第一次成功的结果。
 */
import { redactError } from './errors.js';

export const DEFAULT_RETRY_MAX_DELAY_MS = 30_000;

export async function retryAsync(operation, options) {
    if (typeof operation !== 'function')
        throw new TypeError('operation must be a function');
    const { attempts, delayMs } = options;
    if (!Number.isInteger(attempts) || attempts < 1) {
        throw new RangeError(`attempts must be a positive integer, received ${String(attempts)}`);
    }
    if (!Number.isFinite(delayMs) || delayMs < 0) {
        throw new RangeError(`delayMs must be a non-negative number, received ${String(delayMs)}`);
    }
    const maxDelayMs = options.maxDelayMs ?? DEFAULT_RETRY_MAX_DELAY_MS;
    if (!Number.isFinite(maxDelayMs) || maxDelayMs < 0) {
        throw new RangeError(`maxDelayMs must be a non-negative number, received ${String(maxDelayMs)}`);
    }
    if (maxDelayMs < delayMs) {
        throw new RangeError('maxDelayMs must be greater than or equal to delayMs');
    }
    const schedule = options.schedule ?? ((callback, ms) => setTimeout(callback, ms));
    if (typeof schedule !== 'function') {
        throw new TypeError('schedule must be a function');
    }
    let lastError;
    let backoff = delayMs;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
        try {
            return await operation();
        }
        catch (error) {
            lastError = error;
            if (attempt >= attempts)
                break;
            await new Promise((resolve) => { schedule(resolve, backoff); });
            // 下一次重试的等待翻倍，但不超过上限。delayMs=0 时始终是 0，
            // 保持既有零延迟调用方（测试、即时重试）的语义不变。
            backoff = Math.min(backoff * 2, maxDelayMs);
        }
    }
    // 非 Error 的抛出值（字符串、对象）也要带上脱敏后的线索，别让调用方只看到
    // 一句无上下文的 "retry operation failed"。
    if (lastError instanceof Error)
        throw lastError;
    throw new Error(`retry operation failed: ${redactError(String(lastError))}`);
}
