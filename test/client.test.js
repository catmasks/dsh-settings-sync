// 客户端那一半的冒烟测试。
//
// client.js 是构建产物、由 <script> 注入、且依赖 React 与 __ModuleLoader__，
// 三条都不适合直接 import。这里用一个最小的 vm 沙箱把它跑起来：
// 假 React 只实现 createElement 与四个 hooks，假 ctx 只实现 apply 真正用到的服务。
// 目的不是替代浏览器里的验证，而是保证「构建产物能注册、能渲染、不抛异常」这条底线。

import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { messages } from "../src/client/core/locale.js";

const root = dirname(dirname(fileURLToPath(import.meta.url)));

/** 极简 React：createElement 返回普通对象，hooks 用调用序号取值。 */
function fakeReact() {
  const slots = [];
  const ranEffects = new Set();
  // effect 里的同步异常 / 异步 rejection 收集起来交给测试断言。
  // 之前这里直接 catch(() => {}) 吞掉，effect 里的 ReferenceError 会让
  // 「every tab renders without throwing」变成假绿——组件本体没抛，effect 悄悄挂了。
  const effectErrors = [];
  let cursor = 0;
  // 只重置 hook 游标；已跑过的 effect 不重置，模拟 React「mount 时跑一次」。
  const reset = () => {
    cursor = 0;
  };
  const next = () => {
    const index = cursor;
    cursor += 1;
    return index;
  };
  const React = {
    createElement: (type, props, ...children) => ({
      type,
      props: props || {},
      children,
    }),
    useState: (initial) => {
      const index = next();
      if (!(index in slots)) slots[index] = typeof initial === "function" ? initial() : initial;
      return [slots[index], (value) => {
        slots[index] = typeof value === "function" ? value(slots[index]) : value;
      }];
    },
    useRef: (initial) => {
      const index = next();
      if (!(index in slots)) slots[index] = { current: initial };
      return slots[index];
    },
    useEffect: (fn) => {
      const index = next();
      if (fn && !ranEffects.has(index)) {
        ranEffects.add(index); // 只跑一次，模拟真实 React 的 mount，避免 setInterval 重复。
        try {
          const result = fn();
          if (result && typeof result.then === "function")
            result.catch((error) => effectErrors.push(error));
        } catch (error) {
          effectErrors.push(error);
        }
      }
    },
    useCallback: (fn) => {
      next();
      return fn;
    },
  };
  return { React, reset, effectErrors };
}

/** 假 react-dom：portal 直接调用，不真的挂载。 */
const fakeReactDom = {
  createPortal: (node) => node,
};

/**
 * 在沙箱里执行构建产物，返回它注册进 __ModuleLoader__ 的那份注册信息。
 */
function loadClient() {
  const source = readFileSync(join(root, "client.js"), "utf8");
  const { React, reset, effectErrors } = fakeReact();
  const registrations = [];
  const sandbox = {
    console,
    // client.js 在 vm 里执行，没有浏览器定时器。用即时版本：探测轮询（每次 300ms）
    // 在测试里无需真的等待，readGitEnvironment 第一轮就会返回非 null 而提前结束。
    setTimeout: (fn) => {
      fn();
      return 0;
    },
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    document: {
      body: { appendChild: () => {}, removeChild: () => {} },
    },
    window: {
      __ModuleLoader__: {
        load: (registration) => registrations.push(registration),
      },
    },
  };
  const context = vm.createContext(sandbox);
  vm.runInContext(source, context, { filename: "client.js" });
  const require = (specifier) => {
    if (specifier === "react") return React;
    if (specifier === "react-dom") return fakeReactDom;
    throw new Error(`unexpected require: ${specifier}`);
  };
  assert.equal(registrations.length, 1, "client.js 应当注册且只注册一次");
  const registration = registrations[0];
  assert.equal(registration.id, "dsh-settings-sync");
  assert.equal(typeof registration.factory, "function");
  return { exports: registration.factory(require), reset, effectErrors };
}

