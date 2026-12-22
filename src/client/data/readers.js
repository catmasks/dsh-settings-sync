// 读取 Host 发布的 volatile 字段，归一化成面板能直接渲染的形状。
//
// 单独成文件是因为这一段全是「取 describe() -> 逐字段防御 -> 返回」，
// 与渲染无关；放在组件旁边会把组件本身淹掉。

export function createReaders(ctx) {
  const form = ctx.configForms.get("settings-sync");
  // 直接从 settings.describe() 读 volatile 的 syncResult 字段。
  // 自定义的 Host->Client 事件无法转发（$on 白名单固定），
  // 所以轮询这个字段才是「立即同步」可靠的反馈通道。
  const readSyncResult = async () => {
    const remote = ctx.remote && ctx.remote.settings;
    if (!remote || typeof remote.describe !== "function") return null;
    try {
      const response = await remote.describe();
      if (!response || !response.ok || !response.value) return null;
      const namespaces = response.value.namespaces || [];
      const entry = namespaces.find(
        (ns) => ns && ns.ns === "settings-sync",
      );
      if (!entry) return null;
      const raw = entry.value && entry.value.syncResult;
      if (typeof raw !== "string" || raw === "") return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed.nonce !== "number") return null;
      // 需要决定的恢复在这里报告相撞的路径。在这里归一化列表，
      // 好让面板逐路径渲染一行，而不必防御畸形负载。
      const normalised = { ...parsed };
      if (Array.isArray(parsed.conflicts)) {
        normalised.conflicts = parsed.conflicts.filter(
          (path) => typeof path === "string" && path !== "",
        );
      }
      // 冲突两侧的内容差异。渲染前先把形状收紧：操作符只放行三种，
      // 行号缺失时按 1 处理——面板不该因为一段畸形负载而崩掉整张卡片。
      if (Array.isArray(parsed.conflictDetails)) {
        normalised.conflictDetails = parsed.conflictDetails
          .filter(
            (item) =>
              item &&
              typeof item === "object" &&
              typeof item.path === "string" &&
              item.path !== "",
          )
          .map((item) => ({
            path: item.path,
            missing:
              item.missing === "local" || item.missing === "remote"
                ? item.missing
                : null,
            binary: item.binary === true,
            truncated: item.truncated === true,
            // oversized 决定 UI 显示"差异过大，不展开"分支。Host 在冲突详情里
            // 明确带这个标志，漏抄会让面板给出空差异而不是解释。
            oversized: item.oversized === true,
            added: typeof item.added === "number" ? item.added : 0,
            removed: typeof item.removed === "number" ? item.removed : 0,
            hunks: Array.isArray(item.hunks)
              ? item.hunks
                  .filter((hunk) => hunk && Array.isArray(hunk.lines))
                  .map((hunk) => ({
                    oldStart: typeof hunk.oldStart === "number" ? hunk.oldStart : 1,
                    newStart: typeof hunk.newStart === "number" ? hunk.newStart : 1,
                    lines: hunk.lines
                      .filter(
                        (line) =>
                          line &&
                          typeof line.text === "string" &&
                          (line.op === " " || line.op === "-" || line.op === "+"),
                      )
                      .map((line) => ({ op: line.op, text: line.text })),
                  }))
                  .filter((hunk) => hunk.lines.length > 0)
              : [],
          }));
      }
      // 历史分叉：本机与仓库两条历史没有共同祖先时，备份会停下来问用户。
      // 这里把说明归一化成两种状态之一，面板据此决定要不要弹选择框。
      if (parsed.divergence && typeof parsed.divergence === "object") {
        const state = parsed.divergence.state;
        normalised.divergence =
          state === "unrelated" || state === "diverged"
            ? {
                state,
                remoteHead:
                  typeof parsed.divergence.remoteHead === "string"
                    ? parsed.divergence.remoteHead
                    : "",
                revision:
                  typeof parsed.divergence.revision === "number"
                    ? parsed.divergence.revision
                    : 0,
              }
            : null;
      }
      // 恢复报告它对包做了什么。在这里归一化，面板渲染时就不必防御畸形输入。
      if (parsed.installs && typeof parsed.installs === "object") {
        const raw = parsed.installs;
        const names = (value) =>
          Array.isArray(value)
            ? value.filter((item) => typeof item === "string")
            : [];
        const reasons = (value) =>
          Array.isArray(value)
            ? value.filter(
                (item) =>
                  item &&
                  typeof item.name === "string" &&
                  typeof item.reason === "string",
              )
            : [];
        const drift = Array.isArray(raw.drift)
          ? raw.drift.filter(
              (item) =>
                item &&
                typeof item.name === "string" &&
                typeof item.local === "string" &&
                typeof item.remote === "string",
            )
          : [];
        normalised.installs = {
          installed: names(raw.installed),
          failed: reasons(raw.failed),
          skipped: reasons(raw.skipped),
          pendingBuilds: names(raw.pendingBuilds),
          drift,
        };
      }
      // 属于本机没有的插件的设置。不是失败，但沉默会被读成「全部都应用了」。
      if (Array.isArray(parsed.settingsSkipped)) {
        const skippedSettings = parsed.settingsSkipped
          .filter(
            (item) =>
              item &&
              typeof item.reason === "string" &&
              (typeof item.name === "string" ||
                typeof item.id === "string"),
          )
          .map((item) => ({
            name: typeof item.name === "string" ? item.name : item.id,
            reason: item.reason,
          }));
        if (skippedSettings.length > 0)
          normalised.settingsSkipped = skippedSettings;
        // 一并带过来，好让面板重载后仍给出正确建议（「重启」还是「装上它」），而不是那句通用的。
        if (
          skippedSettings.length > 0 &&
          parsed.restartRequired === true
        ) {
          normalised.restartRequired = true;
        }
      }
      // 备份时因安全/身份策略被剥掉的设置键（同步缺口）。它们永远不会搬到 B 机，
      // 面板必须显式列出，不能让"备份成功"被读成"设置全部同步了"。
      if (Array.isArray(parsed.syncGaps)) {
        const gaps = parsed.syncGaps
          .filter(
            (item) =>
              item &&
              typeof item.name === "string" &&
              item.name !== "" &&
              Array.isArray(item.keys),
          )
          .map((item) => ({
            name: item.name,
            keys: item.keys.filter((key) => typeof key === "string"),
          }));
        if (gaps.length > 0) normalised.syncGaps = gaps;
      }
      // 启用状态里被超时跳过的项。回滚其余部分完成了，所以这不是失败，
      // 但同样必须可见：否则用户会以为整份启用清单都回到了快照那一版。
      if (Array.isArray(parsed.enableSkipped)) {
        const skippedEnable = parsed.enableSkipped
          .filter(
            (item) =>
              item &&
              typeof item.reason === "string" &&
              (typeof item.name === "string" ||
                typeof item.id === "string"),
          )
          .map((item) => ({
            name: typeof item.name === "string" ? item.name : item.id,
            reason: item.reason,
          }));
        if (skippedEnable.length > 0)
          normalised.enableSkipped = skippedEnable;
      }
      // 回滚的账目。面板要靠这三个数说清"到底改了什么"，否则只能说"成功"——
      // 而那正是用户报的坑：显示成功、机器上没有任何变化。
      for (const key of ["configs", "enabled", "unchanged"]) {
        if (typeof parsed[key] === "number" && Number.isFinite(parsed[key]))
          normalised[key] = parsed[key];
      }
      if (Array.isArray(parsed.removed)) {
        const removed = parsed.removed.filter(
          (name) => typeof name === "string" && name !== "",
        );
        if (removed.length > 0) normalised.removed = removed;
      }
      // 尽力而为模式下收集到的失败。它们不让整次回滚失败，但必须可见。
      if (Array.isArray(parsed.failures)) {
        const failures = parsed.failures.filter(
          (line) => typeof line === "string" && line !== "",
        );
        if (failures.length > 0) normalised.failures = failures;
      }
      // 恢复据此确认的只读计划。每个字段都是可选的，畸形条目直接丢弃：
      // 读不出来的预览必须显示得更少，绝不能声称一个不会发生的变化。
      if (parsed.preview && typeof parsed.preview === "object") {
        const plan = parsed.preview;
        const paths = (value) =>
          Array.isArray(value)
            ? value.filter(
                (item) => typeof item === "string" && item !== "",
              )
            : [];
        const writes = Array.isArray(plan.writes)
          ? plan.writes
              .filter(
                (item) =>
                  item &&
                  typeof item.path === "string" &&
                  item.path !== "",
              )
              .map((item) => ({
                path: item.path,
                plugin:
                  typeof item.plugin === "string" ? item.plugin : "",
              }))
          : [];
        const withheldConnections =
          plan.connections && Array.isArray(plan.connections.withheld)
            ? plan.connections.withheld
                .filter(
                  (item) =>
                    item &&
                    typeof item.key === "string" &&
                    item.key !== "",
                )
                .map((item) => ({
                  key: item.key,
                  keys: Array.isArray(item.keys)
                    ? item.keys.filter(
                        (key) => typeof key === "string" && key !== "",
                      )
                    : [],
                }))
            : [];
        normalised.preview = {
          revision: typeof plan.revision === "number" ? plan.revision : 0,
          writes,
          installs: paths(plan.installs),
          conflicts: paths(plan.conflicts),
          // 从 git 树补回、manifest 没列的历史孤儿文件，预览里单独标出来。
          orphans: paths(plan.orphans),
          connections:
            plan.connections && typeof plan.connections.count === "number"
              ? {
                  count: Math.max(0, Math.trunc(plan.connections.count)),
                  withheld: withheldConnections,
                }
              : null,
        };
      }
      return normalised;
    } catch {
      return null;
    }
  };
  // 当前运行中动作的进度。恢复经 Host 逐个安装包，常常远超任何固定截止时间，
  // 所以新鲜度看 `at` 是否在动，而不是总耗时。没有在跑时返回 null。
  const readSyncProgress = async () => {
    const remote = ctx.remote && ctx.remote.settings;
    if (!remote || typeof remote.describe !== "function") return null;
    try {
      const response = await remote.describe();
      if (!response || !response.ok || !response.value) return null;
      const namespaces = response.value.namespaces || [];
      const entry = namespaces.find(
        (ns) => ns && ns.ns === "settings-sync",
      );
      if (!entry) return null;
      const raw = entry.value && entry.value.syncProgress;
      if (typeof raw !== "string" || raw === "") return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed.nonce !== "number") return null;
      const count = (value) =>
        typeof value === "number" && value >= 0 ? value : null;
      return {
        nonce: parsed.nonce,
        phase: typeof parsed.phase === "string" ? parsed.phase : "",
        total: count(parsed.total),
        done: count(parsed.done),
        current: typeof parsed.current === "string" ? parsed.current : "",
        at: typeof parsed.at === "number" ? parsed.at : 0,
      };
    } catch {
      return null;
    }
  };
  // 从 volatile 的 credentialState 字段读 Host 发布的凭据探测结果。
  // Host 尚未探测或负载不可读时返回 null，好让面板保持中性，
  // 而不是让一个配置正确的用户去配助手。
  // 读取 Host 发布的基线视图。`hasBaseline: null` 表示读取失败，
  // 绝不能当成「没有基线」：面板会因此提供 join，可能覆盖一个已有数据的仓库。
  const readSyncState = async () => {
    const remote = ctx.remote && ctx.remote.settings;
    if (!remote || typeof remote.describe !== "function") return null;
    try {
      const response = await remote.describe();
      if (!response || !response.ok || !response.value) return null;
      const namespaces = response.value.namespaces || [];
      const entry = namespaces.find(
        (ns) => ns && ns.ns === "settings-sync",
      );
      if (!entry) return null;
      const raw = entry.value && entry.value.syncState;
      if (typeof raw !== "string" || raw === "") return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return null;
      const hasBaseline =
        parsed.hasBaseline === true || parsed.hasBaseline === false
          ? parsed.hasBaseline
          : null;
      const remoteHead = parsed.remoteHead;
      // 活动历史：Host 已按时间倒序、已按上限（默认 50）截断。这里再做一次
      // 防御性归一化，防止旧版 Host 或畸形负载把列表渲染成一片空白。非数组一律
      // 退回 []，字段不完整/类型不对的条目直接丢弃，最多留 100 条（上限的硬边界）。
      const history = Array.isArray(parsed.history)
        ? parsed.history
            .filter(
              (item) =>
                item &&
                typeof item.id === "string" &&
                typeof item.at === "string" &&
                (item.kind === "backup" ||
                  item.kind === "restore" ||
                  item.kind === "snapshot" ||
                  item.kind === "rollback") &&
                (item.revision === null || typeof item.revision === "number"),
            )
            .slice(0, 100)
            .map((item) => ({
              id: item.id,
              at: item.at,
              kind: item.kind,
              revision: item.revision,
              ok: item.ok !== false,
              error:
                typeof item.error === "string" && item.error !== ""
                  ? item.error
                  : null,
            }))
        : [];
      return {
        revision:
          typeof parsed.revision === "number" ? parsed.revision : 0,
        hasBaseline,
        remoteEmpty: remoteHead === null || remoteHead === undefined,
        // 本机最近一次成功同步的时间（备份、恢复或 join 都会写）。null 表示
        // 本机从未与仓库建立过同步关系——面板据此判断"定时备份为什么一直不跑"。
        lastSyncAt:
          typeof parsed.lastSyncAt === "string" && parsed.lastSyncAt !== ""
            ? parsed.lastSyncAt
            : null,
        pending: Array.isArray(parsed.pending)
          ? parsed.pending.filter((id) => typeof id === "string")
          : [],
        // 本地快照列表。读不出来时退回空数组而不是 null：面板要能区分
        // 「这台机器还没有快照」和「整个状态读不到」，后者由 hasBaseline === null 表达。
        snapshots: Array.isArray(parsed.snapshots)
          ? parsed.snapshots
              .filter((item) => item && typeof item.id === "string")
              .map((item) => ({
                id: item.id,
                files: typeof item.files === "number" ? item.files : 0,
                revision:
                  typeof item.revision === "number"
                    ? item.revision
                    : null,
                generatedAt:
                  typeof item.generatedAt === "string"
                    ? item.generatedAt
                    : null,
              }))
          : [],
        // 远端推送/恢复时间线。已按时间倒序、最多 20 条；客户端只渲染。
        history,
        // Host 此刻在做什么，与本组件无关。`running` 是「恢复还在跑吗」的权威答案，
        // 所以在恢复途中打开的面板会保持对话框。
        action:
          parsed.action && typeof parsed.action === "object"
            ? {
                id:
                  typeof parsed.action.id === "string"
                    ? parsed.action.id
                    : null,
                running: parsed.action.running === true,
                // nonce 必须带出来。面板重挂之后（装包会 reload 本插件）它既没有
                // 请求在手，也没有别的办法认出「这条结果说的是我刚才那个动作」，
                // 全靠这个数。漏掉它，认领逻辑就永远拿到 null，等于没写。
                nonce:
                  typeof parsed.action.nonce === "number" &&
                  Number.isFinite(parsed.action.nonce)
                    ? parsed.action.nonce
                    : null,
              }
            : { id: null, running: false, nonce: null },
        error: typeof parsed.error === "string" ? parsed.error : null,
        // 排队等插件的配置。它是活数据：插件装上、重载一次，队列自己会排空，
        // 这个列表随之变空，提示也就消失了。以前面板显示的是一句启动时算好的
        // 字符串，插件装好之后它仍然挂在那里，只能靠重启应用让它消失。
        pendingSettings: Array.isArray(parsed.pendingSettings)
          ? parsed.pendingSettings
              .filter(
                (item) =>
                  item &&
                  typeof item.id === "string" &&
                  item.id !== "",
              )
              .map((item) => ({
                id: item.id,
                reason:
                  typeof item.reason === "string" ? item.reason : null,
              }))
          : [],
        // 本次启动的回写补写了几条。只报这个数；剩下的条目由上面那个列表自己说。
        pendingFlush:
          parsed.pendingFlush &&
          typeof parsed.pendingFlush === "object" &&
          typeof parsed.pendingFlush.applied === "number"
            ? {
                applied: parsed.pendingFlush.applied,
                // 时间戳决定它还能显示多久。缺了就当它是旧的，不显示。
                at:
                  typeof parsed.pendingFlush.at === "number" &&
                  Number.isFinite(parsed.pendingFlush.at)
                    ? parsed.pendingFlush.at
                    : null,
              }
            : null,
      };
    } catch {
      return null;
    }
  };
  const readCredentialState = async () => {
    const remote = ctx.remote && ctx.remote.settings;
    if (!remote || typeof remote.describe !== "function") return null;
    try {
      const response = await remote.describe();
      if (!response || !response.ok || !response.value) return null;
      const namespaces = response.value.namespaces || [];
      const entry = namespaces.find(
        (ns) => ns && ns.ns === "settings-sync",
      );
      if (!entry) return null;
      const raw = entry.value && entry.value.credentialState;
      if (typeof raw !== "string" || raw === "") return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return null;
      const ready = parsed.ready;
      if (ready !== true && ready !== false && ready !== null)
        return null;
      const helpers = Array.isArray(parsed.helpers)
        ? parsed.helpers.filter((name) => typeof name === "string")
        : [];
      const checkedAt =
        typeof parsed.checkedAt === "number" ? parsed.checkedAt : 0;
      return { ready, helpers, checkedAt };
    } catch {
      return null;
    }
  };
  // 从 volatile 的 gitEnvironment 字段读 Host 发布的 git 环境：
  // {configuredExecutable, resolvedExecutable, version, error}。
  // Host 尚未发布时返回 null，好让环境区块渲染中性占位符，而不是声称 git 缺失。
  const readGitEnvironment = async () => {
    const remote = ctx.remote && ctx.remote.settings;
    if (!remote || typeof remote.describe !== "function") return null;
    try {
      const response = await remote.describe();
      if (!response || !response.ok || !response.value) return null;
      const namespaces = response.value.namespaces || [];
      const entry = namespaces.find(
        (ns) => ns && ns.ns === "settings-sync",
      );
      if (!entry) return null;
      const raw = entry.value && entry.value.gitEnvironment;
      if (typeof raw !== "string" || raw === "") return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return null;
      const asNullableText = (v) =>
        typeof v === "string" && v !== "" ? v : null;
      return {
        configuredExecutable:
          asNullableText(parsed.configuredExecutable) || "",
        resolvedExecutable: asNullableText(parsed.resolvedExecutable),
        version: asNullableText(parsed.version),
        error: asNullableText(parsed.error),
      };
    } catch {
      return null;
    }
  };
  // 从 volatile 的 commits 字段读仓库的提交记录：
  // {commits:[{sha,at,kind,revision,subject}], unconfigured?, unsupported?, error?, at}。
  // 这份列表来自 git 本身，不依赖本机有没有同步过，所以"配了仓库地址就能看历史"。
  // Host 尚未发布时返回 null，好让远端页显示中性占位而不是"没有历史"。
  const readCommits = async () => {
    const remote = ctx.remote && ctx.remote.settings;
    if (!remote || typeof remote.describe !== "function") return null;
    try {
      const response = await remote.describe();
      if (!response || !response.ok || !response.value) return null;
      const namespaces = response.value.namespaces || [];
      const entry = namespaces.find(
        (ns) => ns && ns.ns === "settings-sync",
      );
      if (!entry) return null;
      const raw = entry.value && entry.value.commits;
      if (typeof raw !== "string" || raw === "") return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return null;
      const commits = Array.isArray(parsed.commits)
        ? parsed.commits
            .filter(
              (item) =>
                item &&
                typeof item === "object" &&
                typeof item.sha === "string" &&
                /^[0-9a-f]{4,64}$/i.test(item.sha),
            )
            .map((item) => ({
              sha: item.sha.toLowerCase(),
              at: typeof item.at === "string" ? item.at : "",
              kind:
                item.kind === "backup" || item.kind === "restore"
                  ? item.kind
                  : null,
              revision:
                typeof item.revision === "number" &&
                Number.isInteger(item.revision) &&
                item.revision >= 0
                  ? item.revision
                  : null,
              subject: typeof item.subject === "string" ? item.subject : "",
            }))
        : [];
      return {
        commits,
        unconfigured: parsed.unconfigured === true,
        unsupported: parsed.unsupported === true,
        error: typeof parsed.error === "string" && parsed.error !== "" ? parsed.error : null,
        at: typeof parsed.at === "number" ? parsed.at : 0,
      };
    } catch {
      return null;
    }
  };
  // 从 volatile 的 openLogsState 字段读"上一次打开日志"的结果：
  // {ok, message?, at}。Host 尚未发布过时返回 null，好让调用方知道这一轮还没到。
  const readOpenLogsState = async () => {
    const remote = ctx.remote && ctx.remote.settings;
    if (!remote || typeof remote.describe !== "function") return null;
    try {
      const response = await remote.describe();
      if (!response || !response.ok || !response.value) return null;
      const namespaces = response.value.namespaces || [];
      const entry = namespaces.find(
        (ns) => ns && ns.ns === "settings-sync",
      );
      if (!entry) return null;
      const raw = entry.value && entry.value.openLogsState;
      if (typeof raw !== "string" || raw === "") return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return null;
      return {
        ok: parsed.ok === true,
        message:
          typeof parsed.message === "string" && parsed.message !== ""
            ? parsed.message
            : null,
        at: typeof parsed.at === "number" ? parsed.at : 0,
      };
    } catch {
      return null;
    }
  };
  const pickDirectory = async () => {
    const picker = ctx.remote && ctx.remote.directoryPicker;
    if (!picker || typeof picker.pick !== "function")
      return { ok: false, error: "unavailable" };
    return picker.pick();
  };
  const getHome = async () => {
    const picker = ctx.remote && ctx.remote.directoryPicker;
    if (!picker || typeof picker.list !== "function") return "";
    try {
      // 网关把结果包成 {ok, value}；有些接口直接返回 value 对象。两种形状都接受。
      const result = await picker.list("");
      const payload =
        result && typeof result === "object" && "ok" in result
          ? result.ok
            ? result.value
            : undefined
          : result;
      if (payload && typeof payload === "object") {
        if (typeof payload.home === "string" && payload.home !== "")
          return payload.home;
        if (typeof payload.path === "string" && payload.path !== "")
          return payload.path;
      }
    } catch {
      /* best-effort */
    }
    return "";
  };

  return {
    form,
    pickDirectory,
    getHome,
    readSyncResult,
    readSyncState,
    readSyncProgress,
    readCredentialState,
    readGitEnvironment,
    readOpenLogsState,
    readCommits,
  };
}
