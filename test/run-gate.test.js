import test from 'node:test';
import assert from 'node:assert/strict';
import { createRunGate } from '../src/host/core/run-gate.js';

/** 造一个可以被外部 resolve 的 promise，用来把任务卡在"正在跑"。 */
function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
}

test('a wait task queues behind the one already running', async () => {
    const gate = createRunGate();
    const first = deferred();
    const order = [];
    const a = gate.run(async () => {
        order.push('a-start');
        await first.promise;
        order.push('a-end');
        return 'a';
    }, { mode: 'wait' });
    const b = gate.run(async () => {
        order.push('b-start');
        return 'b';
    }, { mode: 'wait' });
    // b 必须还没开始：a 还卡着。
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.deepEqual(order, ['a-start']);
    first.resolve();
    assert.deepEqual(await a, { skipped: false, value: 'a' });
    assert.deepEqual(await b, { skipped: false, value: 'b' });
    assert.deepEqual(order, ['a-start', 'a-end', 'b-start']);
});

test('a skip task gives up immediately while one is running', async () => {
    const gate = createRunGate();
    const first = deferred();
    const ran = [];
    const a = gate.run(async () => {
        await first.promise;
        return 'a';
    }, { mode: 'wait' });
    const skipped = await gate.run(async () => {
        ran.push('b');
        return 'b';
    }, { mode: 'skip' });
    assert.deepEqual(skipped, { skipped: true });
    // 定时任务被跳过后，它的操作体一次都不能执行。
    assert.deepEqual(ran, []);
    first.resolve();
    await a;
});

test('a skip task runs when the gate is idle', async () => {
    const gate = createRunGate();
    const result = await gate.run(async () => 'only', { mode: 'skip' });
    assert.deepEqual(result, { skipped: false, value: 'only' });
});

test('a skip task also gives up while a wait task is still queued, not started', async () => {
    const gate = createRunGate();
    const first = deferred();
    const a = gate.run(async () => { await first.promise; return 'a'; }, { mode: 'wait' });
    // 第二个 wait 任务已入队但还没轮到它跑。
    const b = gate.run(async () => 'b', { mode: 'wait' });
    const skipped = await gate.run(async () => 'c', { mode: 'skip' });
    assert.deepEqual(skipped, { skipped: true });
    first.resolve();
    await a;
    await b;
});

test('a failed task does not block the ones behind it', async () => {
    const gate = createRunGate();
    await assert.rejects(gate.run(async () => { throw new Error('boom'); }), /boom/);
    const after = await gate.run(async () => 'ok');
    assert.deepEqual(after, { skipped: false, value: 'ok' });
});

test('isBusy stays true until every queued task settles', async () => {
    const gate = createRunGate();
    assert.equal(gate.isBusy(), false);
    const first = deferred();
    const a = gate.run(async () => { await first.promise; }, { mode: 'wait' });
    const b = gate.run(async () => { }, { mode: 'wait' });
    assert.equal(gate.isBusy(), true);
    first.resolve();
    await a;
    // b 还在跑（虽然它瞬间完成），要等它 settle 才算空闲。
    await b;
    assert.equal(gate.isBusy(), false);
});