/** 假 ctx：只实现 apply 真正碰到的服务。 */
function fakeCtx(options = {}) {
  const registered = [];
  const setCalls = [];
  const locale = {
    register: () => {},
    bind: () => (key) => key,
  };
  // 共享同一个 form 对象，set 调用才会累积到 setCalls 上——
  // 「只在打开设置页时探测」这条测试就是靠它断言探测时机。
  const form = {
    getSnapshot: () => ({
      status: "ready",
      value: options.value || {},
      fields: [],
      writable: true,
    }),
    mutate: async () => ({ ok: true }),
    set: async (key, value) => {
      setCalls.push([key, value]);
      return true;
    },
    subscribe: () => () => {},
  };
  const ctx = {
    effect: (fn) => fn(),
    locale,
    configForms: {
      get: () => form,
    },
    remote: {
      settings: {
        describe: async () => ({
          ok: true,
          value: {
            namespaces: [
              {
                ns: "settings-sync",
                value: {
                  syncState: JSON.stringify({
                    revision: 2,
                    hasBaseline: true,
                    remoteHead: "abc",
                    // 真实载荷永远带这个字段（publishSyncState 每次都发）；
                    // null 表示本机从未同步过，面板据此提示定时备份为何不跑。
                    lastSyncAt: "2026-12-03T05:00:00.000Z",
                    pending: [],
                    snapshots: [
                      {
                        id: "2026-12-03T03-45-08-606Z",
                        files: 19,
                        revision: 3,
                        generatedAt: "2026-12-03T03:45:08.606Z",
                      },
                    ],
                    history: [
                      {
                        id: "h-restore",
                        at: "2026-12-03T05:00:00.000Z",
                        kind: "restore",
                        revision: 3,
                      },
                      {
                        id: "h-rollback",
                        at: "2026-12-03T04:45:00.000Z",
                        kind: "rollback",
                        revision: 3,
                      },
                      {
                        id: "h-snapshot",
                        at: "2026-12-03T04:30:00.000Z",
                        kind: "snapshot",
                        revision: 3,
                      },
                      {
                        id: "h-backup",
                        at: "2026-12-03T03:45:08.606Z",
                        kind: "backup",
                        revision: 3,
                      },
                    ],
                    action: { id: "restore-snapshot", running: true, nonce: 7 },
                    // 排队等插件的设置：这是活数据，插件装上、队列排空之后它就会变成空数组。
                    pendingSettings: [
                      { id: "dsh-pet", reason: "plugin is not installed on this machine" },
                      { id: "legacy" },
                    ],
                    pendingFlush: { applied: 2, at: Date.now() },
                  }),
                  syncResult: JSON.stringify({ nonce: 1, status: "backed-up" }),
                  syncProgress: JSON.stringify({
                    nonce: 1,
                    phase: "packing",
                    total: 3,
                    done: 1,
                    current: "dsh-pet",
                    at: 1,
                  }),
                  credentialState: JSON.stringify({
                    ready: true,
                    helpers: ["manager"],
                    checkedAt: 1,
                  }),
                  gitEnvironment: JSON.stringify({
                    configuredExecutable: "",
                    resolvedExecutable: "git",
                    version: "2.50.0",
                    error: null,
                  }),
                  openLogsState: JSON.stringify({
                    ok: true,
                    at: 1,
                  }),
                  // 远端页的历史来自仓库的提交记录，而不是上面的 syncState.history。
                  commits: JSON.stringify({
                    commits: [
                      {
                        sha: "aaaa1111bbbb2222",
                        at: "2026-12-03T05:00:00.000Z",
                        kind: "restore",
                        revision: 3,
                        subject: "settings-sync: restore r3",
                      },
                      {
                        sha: "cccc3333dddd4444",
                        at: "2026-12-03T03:45:08.606Z",
                        kind: "backup",
                        revision: 3,
                        subject: "settings-sync: backup r3",
                      },
                      {
                        sha: "eeee5555ffff6666",
                        at: "2026-12-02T01:00:00.000Z",
                        kind: null,
                        revision: null,
                        subject: "settings-sync: update sync data",
                      },
                    ],
                    at: 1,
                  }),
                },
              },
            ],
          },
        }),
      },
      directoryPicker: {
        pick: async () => ({ ok: true, value: "/tmp" }),
        list: async () => ({ ok: true, value: { home: "/home/me" } }),
      },
    },
    slots: {
      inject: (name, fn) => fn(),
      register: (meta, component) => {
        registered.push({ meta, component });
        return { dispose: () => {} };
      },
    },
  };
  return { ctx, registered, setCalls };
}

test("client.js registers a settings section and exposes the expected inject list", () => {
  const { exports } = loadClient();
  assert.deepEqual([...exports.inject], [
    "slots",
    "locale",
    "configForms",
    "remote",
    "remote.settings",
    "remote.directoryPicker",
  ]);
  assert.equal(typeof exports.apply, "function");
});

test("apply registers one section whose injected readers all exist", () => {
  const { exports, reset } = loadClient();
  const { ctx, registered } = fakeCtx();
  reset();
  exports.apply(ctx);
  const section = registered.find((item) => item.meta.name === "settings.section");
  assert.ok(section, "应当注册 settings.section");
  const { meta, component } = section;
  assert.equal(meta.id, "settings-sync");
  assert.equal(meta.order, 30);
  assert.equal(typeof component, "function");
  const injected = meta.inject();
  for (const key of [
    "form",
    "pickDirectory",
    "getHome",
    "readSyncResult",
    "readSyncState",
    "readSyncProgress",
    "readCredentialState",
    "readGitEnvironment",
    "readOpenLogsState",
  ]) {
    assert.ok(key in injected, `injected.${key} 缺失`);
  }
});

test("settings nav icon is a GitHub mark registered under the section id", () => {
  const { exports, reset } = loadClient();
  const { ctx, registered } = fakeCtx();
  reset();
  exports.apply(ctx);
  const icon = registered.find((item) => item.meta.name === "settings.section.icon");
  assert.ok(icon, "应当注册 settings.section.icon");
  assert.equal(icon.meta.id, "settings-sync", "图标 id 必须和 section id 一致");
  assert.equal(typeof icon.component, "function");
  // 真正渲染图标：必须是 currentColor 的 svg + GitHub 标记路径。
  const tree = icon.component({ size: 16 });
  assert.equal(tree.type, "svg");
  assert.equal(tree.props.fill, "currentColor");
  assert.equal(tree.props.viewBox, "0 0 24 24");
  assert.equal(tree.props.width, 16);
  const path = flatten(tree).find((node) => node.type === "path");
  assert.ok(path, "图标应当有一条 path");
  assert.match(path.props.d, /^M12 \.297/, "应当是 GitHub (Simple Icons) 标记");
});

