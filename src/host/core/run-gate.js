// 串行闸门：同一时刻只允许一次同步在跑。
//
// 四条路径都会写工作区、写设置、推提交：
//   - 面板手动动作（备份/恢复/回滚/生成快照/join/resolve）
//   - 定时备份
//   - 定时恢复
//   - 排队设置的补写
//
// 它们以前各跑各的。手动动作之间有一道 `actionRun !== undefined` 的闸，但那只挡住
// 第二次点击；定时线到点了照样开跑，于是「用户正点恢复，定时备份同时推一个提交」
// 真的会发生。两路同时写 `state.set({ revision, fileHashes })` 会互相覆盖基线，
// 同时 `commitAndPush` 会让后一个提交基于过期快照，轻则 non-fast-forward，重则
// 把对方刚写进去的内容当成"本机已删除"扫掉。
//
// 语义分两种，因为两条线的"错过"代价不同：
//   - `wait`：手动动作。用户点了就该发生，排队等前一个跑完。
//   - `skip`：定时任务。错过这一轮无所谓，下一轮还会来；插进别人正在做的事中间
//     才是灾难。所以直接放弃本轮，由调用方如实上报"跳过了"。
export function createRunGate() {
    // 在跑的 + 已排队还没开始的。只用 `running` 判断不够：一个 wait 任务刚入队、
    // 还没轮到它跑时 `running` 仍是 false，skip 会误以为空闲而插到它前面。
    let pending = 0;
    let queue = Promise.resolve();
    /** 当前是否有一次同步在跑或排队等跑。 */
    function isBusy() {
        return pending > 0;
    }
    /**
     * 排队执行。`wait` 模式下即使当前有任务也会等到它结束；
     * `skip` 模式在忙时立刻返回 `{ skipped: true }`，不执行。
     *
     * @param {() => Promise<unknown>} operation
     * @param {{ mode?: 'wait' | 'skip' }} [options]
     */
    function run(operation, options = {}) {
        if (options.mode === 'skip' && pending > 0) {
            return Promise.resolve({ skipped: true });
        }
        pending += 1;
        // 串成一条链：每个任务都在前一个 settle 之后才开始，失败不阻断后面的任务。
        const result = queue.then(async () => {
            try {
                return { skipped: false, value: await operation() };
            }
            finally {
                pending -= 1;
            }
        });
        queue = result.then(() => undefined, () => undefined);
        return result;
    }
    return { run, isBusy };
}
