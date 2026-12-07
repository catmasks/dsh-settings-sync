/**
 * 脱离调用点的 AsyncLocalStorage 上下文。
 *
 * 只用 setTimeout / queueMicrotask / setImmediate 推迟工作，并不能离开
 * `AsyncLocalStorage.run()` 事务——Node 会把 store 传播进在其中创建的每一个
 * 后续任务。于是像 dsh-hmr 的 `runExclusive` 这种拒绝嵌套事务的守卫，在被推迟
 * 之后仍然会命中。`AsyncResource` 捕获的是构造它时的上下文，
 * `runInAsyncScope` 进入的也是那个上下文，而不是当前上下文。
 *
 * 用法：在没有事务的地方（apply 阶段、模块加载时）建好 scope，再从事务内部调用
 * 它，执行那些不该被算作该事务一部分的工作。
 */
import { AsyncResource } from 'node:async_hooks';
/**
 * 创建一个记住"当前调用点"异步上下文的 scope。
 *
 * @param {string} name 诊断用的资源名，会出现在 async_hooks 输出里。
 * @returns {{ run: <T>(operation: () => T) => T }} 脱离上下文执行函数的入口。
 */
export function createDetachedScope(name) {
    const resource = new AsyncResource(name);
    return {
        run(operation) {
            return resource.runInAsyncScope(operation);
        },
    };
}