test("readers normalise the volatile payloads", async () => {
  const { exports, reset } = loadClient();
  const { ctx, registered } = fakeCtx();
  reset();
  exports.apply(ctx);
  const injected = registered[0].meta.inject();

  const state = await injected.readSyncState();
  assert.equal(state.revision, 2);
  assert.equal(state.hasBaseline, true);
  assert.equal(state.remoteEmpty, false);
  assert.equal(state.lastSyncAt, "2026-12-03T05:00:00.000Z");
  assert.equal(state.snapshots.length, 1);
  assert.equal(state.snapshots[0].id, "2026-12-03T03-45-08-606Z");
  assert.equal(state.snapshots[0].files, 19);
  assert.equal(state.history.length, 4);
  assert.equal(state.history[0].id, "h-restore");
  assert.equal(state.history[0].kind, "restore");
  assert.equal(state.history[0].revision, 3);
  // 缺 ok 字段的旧记录读出来必须是成功，不能被当成失败。
  assert.equal(state.history[0].ok, true);
  assert.equal(state.history[0].error, null);
  assert.equal(state.history[1].id, "h-rollback");
  assert.equal(state.history[1].kind, "rollback");
  assert.equal(state.history[2].id, "h-snapshot");
  assert.equal(state.history[2].kind, "snapshot");
  assert.equal(state.history[3].id, "h-backup");
  // nonce 必须穿过 readers。面板靠它认出「重挂之前那个动作」的结果；
  // 这里漏掉，认领逻辑永远拿到 null，等于整段没写。
  assert.equal(state.action.nonce, 7);
  assert.equal(state.action.id, "restore-snapshot");
  assert.equal(state.action.running, true);
  // 排队设置是列表，不是一句话。旧记录可能没有 reason，也要照样列出来。
  // 逐项取值断言，不用 deepEqual：这个数组来自 vm 沙箱里的另一个 realm，
  // 原型不同，deepStrictEqual 会误报「structure 相同但不相等」。
  assert.equal(state.pendingSettings.length, 2);
  assert.equal(state.pendingSettings[0].id, "dsh-pet");
  assert.equal(
    state.pendingSettings[0].reason,
    "plugin is not installed on this machine",
  );
  assert.equal(state.pendingSettings[1].id, "legacy");
  assert.equal(state.pendingSettings[1].reason, null);
  assert.equal(state.pendingFlush.applied, 2);
  assert.equal(
    typeof state.pendingFlush.at,
    "number",
    "the flush notice needs a timestamp or the panel has no way to retire it",
  );

  const progress = await injected.readSyncProgress();
  assert.equal(progress.phase, "packing");
  assert.equal(progress.done, 1);

  const credential = await injected.readCredentialState();
  assert.equal(credential.ready, true);
  assert.deepEqual([...credential.helpers], ["manager"]);

  const environment = await injected.readGitEnvironment();
  assert.equal(environment.resolvedExecutable, "git");
  assert.equal(environment.error, null);

  const logs = await injected.readOpenLogsState();
  assert.equal(logs.ok, true);
  assert.equal(logs.at, 1);

  const home = await injected.getHome();
  assert.equal(home, "/home/me");
});

/**
 * 递归展开函数组件，直到只剩宿主元素。
 *
 * 只渲染顶层 div 是不够的：视图都是函数组件，内部少一个 import 或漏解构一个
 * 字段，顶层照样返回 div，浏览器里却是整块空白。这里把每个函数组件真的调用一遍，
 * 让 ReferenceError 在测试里就炸出来。
 */
function renderDeep(node, reset) {
  if (node === null || node === undefined || typeof node === "boolean") return null;
  if (Array.isArray(node)) return node.map((child) => renderDeep(child, reset));
  if (typeof node !== "object") return node;
  if (typeof node.type === "function") {
    reset();
    return renderDeep(node.type(node.props), reset);
  }
  return { ...node, children: (node.children || []).map((child) => renderDeep(child, reset)) };
}

/** 把展开后的树压平，方便按 type 找按钮。 */
function flatten(node, out = []) {
  if (Array.isArray(node)) {
    for (const child of node) flatten(child, out);
    return out;
  }
  if (!node || typeof node !== "object") return out;
  out.push(node);
  flatten(node.children, out);
  return out;
}

test("every tab renders without throwing", async () => {
  const { exports, reset, effectErrors } = loadClient();
  const { ctx, registered } = fakeCtx();
  reset();
  exports.apply(ctx);
  const injected = registered[0].meta.inject();

  reset();
  const tree = registered[0].component({ ...injected, t: (key) => key });
  assert.equal(tree.type, "div");
  assert.ok(tree.children.length > 0, "面板应当渲染出内容");

  const tabs = flatten(tree).filter(
    (node) => node.type === "button" && node.props.role === "tab",
  );
  assert.equal(tabs.length, 4, "面板应当有四个标签页");

  for (const button of tabs) {
    button.props.onClick();
    reset();
    const label = String(button.children.join(""));
    // 渲染失败会抛 ReferenceError，这正是要拦住的回归。
    const rendered = renderDeep(
      registered[0].component({ ...injected, t: (key) => key }),
      reset,
    );
    const nodes = flatten(rendered);
    assert.ok(nodes.length > 1, `标签页 ${label} 应当渲染出内容`);
  }
  // effect 里的同步异常与异步 rejection 都要冒出来：之前 fake useEffect 用
  // catch(() => {}) 吞掉，effect 内的 ReferenceError 会让这个测试假绿。
  await Promise.resolve();
  assert.deepEqual(effectErrors, [], "effect 不应抛出未捕获的异常");
});

test("tab bar sticks to the top and the action bar sticks to the bottom", () => {
  const { exports, reset } = loadClient();
  const { ctx, registered } = fakeCtx({ value: {} });
  reset();
  exports.apply(ctx);
  const injected = registered[0].meta.inject();

  reset();
  const tree = registered[0].component({ ...injected, t: (key) => key });
  const nodes = flatten(tree);

  // 顶部标签栏：role=tablist 的容器必须是 sticky 且 top:0。
  const tabList = nodes.find((node) => node.props?.role === "tablist");
  assert.ok(tabList, "应当有标签栏容器");
  assert.equal(tabList.props.style.position, "sticky", "标签栏要固定在顶部");
  assert.equal(tabList.props.style.top, 0, "标签栏要贴在滚动容器顶部");

  // 底部操作栏：设置页常驻保存，容器必须是 sticky 且 bottom:0。
  const tabs = nodes.filter((node) => node.type === "button" && node.props.role === "tab");
  const settingsTab = tabs.find((node) => String(node.children.join("")) === "tabSettings");
  settingsTab.props.onClick();
  reset();
  const settingsTree = renderDeep(
    registered[0].component({ ...injected, t: (key) => key }),
    reset,
  );
  const saveButton = flatten(settingsTree).find((node) => node.props?.type === "button" && String(node.children.join("")) === "save");
  assert.ok(saveButton, "设置页应当有保存按钮");
  // 向上找它的容器：stickyFooter 是保存按钮所在 card，style 里带 bottom:0。
  const containers = flatten(settingsTree).filter((node) => node.props?.style?.position === "sticky" && node.props.style.bottom === 0);
  assert.ok(containers.length > 0, "保存按钮所在的底部栏要固定在底部");
});

test("git is probed only when the settings tab is first opened", () => {
  const { exports, reset } = loadClient();
  const { ctx, registered, setCalls } = fakeCtx({
    value: { repo: "owner/repo", branch: "main", features: {} },
  });
  reset();
  exports.apply(ctx);
  const injected = registered[0].meta.inject();
  const t = (key) => key;
  const component = registered[0].component;

  const tabs = () => {
    reset();
    const tree = renderDeep(component({ ...injected, t }), reset);
    return flatten(tree).filter(
      (node) => node.type === "button" && node.props.role === "tab",
    );
  };
  const probeCount = () =>
    setCalls.filter(([key]) => key === "gitProbeTrigger").length;

  // 挂载本身不探测——这正是把两次 git 子进程从启动路径上挪走的客户端保证。
  reset();
  component({ ...injected, t });
  assert.equal(probeCount(), 0, "挂载面板不该触发 git 探测");

  // 停在远端页也不探测。
  tabs()[1].props.onClick();
  assert.equal(probeCount(), 0, "远端页不该触发 git 探测");

  // 第一次进入设置页，静默探测一次。
  tabs()[3].props.onClick();
  assert.equal(probeCount(), 1, "首次进入设置页应探测一次");

  // 来回切页不重复。
  tabs()[1].props.onClick();
  tabs()[3].props.onClick();
  assert.equal(probeCount(), 1, "重复进入设置页不该再次探测");
});

test("the snapshot tab offers no action bar until a draft is dirty", () => {
  const { exports, reset } = loadClient();
  const { ctx, registered } = fakeCtx({
    value: {
      repo: "owner/repo",
      branch: "main",
      maxSnapshots: 10,
      features: {},
    },
  });
  reset();
  exports.apply(ctx);
  const injected = registered[0].meta.inject();
  const t = (key) => key;
  const component = registered[0].component;

  const buttons = () => {
    reset();
    const tree = renderDeep(component({ ...injected, t }), reset);
    return flatten(tree).filter((node) => node.type === "button");
  };
  const tabs = () => buttons().filter((node) => node.props.role === "tab");

  // 快照页没有任何可编辑字段：既不脏，就不该出现「保存设置」。
  tabs()[2].props.onClick();
  assert.deepEqual(
    buttons().map((node) => node.children.join("")),
    ["tabHome", "tabRemote", "tabSnapshot", "tabSettings"],
    "快照页不该出现保存按钮",
  );

  // 在设置页改一个字段，草稿变脏。此时快照页必须把保存还回来，
  // 否则用户切过来就再也落不了这次改动。连接字段已搬到设置页，远端页不再有仓库输入框。
  tabs()[3].props.onClick();
  const inputs = () => {
    reset();
    const tree = renderDeep(component({ ...injected, t }), reset);
    return flatten(tree).filter((node) => node.type === "input");
  };
  const repoInput = inputs().find(
    (node) => node.props.value === "owner/repo",
  );
  assert.ok(repoInput, "设置页应当渲染出仓库输入框");
  repoInput.props.onChange({ target: { value: "owner/changed" } });

  tabs()[2].props.onClick();
  const labels = buttons().map((node) => node.children.join(""));
  assert.ok(labels.includes("save"), "草稿脏了以后快照页必须能保存");
  assert.ok(!labels.includes("syncNow"), "快照页不该出现备份按钮");
  assert.ok(!labels.includes("restoreNow"), "快照页不该出现恢复按钮");
});

test("remote tab keeps backup/restore up top and never shows a save button", () => {
  const { exports, reset } = loadClient();
  const { ctx, registered } = fakeCtx({
    value: {
      repo: "owner/repo",
      branch: "main",
      maxSnapshots: 10,
      features: {},
    },
  });
  reset();
  exports.apply(ctx);
  const injected = registered[0].meta.inject();
  const t = (key) => key;
  const component = registered[0].component;

  const buttons = () => {
    reset();
    const tree = renderDeep(component({ ...injected, t }), reset);
    return flatten(tree).filter((node) => node.type === "button");
  };
  const tabs = () => buttons().filter((node) => node.props.role === "tab");
  const labels = () => buttons().map((node) => node.children.join(""));

  // 远端页没有可编辑字段：不该出现「保存设置」，但顶部要能备份/恢复。
  tabs()[1].props.onClick();
  const remoteLabels = labels();
  assert.ok(!remoteLabels.includes("save"), "远端页不该出现保存按钮");
  assert.ok(remoteLabels.includes("syncNow"), "远端页顶部应当有立即备份");
  assert.ok(remoteLabels.includes("restoreNow"), "远端页顶部应当有立即恢复");

  // 保存按钮只在设置页常驻。
  tabs()[3].props.onClick();
  assert.ok(labels().includes("save"), "设置页应当常驻保存按钮");
});

test("settings tab renders the two retention inputs with defaults", () => {
  const { exports, reset } = loadClient();
  const { ctx, registered } = fakeCtx();
  reset();
  exports.apply(ctx);
  const injected = registered[0].meta.inject();
  const component = registered[0].component;
  const t = (key) => key;

  reset();
  const tree = renderDeep(component({ ...injected, t }), reset);
  const tabs = flatten(tree).filter(
    (node) => node.type === "button" && node.props.role === "tab",
  );
  tabs[3].props.onClick(); // 设置页
  reset();
  const rendered = renderDeep(component({ ...injected, t }), reset);
  const inputs = flatten(rendered).filter((node) => node.type === "input");

  assert.ok(
    inputs.some((node) => node.props.value === 10 || node.props.value === "10"),
    "设置页应当渲染 maxSnapshots 输入框（默认 10）",
  );
  assert.ok(
    inputs.some((node) => node.props.value === 50 || node.props.value === "50"),
    "设置页应当渲染 activityLimit 输入框（默认 50）",
  );
});

test("readSyncState treats a missing lastSyncAt as never synced", async () => {
  // 旧版 Host 的 syncState 载荷没有 lastSyncAt 字段。归一化成 null（未知 → 按
  // "从未同步"处理会误报常驻警告，但 hasBaseline 仍由旧字段独立表达，所以这里的
  // null 只表示"没有同步时间"），绝不能让 JSON.parse 或字段缺失炸掉整个读取。
  const { exports, reset } = loadClient();
  const { ctx, registered } = fakeCtx();
  const describe = ctx.remote.settings.describe;
  ctx.remote.settings.describe = async () => {
    const result = await describe();
    const entry = result.value.namespaces.find((ns) => ns.ns === "settings-sync");
    const state = JSON.parse(entry.value.syncState);
    delete state.lastSyncAt;
    entry.value.syncState = JSON.stringify(state);
    return result;
  };
  reset();
  exports.apply(ctx);
  const injected = registered[0].meta.inject();
  const state = await injected.readSyncState();
  assert.equal(state.lastSyncAt, null);
});

test("settings tab warns that scheduled backup is inactive before the first sync", async () => {
  const { exports, reset } = loadClient();
  const { ctx, registered } = fakeCtx({
    value: { repo: "owner/repo", branch: "main", autoBackupInterval: 60 },
  });
  const describe = ctx.remote.settings.describe;
  ctx.remote.settings.describe = async () => {
    const result = await describe();
    const entry = result.value.namespaces.find((ns) => ns.ns === "settings-sync");
    const state = JSON.parse(entry.value.syncState);
    state.lastSyncAt = null;
    entry.value.syncState = JSON.stringify(state);
    return result;
  };
  reset();
  exports.apply(ctx);
  const injected = registered[0].meta.inject();
  const component = registered[0].component;
  const t = (key) => key;

  reset();
  renderDeep(component({ ...injected, t }), reset);
  // 等 syncState 的异步读取 settle，再进设置页渲染。
  await new Promise((r) => setImmediate(r));
  const tree = renderDeep(component({ ...injected, t }), reset);
  const tabs = flatten(tree).filter(
    (node) => node.type === "button" && node.props.role === "tab",
  );
  tabs[3].props.onClick(); // 设置页
  reset();
  const rendered = renderDeep(component({ ...injected, t }), reset);
  assert.ok(
    JSON.stringify(rendered).includes("autoBackupBlockedHint"),
    "未同步 + 定时备份已选间隔时，设置页应当显示提示",
  );
});

test("settings tab hides the first-sync hint once a sync has happened", async () => {
  // 默认夹具带 lastSyncAt：同步已建立，提示必须消失，且间隔为 0 时也不显示。
  const { exports, reset } = loadClient();
  const { ctx, registered } = fakeCtx({
    value: { repo: "owner/repo", branch: "main", autoBackupInterval: 60 },
  });
  reset();
  exports.apply(ctx);
  const injected = registered[0].meta.inject();
  const component = registered[0].component;
  const t = (key) => key;

  reset();
  renderDeep(component({ ...injected, t }), reset);
  await new Promise((r) => setImmediate(r));
  const tree = renderDeep(component({ ...injected, t }), reset);
  const tabs = flatten(tree).filter(
    (node) => node.type === "button" && node.props.role === "tab",
  );
  tabs[3].props.onClick();
  reset();
  const rendered = renderDeep(component({ ...injected, t }), reset);
  assert.ok(
    !JSON.stringify(rendered).includes("autoBackupBlockedHint"),
    "已经同步过时不应显示首次同步提示",
  );
});

test("remote tab renders the repository commit list and an empty state", async () => {
  const { exports, reset } = loadClient();
  const { ctx, registered } = fakeCtx();
  reset();
  exports.apply(ctx);
  const injected = registered[0].meta.inject();
  const component = registered[0].component;
  const t = (key) => key;

  reset();
  const tree = renderDeep(component({ ...injected, t }), reset);
  // 首次渲染触发 useEffect 异步读 syncState；等它 settle 再切到远端页渲染。
  await new Promise((r) => setImmediate(r));
  const tabs = flatten(tree).filter(
    (node) => node.type === "button" && node.props.role === "tab",
  );
  tabs[1].props.onClick();
  reset();
  const rendered = renderDeep(component({ ...injected, t }), reset);
  const allText = JSON.stringify(rendered);
  assert.ok(allText.includes("historyTitle"), "远端页应当渲染仓库历史卡片");
  assert.ok(allText.includes("historyRestore"), "仓库历史应当包含恢复记录");
  assert.ok(allText.includes("historyBackup"), "仓库历史应当包含备份记录");
  // 旧版本留下的提交没有版本号，必须显示成一个明确的"未标注"而不是空白。
  assert.ok(allText.includes("historyUnlabeled"), "无版本号的提交应当标为未标注");
  // 每一行都能把那一版恢复到本机。
  assert.ok(allText.includes("commitRestore"), "每一行都应当有回退按钮");
});

test("home tab is the default page and shows the activity timeline", async () => {
  const { exports, reset } = loadClient();
  const { ctx, registered } = fakeCtx();
  reset();
  exports.apply(ctx);
  const injected = registered[0].meta.inject();
  const component = registered[0].component;
  const t = (key) => key;

  reset();
  const tree = renderDeep(component({ ...injected, t }), reset);
  await new Promise((r) => setImmediate(r));
  // 挂载后直接渲染的就是首页，不需要先点标签——第一眼要看到的是"上次同步成没成"。
  const first = JSON.stringify(
    renderDeep(component({ ...injected, t }), reset),
  );
  assert.ok(first.includes("activityTitle"), "默认应当停在首页");
  assert.ok(first.includes("activityBackup"), "首页应当列出备份记录");
  assert.ok(first.includes("activityRestore"), "首页应当列出恢复记录");
  assert.ok(first.includes("activityOk"), "成功的记录应当带成功标记");
  assert.ok(first.includes("activitySnapshot"), "首页应当列出快照记录");
  assert.ok(first.includes("activityRollback"), "首页应当列出回滚记录");

  const tabs = flatten(tree).filter(
    (node) => node.type === "button" && node.props.role === "tab",
  );
  assert.equal(String(tabs[0].children.join("")), "tabHome");
});

test("a failed activity row is marked as failed and carries the error text", async () => {
  const { exports, reset } = loadClient();
  const { ctx, registered } = fakeCtx();
  // 在默认夹具之上追加一条失败记录：首页必须把它和成功记录区分开。
  const describe = ctx.remote.settings.describe;
  ctx.remote.settings.describe = async () => {
    const result = await describe();
    const entry = result.value.namespaces.find((ns) => ns.ns === "settings-sync");
    const state = JSON.parse(entry.value.syncState);
    state.history.unshift({
      id: "h-failed",
      at: "2026-12-03T06:00:00.000Z",
      kind: "backup",
      revision: 3,
      ok: false,
      error: "[git] GIT_FAILED: push rejected",
    });
    entry.value.syncState = JSON.stringify(state);
    return result;
  };
  reset();
  exports.apply(ctx);
  const injected = registered[0].meta.inject();
  const component = registered[0].component;
  const t = (key) => key;

  reset();
  renderDeep(component({ ...injected, t }), reset);
  await new Promise((r) => setImmediate(r));
  const allText = JSON.stringify(
    renderDeep(component({ ...injected, t }), reset),
  );
  assert.ok(allText.includes("activityFailed"), "失败的记录应当带失败标记");
  assert.ok(
    allText.includes("push rejected"),
    "失败的记录应当把错误原文挂在 title 上",
  );
});

test("an unreadable host payload degrades to null instead of throwing", async () => {
  const { exports, reset } = loadClient();
  const { ctx, registered } = fakeCtx();
  ctx.remote.settings.describe = async () => {
    throw new Error("boom");
  };
  reset();
  exports.apply(ctx);
  const injected = registered[0].meta.inject();
  assert.equal(await injected.readSyncState(), null);
  assert.equal(await injected.readSyncResult(), null);
  assert.equal(await injected.readGitEnvironment(), null);
  assert.equal(await injected.readOpenLogsState(), null);
  assert.equal(await injected.readCredentialState(), null);
  assert.equal(await injected.readSyncProgress(), null);
});

test("readSyncResult keeps the oversized flag on conflict details", async () => {
  // Host 在差异过大时给详情打 oversized:true，冲突弹窗据此显示"差异过大，不展开"。
  // reader 之前重建详情对象时漏抄这个字段，弹窗拿到 undefined 就渲染成空差异。
  const { exports, reset } = loadClient();
  const { ctx, registered } = fakeCtx();
  ctx.remote.settings.describe = async () => ({
    ok: true,
    value: {
      namespaces: [
        {
          ns: "settings-sync",
          value: {
            syncResult: JSON.stringify({
              nonce: 9,
              status: "needs-conflict-choice",
              conflicts: ["settings/plugins/dsh-pet.json"],
              conflictDetails: [
                {
                  path: "settings/plugins/dsh-pet.json",
                  oversized: true,
                  added: 0,
                  removed: 0,
                  hunks: [],
                },
              ],
            }),
          },
        },
      ],
    },
  });
  reset();
  exports.apply(ctx);
  const injected = registered[0].meta.inject();
  const result = await injected.readSyncResult();
  assert.equal(result.conflictDetails[0].oversized, true);
});

// 文案表两侧的键必须一一对应：少一个的表现是界面上出现一个裸键名，
// 而不是悄悄回退到另一种语言。这条以前只是文件头的注释，没人守。
test("zh and en locale tables define exactly the same keys", () => {
  const zh = Object.keys(messages.zh).sort();
  const en = Object.keys(messages.en).sort();
  assert.deepEqual(
    en.filter((key) => !zh.includes(key)),
    [],
    "英文表里有中文表没定义的键",
  );
  assert.deepEqual(
    zh.filter((key) => !en.includes(key)),
    [],
    "中文表里有英文表没定义的键",
  );
});

// 每个 t("…") 都必须在两张表里都找得到。动态拼出来的键（t(kind === … ? "a" : "b")）
// 抓不到，但写死的键全都在这里，足以拦住"加了一个键忘了另一侧"。
test("every literal t(...) key exists in both locale tables", () => {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else if (path.endsWith(".js") && !path.endsWith("locale.js")) files.push(path);
    }
  };
  walk(join(root, "src", "client"));
  assert.ok(files.length > 5, "应当扫描到客户端源码");

  const used = new Set();
  for (const file of files) {
    for (const match of readFileSync(file, "utf8").matchAll(/\bt\(\s*"([A-Za-z0-9_]+)"\s*\)/g)) {
      used.add(match[1]);
    }
  }
  assert.ok(used.size > 100, "应当扫描到大量文案键");

  const missing = [...used]
    .filter((key) => !(key in messages.zh) || !(key in messages.en))
    .sort();
  assert.deepEqual(missing, [], "源码里用到的键必须在中文与英文表里都存在");
});

// 备份 / 恢复 / 快照三个按钮并排、外观一致，一次误点就会留下一个版本或覆盖本机设置。
// 这条断言的是它们都不再直接发动作：先弹卡片，点了确认才写 actionRequest，
// 点取消则什么都不发。三个入口各开一台"干净面板"，因为一旦确认，
// 面板就进入忙态、按钮换成 syncing——那是另一段被测过的逻辑。
test("backup, restore and snapshot ask for confirmation before acting", async () => {
  // 每台面板都用同一份夹具，只是各自独立的 setCalls 账本。
  const panel = async () => {
    const { exports, reset } = loadClient();
    const { ctx, registered, setCalls } = fakeCtx({
      value: {
        repo: "owner/repo",
        branch: "main",
        maxSnapshots: 10,
        features: {},
      },
    });
    // 夹具里默认挂着一个仍在跑的 restore-snapshot。那会让面板一直停在忙态上，
    // 挡住的正是这里要测的按钮——先把它摘掉，模拟一台安静下来的面板。
    const describe = ctx.remote.settings.describe;
    ctx.remote.settings.describe = async () => {
      const result = await describe();
      const entry = result.value.namespaces.find((ns) => ns.ns === "settings-sync");
      const state = JSON.parse(entry.value.syncState);
      delete state.action;
      entry.value.syncState = JSON.stringify(state);
      return result;
    };
    reset();
    exports.apply(ctx);
    const injected = registered[0].meta.inject();
    const component = registered[0].component;
    const t = (key) => key;
    reset();
    renderDeep(component({ ...injected, t }), reset);
    await new Promise((r) => setImmediate(r));

    const draw = () => {
      reset();
      return flatten(renderDeep(component({ ...injected, t }), reset));
    };
    const press = (label) => {
      const nodes = draw();
      const button = nodes.find(
        (node) =>
          node.type === "button" && String(node.children.join("")) === label,
      );
      assert.ok(
        button,
        `应当找得到「${label}」按钮（现有：${nodes
          .filter((node) => node.type === "button")
          .map((node) => node.children.join(""))
          .join(" | ")}）`,
      );
      button.props.onClick();
    };
    const dialogs = () =>
      draw()
        .filter((node) => node.props.role === "dialog")
        .map((node) => node.props["aria-label"]);
    // 只认真正发出去的动作请求：结果永远是最后一次写进去的那个 id。
    const requested = () => {
      const writes = setCalls.filter(([key]) => key === "actionRequest");
      if (writes.length === 0) return null;
      return JSON.parse(writes[writes.length - 1][1]).id;
    };
    const settle = () => new Promise((r) => setImmediate(r));
    return { press, dialogs, requested, settle };
  };

  // 备份：远端页顶部。
  {
    const p = await panel();
    p.press("tabRemote");
    p.press("syncNow");
    assert.equal(p.requested(), null, "点备份不该直接发动作");
    assert.ok(p.dialogs().includes("confirmBackupTitle"), "点备份应当先弹出确认卡片");
    p.press("confirmCancel");
    assert.equal(p.requested(), null, "取消之后不该发动作");
    assert.ok(
      !p.dialogs().includes("confirmBackupTitle"),
      "取消之后确认卡片应当消失",
    );
    p.press("syncNow");
    p.press("confirmBackupOk");
    await p.settle();
    assert.equal(p.requested(), "backup", "确认之后才发 backup");
  }

  // 恢复：同一道门，但确认之后要的是只读计划，不是直接写入。
  {
    const p = await panel();
    p.press("tabRemote");
    p.press("restoreNow");
    assert.equal(p.requested(), null, "点恢复不该直接发动作");
    assert.ok(p.dialogs().includes("confirmRestoreTitle"), "点恢复应当先弹出确认卡片");
    p.press("confirmRestoreOk");
    await p.settle();
    assert.equal(p.requested(), "preview", "确认恢复之后才向 Host 要计划");
  }

  // 快照：快照页顶部，同一套。
  {
    const p = await panel();
    p.press("tabSnapshot");
    p.press("snapshotTake");
    assert.equal(p.requested(), null, "点快照不该直接发动作");
    assert.ok(p.dialogs().includes("confirmSnapshotTitle"), "点快照应当先弹出确认卡片");
    p.press("confirmSnapshotOk");
    await p.settle();
    assert.equal(p.requested(), "snapshot", "确认之后才发 snapshot");
  }
});

// 冲突处理与操作报告曾经常驻在标签页里，现在只在对应的模态框里出现。
// 这条断言的是"标签页不再自己渲染它们"——否则同一份信息又会有两处来源。
// 用源码静态检查而不是渲染结果：那些状态只在真实动作之后才出现，
// 渲染一棵干净的树看不到它们，测试会假绿。
test("conflict and result reports are modal-only, never inline on a tab", () => {
  const tabsDir = join(root, "src", "client", "components", "tabs");
  // accounting.js / restart-hint.js / skipped.js 是共用的小块，现在由模态框复用，
  // 它们本来就该包含自己的标题——要查的是"标签页本体"不再自己内联这些块。
  const SHARED = new Set(["accounting.js", "restart-hint.js", "skipped.js"]);
  const sources = readdirSync(tabsDir)
    .filter((name) => name.endsWith(".js") && !SHARED.has(name))
    .map((name) => ({ name, text: readFileSync(join(tabsDir, name), "utf8") }));
  assert.ok(sources.length >= 4, "应当扫描到全部标签页源码");

  // 只属于模态框的标题：账目、重启提示、冲突。
  for (const key of ["accountingTitle", "reloadTitle", "conflictTitle"]) {
    for (const { name, text } of sources) {
      assert.ok(
        !text.includes(`t("${key}")`),
        `${name} 不该再内联渲染 ${key}，它属于模态框`,
      );
    }
  }
  // 冲突的逐行差异视图也只该在冲突模态框里出现一次。
  assert.ok(
    !readFileSync(join(tabsDir, "remote.js"), "utf8").includes("conflictDiffHunk"),
    "远端页不该再自己画冲突差异，它属于 ConflictModal",
  );

  // 反过来，模态框那一侧必须真的存在这两个组件。客户端模块顶层 import react，
  // node 里加载不到，所以直接读源码断言导出名。
  const indexSource = readFileSync(
    join(root, "src", "client", "components", "modals", "index.js"),
    "utf8",
  );
  assert.ok(indexSource.includes("ConflictModal"), "应当导出 ConflictModal");
  assert.ok(indexSource.includes("ActionResultModal"), "应当导出 ActionResultModal");
});
