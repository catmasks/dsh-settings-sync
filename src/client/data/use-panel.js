// 面板的状态与动作，全部集中在这里。
//
// 拆出来的理由：四个标签页与底部的操作栏共用同一份草稿、同一套动作和同一把锁，
// 而它们各自只用到其中一小部分。把状态留在组件里、只把视图拆出去，视图那边就得
// 收五十多个 prop；收进一个 hook、整体传下去，每个视图只解构自己要的那几个。
//
// 这里没有任何 JSX：一旦混进渲染，它就又变回原来那个大组件了。

import { useCallback, useEffect, useRef, useState } from "react";

import { DEFAULT_FEATURES, FIELD_KEYS, MIGRATION_SETTLE_MS, MIGRATION_TIMEOUT_MS, STALL_AFTER_MS } from "../core/constants.js";
import { asText, currentFieldsFrom, describeProgress, draftFrom, explainHostError, statusLabel } from "./format.js";

export function usePanel({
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
  t,
}) {
  const [snap, setSnap] = useState(() => form.getSnapshot());
  const [drafts, setDrafts] = useState(() => draftFrom(form.getSnapshot()));
  const [note, setNote] = useState("");
  const [noteKind, setNoteKind] = useState("info");
  const announce = (text, kind) => {
    setNote(text);
    setNoteKind(kind || "info");
  };
  const [defaultPath, setDefaultPath] = useState("");
  const [migrating, setMigrating] = useState(false);
  const [pendingPath, setPendingPath] = useState(null);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  // null = 尚未探测 / 不可读；Host 发布探测结果后为 {ready, helpers}。
  // 用它驱动凭据徽标，而不是一句「你必须配置助手」的通告。
  const [credential, setCredential] = useState(null);
  // null = 尚未发布；Host 探测过 git 之后为 {configuredExecutable, resolvedExecutable, version, error}。
  const [gitEnv, setGitEnv] = useState(null);
  // null = 尚未发布；Host 报告基线后为 {revision, hasBaseline, remoteEmpty, pending}。
  // hasBaseline === null 表示读取失败，必须继续隐藏 join/回滚 UI。
  const [syncState, setSyncState] = useState(null);
  // 仓库的提交记录（来自 git，而不是本机的活动表）。null = 尚未发布。
  // 远端页拿它当历史列表，所以只要配了仓库地址、能 fetch，就能看到别的机器推的版本。
  const [commits, setCommits] = useState(null);
  // 已确认要回退到、但还没真正执行的提交。null = 没有待确认的回退。
  // 与 `preview` 分开：回退是一句话就说得清的取舍，不需要 Host 先算一份计划。
  const [commitConfirm, setCommitConfirm] = useState(null);
  // 恢复报告为冲突的路径，以及每条选定的边。null = 没有待决决定，冲突卡片保持隐藏：
  // 一个常驻的「解决冲突」面板在冲突发生前毫无意义，那正是上一版设计的主要缺陷。
  const [conflicts, setConflicts] = useState(null);
  // 每条冲突两侧的内容差异，按路径索引。它跟着 conflicts 一起存，因为离开了那份
  // 路径列表就没有意义；面板拿不到时冲突卡片照样能用，只是不展开内容。
  const [conflictDetails, setConflictDetails] = useState(null);
  // 给轮询回调读的最新值：effect 的闭包只认挂载那一刻的 conflicts，
  // 直接读它会永远看到 null，于是每轮都把用户已经关掉的卡片重新弹出来。
  const conflictsRef = useRef(null);
  conflictsRef.current = conflicts;
  // 已经接过的定时冲突标识，避免同一条冲突在每轮轮询里重复入队。
  const autoConflictKeyRef = useRef(null);
  // 上次恢复对包做了什么。不放进单行状态里：装了 3 个、失败 1 个、2 个待批准构建
  // 是一个列表而不是一句话，而且用户必须对失败的项采取行动。
  const [installs, setInstalls] = useState(null);
  // 从 git 树补回的历史孤儿文件数（manifest 没列、树里却存在，典型是一整棵旧 skills/）。
  const [orphansRestored, setOrphansRestored] = useState(null);
  // 备份里为「本机没有的插件」保存的设置。恢复本身是成功的，所以与失败分开报告。
  const [settingsSkipped, setSettingsSkipped] = useState(null);
  // 备份时因安全/身份策略被剥掉的设置键。它们永远不会搬到 B 机，
  // 与「备份成功」分开报告，避免用户误以为设置已全量同步。
  const [syncGaps, setSyncGaps] = useState(null);
  // 启用状态里被超时跳过的项。与上一条不同：它们不是「本机没有」，而是
  // 「等太久还没开完」。回滚其余部分已经写了，所以同样不是失败。
  const [enableSkipped, setEnableSkipped] = useState(null);
  // 回滚的账目：改了几项、几项本来就一致、卸了几个包、哪些没做到。
  // 没有这份账，面板只能对用户说"成功"——而他去看设置页时会发现什么都没变。
  const [rollbackReport, setRollbackReport] = useState(null);
  // 这些被跳过的设置属于本次恢复自己安装的插件时为真。
  // 它把建议从「装上它再恢复一次」改成「重启 DSH」：包已经在磁盘上，只差加载。
  const [settingsRestartRequired, setSettingsRestartRequired] =
    useState(false);
  // 恢复写过连接器自己的存储时置位：记录已落盘，但运行中的连接器仍持有启动时加载的那份副本。
  // 这里只报「接入了多少条」——用户关心的是结果，不是连接器的加载机制。
  const [connectionsReport, setConnectionsReport] = useState(null);
  // 实时阶段行，例如「正在安装插件（3/12）：dsh-pet」。
  // 当前动作没什么可报告时为 null，所有短动作都是这样。
  const [progress, setProgress] = useState(null);
  // 恢复是唯一可能覆盖掉一套可用配置的动作，所以从不直接从按钮执行：
  // 先向 Host 要一份只读计划，由这里持有直到用户决定。
  // null = 没有待确认的预览，于是什么都不锁、也不显示卡片。
  const [preview, setPreview] = useState(null);
  // 历史分叉的待裁决状态。本机与仓库两条历史没有共同祖先时，备份在写入前停下，
  // 把选择交回这里：null = 没有岔路；有值 = 用户必须先说清"用本机覆盖"还是"恢复到仓库"。
  // 与 `preview` 分开存，理由和 `snapshotConfirm` 一样：语义不同的确认不能互相顶掉。
  const [divergence, setDivergence] = useState(null);
  // 回滚快照前的待确认快照。与 `preview` 分开存，因为两者语义不同：
  // `preview` 是 Host 算出来的「将写入什么」，回滚则没有这份计划——
  // 快照本身就已知，缺的只是一次明确的点头。混用同一个 state，
  // 会让「远端恢复的预览」和「本地快照的确认」互相把对方顶掉。
  const [snapshotConfirm, setSnapshotConfirm] = useState(null);
  // 「立即备份 / 立即恢复 / 生成快照」按下去之后、真正发出动作之前的那一道确认。
  // 三个按钮都长在标题行上、外观一致，而点下去就会写提交、覆盖本机或钉一份退路，
  // 误点的代价都不小。只存主动作的种类（"backup" / "restore" / "snapshot"），
  // 文案由 ConfirmActionModal 按种类查表——这里不重复一份提示语。
  const [actionConfirm, setActionConfirm] = useState(null);
  // 「要不要给一个重新加载插件的按钮」。恢复与回滚都是先写文件、再等宿主读文件，
  // 中间那段空窗用户能看见文件变了却没看见效果。它出现在两种时候：刚做过恢复/回滚，
  // 或者结果明确要求重启。动作一开始就清掉，避免上一次的按钮留在这一次的界面上。
  // 「文件已经写对了，但运行中的插件还是旧的」。以前这里驱动一个"重载插件"按钮，
  // 现在只驱动一句"请重启 DSH"——插件没有重启进程的能力，HMR 也换不掉持有旧代码
  // 的插件，给按钮只会制造一次假成功。
  const [restartNeeded, setRestartNeeded] = useState(false);
  // 当前在跑的动作。只有恢复会弹出不可关闭的进度对话框；其它动作保留内联进度行，
  // 因为给两秒的备份弹模态框是噪音。
  const [runningAction, setRunningAction] = useState(null);
  // 动作结束后的"结果"卡片。恢复/回滚/安装报告以前贴在标签页里，
  // 一次操作做完要用户自己去找哪张卡片属于这次点击；现在跟着动作走，
  // 只有确实有账目/安装/跳过/重载提示时才打开。
  const [resultDialog, setResultDialog] = useState(null);
  // 由从未完成的恢复留下的 started journal。存在本地 state 里，
  // 这样关掉模态框后它不会在下次渲染时复活；页面的回滚卡片仍是第二次机会。
  const [interruptedDismissed, setInterruptedDismissed] = useState(false);
  // 当前标签页。默认停在「远端」：绝大多数人打开这个面板是为了推送或恢复，
  // 而不是改路径；但「设置」里的东西改完必须保存，所以保存按钮放在所有标签页外面常驻。
  // 默认停在「首页」：用户打开面板第一眼要的是"上次同步是什么时候、成没成"，
  // 而不是一张需要先读懂的表单。远端页仍是备份/恢复按钮所在处，一次点击就到。
  const [tab, setTab] = useState("home");
  // 派生值，不存储：哪些 journal 还开着只有 Host 说了算。本地副本一旦回滚成功就会过期。
  const interrupted =
    syncState &&
    Array.isArray(syncState.pending) &&
    syncState.pending.length > 0
      ? syncState.pending
      : null;
  // 恢复是否在进行中，两个来源取或：本组件刚发起（`runningAction`），
  // 或 Host 报告了一个在本面板打开之前就开始的恢复（`syncState.action`）。
  // 面板关闭再打开时以 Host 为准，而这恰恰是本地标志覆盖不到的场景。
  const hostAction =
    syncState && syncState.action ? syncState.action : null;
  // 进度对话框覆盖两条"整份覆盖本机"的路径：从仓库恢复、以及回滚到本地快照。
  // 后者曾经漏在这里之外——它照样跑在 Host 里、照样要几十秒，却只显示一行内联文字，
  // 面板看起来像是没反应。任何会长时间重写整套配置的动作，都必须走同一个对话框。
  // 常量单独列出，是为了让「新增一个恢复类动作」这件事只有一处需要改。
  const RESTORE_ACTIONS = ["restore", "restore-snapshot"];
  const restoreRunning =
    RESTORE_ACTIONS.includes(runningAction) ||
    (hostAction !== null &&
      hostAction.running === true &&
      RESTORE_ACTIONS.includes(hostAction.id));
  // 对话框说的是哪条路。两者的代价不同（一个对齐仓库、一个只改本机），
  // 标题和正文必须跟着变，否则用户在回滚时会读到一个承诺推送/拉取的句子。
  // 本地标志优先：它是本组件刚按下的那个按钮，比 Host 的状态更即时。
  const restoreDialogIsRollback =
    runningAction === "restore-snapshot" ||
    (runningAction === null &&
      hostAction !== null &&
      hostAction.id === "restore-snapshot");
  // 本组件认为自己在忙、或 Host 说恢复仍在跑时显示对话框。
  // 只看 `syncing` 的话，面板在恢复途中重新挂载的那一刻对话框就会消失。
  // 同理也不能只看 `syncing`：装完插件后宿主会 reload 本插件，面板整个重新挂载，
  // 本地那些 state 全部归零——那一刻只有 Host 发布的 action 还能证明"还在跑"。
  const restoreDialogOpen =
    restoreRunning &&
    (syncing || (hostAction !== null && hostAction.running === true));
  useEffect(() => {
    // 关闭是按「这一次事件」记的，不是永久：队列一旦排空就释放闩锁，下一次中断的恢复仍会被通告。
    if (interrupted === null && interruptedDismissed)
      setInterruptedDismissed(false);
  }, [interrupted, interruptedDismissed]);
  const [choices, setChoices] = useState({});
  const settleTimer = useRef(null);
  const syncTimer = useRef(null);
  const syncPollTimer = useRef(null);

  useEffect(
    () => form.subscribe(() => setSnap(form.getSnapshot())),
    [form],
  );

  // 挂载时以及每次配置 revision 变化后（一次保存会重跑探测）读取 Host 的凭据探测结果。
  // 尽力而为：读取失败保留上一个值，徽标就不会闪成错误状态。
  useEffect(() => {
    let alive = true;
    if (!readCredentialState) return undefined;
    Promise.resolve(readCredentialState()).then(
      (state) => {
        if (!alive || state === null || state === undefined) return;
        setCredential(state);
      },
      () => {
        /* probe read is best-effort */
      },
    );
    return () => {
      alive = false;
    };
  }, [readCredentialState, snap.revision]);

  // 挂载时以及每次配置 revision 变化后读取已发布的基线：
  // 只有 Host 确认过本机实际有什么，join/回滚/解决 才会出现。
  //
  // 光读一次不够。装包会让宿主 reload 并把本插件整个重建，面板随之重新挂载；
  // 而新实例要等启动钩子跑完才发布"上一代还有一个动作在跑"。挂载瞬间读到的
  // 很可能还是 `running: false`，于是对话框在这一刻消失、再也不回来——正是
  // 「插件装完弹窗就没了」的另一半原因。所以持续轮询，让后来的真相追上来。
  useEffect(() => {
    let alive = true;
    if (!readSyncState) return undefined;
    const read = () => {
      Promise.resolve(readSyncState()).then(
        (state) => {
          if (!alive || state === null || state === undefined) return;
          setSyncState(state);
          // 定时恢复撞上的冲突：策略选的是「弹窗裁决」，就不能因为当时没人守着
          // 屏幕而按本机优先悄悄处理掉。Host 把冲突留在 autoConflicts 里，面板
          // 在这里把它接成待决冲突，冲突卡片自然就弹出来了。
          //
          // 只在面板手上没有待决冲突时接手，否则会盖掉用户正在逐条选的进度；
          // 同一个 revision 只接一次，避免每 2.5 秒轮询把已关掉的卡片又弹回来。
          const incoming = state.autoConflicts;
          if (incoming === undefined || incoming === null) return;
          if (Array.isArray(incoming.conflicts) === false || incoming.conflicts.length === 0) return;
          if (conflictsRef.current !== null) return;
          const key = `${incoming.revision ?? "?"}:${incoming.conflicts.join("\u0000")}`;
          if (autoConflictKeyRef.current === key) return;
          autoConflictKeyRef.current = key;
          setConflicts(incoming.conflicts);
          setConflictDetails(Array.isArray(incoming.conflictDetails) ? incoming.conflictDetails : null);
          setChoices({});
        },
        () => {
          /* baseline read is best-effort; keep the previous value */
        },
      );
    };
    read();
    const timer = setInterval(read, 2500);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [readSyncState, snap.revision]);

  // 读取 Host 发布的 git 环境，通道与节奏同凭据探测：挂载时一次，每次配置 revision 变化后一次。
  useEffect(() => {
    let alive = true;
    if (!readGitEnvironment) return undefined;
    Promise.resolve(readGitEnvironment()).then(
      (state) => {
        if (!alive || state === null || state === undefined) return;
        setGitEnv(state);
      },
      () => {
        /* environment read is best-effort */
      },
    );
    return () => {
      alive = false;
    };
  }, [readGitEnvironment, snap.revision]);

  // 仓库的提交记录。节奏比 syncState 慢：它要 fetch 一次远端，不该每 2.5 秒就发一遍。
  // 但也不能只读一次——别的机器推上去的版本、以及本机刚做完的备份，都得能自己冒出来。
  useEffect(() => {
    let alive = true;
    if (!readCommits) return undefined;
    const read = () => {
      Promise.resolve(readCommits()).then(
        (list) => {
          if (!alive || list === null || list === undefined) return;
          setCommits(list);
        },
        () => {
          /* commit list is best-effort; keep the previous value */
        },
      );
    };
    read();
    const timer = setInterval(read, 15000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [readCommits, snap.revision]);

  // 从目录选择服务的 home 项解析出真实的默认位置。绝不写进配置，它只是一条展示用的建议。
  useEffect(() => {
    let alive = true;
    Promise.resolve(getHome()).then(
      (home) => {
        if (!alive || typeof home !== "string" || home === "") return;
        const joiner = home.includes("\\") ? "\\" : "/";
        setDefaultPath(home + joiner + ".dsh-settings-sync");
      },
      () => {
        /* home lookup is best-effort */
      },
    );
    return () => {
      alive = false;
    };
  }, [getHome]);

  // 底层配置 revision 变化时（例如保存成功或外部编辑）重置草稿，但不要覆盖正在编辑的草稿。
  //
  // 这里原本只看 saving/pendingPath，结果被 Host 的 volatile 发布坑了：本插件每次发布
  // syncState 都会写一个 volatile 字段，配置 revision 因此上涨，这个 effect 就把用户刚改
  // 还没保存的草稿整体重置回磁盘值。表现就是「我明明选了弹窗裁决，保存后却是本机优先」——
  // 选择在按下保存之前就被悄悄扔掉了。所以只要草稿还是脏的，就一律不覆盖。
  const dirtyRef = useRef(false);
  useEffect(() => {
    if (saving || pendingPath !== null || dirtyRef.current) return;
    setDrafts(draftFrom(snap));
  }, [snap.revision, snap.status]);

  // 新路径回显为 ready 之后释放迁移锁。
  useEffect(() => {
    if (!migrating || pendingPath === null) return;
    const value =
      snap && snap.value && typeof snap.value === "object"
        ? snap.value
        : {};
    if (
      snap.status === "ready" &&
      asText(value.workspacePath) === pendingPath
    ) {
      if (settleTimer.current !== null) return;
      settleTimer.current = setTimeout(() => {
        setMigrating(false);
        setPendingPath(null);
        announce(t("saved"), "ok");
        settleTimer.current = null;
      }, MIGRATION_SETTLE_MS);
    }
  }, [snap, migrating, pendingPath, t]);

  // 兜底：绝不让表单永久锁死。
  useEffect(() => {
    if (!migrating) return;
    const timer = setTimeout(() => {
      setMigrating(false);
      setPendingPath(null);
      announce(t("migrationTimeout"), "error");
    }, MIGRATION_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [migrating, t]);

  useEffect(
    () => () => {
      if (settleTimer.current !== null) clearTimeout(settleTimer.current);
    },
    [],
  );

  // 恢复跑在 Host 里，不在这个组件里，所以关掉面板并不会让它停下。
  // 没有这段的话，用户回来会看到一个看起来空闲的面板，而 Host 仍在装包，
  // 下一次点击还会排在他看不见的工作后面。
  const [backgroundProgress, setBackgroundProgress] = useState(null);
  useEffect(() => {
    let alive = true;
    if (!readSyncProgress) return undefined;
    const tick = async () => {
      const beat = await readSyncProgress().catch(() => null);
      if (!alive) return;
      // 新鲜度来自 Host 的心跳，而不是本组件的生命周期：
      // 一个已结束动作的过期负载，绝不能被呈现为进行中的工作。
      const fresh =
        beat &&
        typeof beat.at === "number" &&
        Date.now() - beat.at <= STALL_AFTER_MS;
      const line = fresh ? describeProgress(beat, t) : "";
      setBackgroundProgress(line === "" ? null : line);
    };
    void tick();
    const timer = setInterval(tick, 2000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [readSyncProgress, t, snap.revision]);

  // 已经亲手收过尾的 nonce。用来挡住「接管」逻辑把同一个动作的结果再播一遍：
  // 本组件结束时 syncState 还是旧的，`action.running` 会多留一两秒。
  const handledNonces = useRef(new Set());

  // 本组件没发起、却仍在跑的动作。
  //
  // 这正是用户报的第二半问题：装完插件宿主 reload，本插件连同面板一起重建，
  // 发起请求的那一代界面已经不存在了。新面板能从 Host 发布的 action 知道
  // 「还有动作在跑」，但不知道它什么时候结束——没有 nonce 就没有可匹配的结果，
  // 只能一直顶着对话框直到心跳过期。Host 现在把 nonce 一起发布，这里凭它
  // 认领结果：拿到就把对话框正常收掉，并把成功/失败如实说出来。
  const adoptedNonce =
    hostAction !== null &&
    hostAction.running === true &&
    !syncing &&
    typeof hostAction.nonce === "number" &&
    !handledNonces.current.has(hostAction.nonce)
      ? hostAction.nonce
      : null;

  useEffect(() => {
    if (adoptedNonce === null || !readSyncResult) return undefined;
    let alive = true;
    const tick = async () => {
      const result = await readSyncResult().catch(() => null);
      if (!alive || result === null || result === undefined) return;
      if (result.nonce !== adoptedNonce) return;
      alive = false;
      handledNonces.current.add(adoptedNonce);
      const explained = result.ok
        ? statusLabel(asText(result.message), t) || t("syncOk")
        : explainHostError(result.message, t);
      announce(explained, result.ok ? "ok" : "error");
    };
    void tick();
    const timer = setInterval(tick, 1000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [adoptedNonce, readSyncResult, t]);

  const value =
    snap && snap.value && typeof snap.value === "object" ? snap.value : {};
  const currentFields = currentFieldsFrom(snap);
  const writable = snap.writable !== false;
  const ready = snap.status === "ready";
  // 待确认的预览同样会锁住面板：屏幕上的计划描述的是某一个确切的仓库 revision，
  // 在它底下编辑字段会让确认后的操作应用用户从未看过的东西。
  // Host 上的恢复即使不是本组件发起的（重新打开设置页）也要锁住面板，
  // 否则用户能在恢复途中改连接字段，而正在跑的计划会悄悄描述一个已经不再被应用的仓库。
  const locked =
    !writable ||
    !ready ||
    migrating ||
    saving ||
    syncing ||
    preview !== null ||
    snapshotConfirm !== null ||
    actionConfirm !== null ||
    divergence !== null ||
    commitConfirm !== null ||
    (hostAction !== null && hostAction.running === true);

  const dirty =
    FIELD_KEYS.some((key) => drafts[key] !== currentFields[key]) ||
    Object.keys(DEFAULT_FEATURES).some(
      (key) =>
        drafts.features[key] !==
        (typeof (value.features || {})[key] === "boolean"
          ? value.features[key]
          : DEFAULT_FEATURES[key]),
    );

  // 本机是否从未与仓库同步过（没有基线、也没有任何一次成功的备份/恢复）。
  // 定时备份在此状态下不会运行（Host 的 auto 线会短路），设置页用它提示
  // "为什么定时备份一直没跑"。读取失败时 lastSyncAt 为 null，不能当成"没同步过"：
  // 否则一次读取抖动就会让设置页误报常驻警告，与 hasBaseline === null 的处理同理。
  const neverSynced =
    syncState !== null &&
    syncState.hasBaseline !== null &&
    syncState.lastSyncAt === null;

  // 让上面那个重置草稿的 effect 知道「用户手上有没保存的改动」。写在渲染期而不是
  // effect 里，是因为重置 effect 可能在同一个提交里先跑，读到旧值就等于没保护。
  dirtyRef.current = dirty;

  const setDraft = (field, val) =>
    setDrafts((d) => Object.assign({}, d, { [field]: val }));
  const setFeature = (key, checked) =>
    setDrafts((d) =>
      Object.assign({}, d, {
        features: Object.assign({}, d.features, { [key]: checked }),
      }),
    );

  const pick = useCallback(async () => {
    if (locked) return;
    try {
      const result = await pickDirectory();
      if (
        result &&
        result.ok &&
        typeof result.value === "string" &&
        result.value !== ""
      ) {
        setDraft("workspacePath", result.value);
      } else if (result && result.ok && result.value === null) {
        // 用户取消：草稿保持原样。
      } else {
        announce(t("pickFailed"), "error");
      }
    } catch {
      announce(t("pickFailed"), "error");
    }
  }, [locked, pickDirectory, t]);

  const save = useCallback(async () => {
    if (locked || !dirty) {
      if (!dirty) announce(t("noChanges"), "info");
      return;
    }
    const ops = [];
    for (const key of FIELD_KEYS) {
      if (drafts[key] !== currentFields[key])
        ops.push({ op: "set", path: [key], value: drafts[key] });
    }
    // dsh-settings 用 isVolatilePath() 校验每个 op 路径。`features` 对象本身不是 volatile
    // （只有它的子项是），所以对 ['features'] 的整对象写入会被拒绝：
    // 'Config field "features" is not volatile'。要逐个写 volatile 子项。
    for (const key of Object.keys(DEFAULT_FEATURES)) {
      const current =
        typeof (value.features || {})[key] === "boolean"
          ? value.features[key]
          : DEFAULT_FEATURES[key];
      if (drafts.features[key] !== current) {
        ops.push({
          op: "set",
          path: ["features", key],
          value: drafts.features[key],
        });
      }
    }
    if (ops.length === 0) return;

    const pathChanged =
      drafts.workspacePath !== currentFields.workspacePath;
    if (pathChanged) {
      setPendingPath(drafts.workspacePath);
      setMigrating(true);
    }
    setSaving(true);
    announce("", "info");
    try {
      const ok = await form.mutate(ops);
      if (!ok) {
        announce(t("saveFailed"), "error");
        setPendingPath(null);
        setMigrating(false);
      } else if (!pathChanged) {
        announce(t("saved"), "ok");
      }
    } catch (error) {
      // 把 Host 的真实拒绝显示出来而不是吞掉——
      // 这正是让错误 op 路径（例如非 volatile 字段）可诊断的方式。
      const detail =
        error && typeof error.message === "string"
          ? error.message
          : String(error);
      const explained = explainHostError(detail, t);
      announce(
        explained === detail ? t("saveFailed") + " — " + detail : explained,
        "error",
      );
      setPendingPath(null);
      setMigrating(false);
    } finally {
      setSaving(false);
    }
  }, [locked, dirty, drafts, currentFields, value.features, form, t]);

  // 所有远程动作共用一种形状：把 JSON 请求 {nonce,id,arg} 写进 actionRequest，
  // 轮询 syncResult 直到那个确切的 nonce 回来，并且无论如何都释放按钮。
  // 单一请求字段意味着一次点击就是一次原子写入；nonce 匹配保证上一次运行的旧结果
  // 不会被当成这一次的结果显示。
  const runAction = useCallback(
    async (id, arg, startedKey, options) => {
      // `locked` 包含两张待确认的卡片（恢复计划、回滚确认），而从卡片上按下去
      // 的动作正是从那个状态出发的：请求计划、确认计划、确认回滚都始于它。
      // 它们传 `fromPreview` / `fromSnapshotConfirm`，让守卫检查除卡片之外的一切——
      // 否则卡片自己把自己锁在门外，按钮按下去毫无反应。
      const fromCard =
        options !== undefined &&
        (options.fromPreview === true ||
          options.fromSnapshotConfirm === true ||
          options.fromActionConfirm === true ||
          options.fromDivergence === true ||
          options.fromCommitConfirm === true ||
          options.fromConflict === true);
      const blocked = fromCard
        ? !writable || !ready || migrating || saving || syncing || dirty
        : locked || dirty;
      if (blocked) return null;
      // 任何新动作都会作废待决的冲突选择：那批冲突路径是对着更旧的 manifest 算出来的。
      // 留着过期列表，用户就会把选择「应用」到已经不再冲突的路径上。
      // cancel-restore 例外：弹窗由它自己收尾，这里先撤卡片会让用户在等待结果时
      // 看到界面跳回去，而结果还没回来。
      if (id !== "resolve-paths" && id !== "cancel-restore") {
        setConflicts(null);
        setConflictDetails(null);
        setChoices({});
      }
      // 上一次的结果弹窗描述的是更早的动作。新动作开始时先收起，
      // 免得旧账目看起来像是这次点击的结果。
      setResultDialog(null);
      // 上一次的安装报告描述的是更早的恢复。让它在新的动作运行期间留在屏幕上，
      // 看起来会像是新动作的结果。
      setInstalls(null);
      setOrphansRestored(null);
      setSettingsSkipped(null);
      setSyncGaps(null);
      setEnableSkipped(null);
      setRollbackReport(null);
      setRestartNeeded(false);
      setSettingsRestartRequired(false);
      setConnectionsReport(null);
      setProgress(null);
      // 任何新动作都会作废屏幕上的计划：它是对着某个特定 revision 算出来的，
      // 一旦我们据此行动，面板就不能再显示一个已经跑过的恢复的确认框。
      setPreview(null);
      // 岔路的选择一旦发出就作废：卡片问的是"这一次备份怎么办"，
      // 用户已经答了，卡片就该消失，而不是等结果回来再消失。
      setDivergence(null);
      // 回退确认同理：按下去就等于答应了，卡片不该等结果回来才消失。
      setCommitConfirm(null);
      // 三个入口的确认也一样：按下去就是答应了。留在这里而不是每个回调自己清，
      // 是因为确认之后走的是三条不同的路（备份 / 预览 / 快照），漏掉一条就会留下一张
      // 盖在进度行上的旧卡片。
      setActionConfirm(null);
      const nonce = Date.now();
      setSyncing(true);
      setRunningAction(id);
      announce(t(startedKey), "info");
      // 用 Host 的结果解析（超时或失败则为 null），好让调用方检查它。
      // 只有恢复需要：它返回的是一批冲突路径，而不是写入任何东西。
      let settle;
      const outcome = new Promise((resolve) => {
        settle = resolve;
      });
      try {
        const ok = await form.set(
          "actionRequest",
          JSON.stringify({ nonce, id, arg: arg || "" }),
        );
        if (!ok) {
          setSyncing(false);
          // 请求没写出去，动作不可能有结果；不复位会让确认弹窗永远停在"运行中"。
          setRunningAction(null);
          announce(t("syncFailed"), "error");
          settle(null);
          return outcome;
        }
      } catch {
        setSyncing(false);
        setRunningAction(null);
        announce(t("syncFailed"), "error");
        settle(null);
        return outcome;
      }
      // 轮询 settings.describe() 找带我们 nonce 的结果。固定截止时间在这里行不通：
      // 恢复要逐个安装所有缺失的包，插件多的机器合理地要花几分钟——
      // 旧的 30 秒上限会在 Host 还在安装时报告「无结果」。改为按 Host 心跳判断新鲜度：
      // 只要它在推进，动作就还活着。
      if (syncPollTimer.current !== null)
        clearInterval(syncPollTimer.current);
      if (syncTimer.current !== null) clearTimeout(syncTimer.current);
      let lastBeat = Date.now();
      // 卡死守卫和一个在途的轮询 tick 都可能想结束同一个动作；只允许第一个发通告，
      // 否则用户会看到超时提示和真实结果叠在一起。
      let ended = false;
      const finish = () => {
        if (ended) return false;
        ended = true;
        if (syncPollTimer.current !== null)
          clearInterval(syncPollTimer.current);
        syncPollTimer.current = null;
        if (syncTimer.current !== null) clearInterval(syncTimer.current);
        syncTimer.current = null;
        setProgress(null);
        setSyncing(false);
        setRunningAction(null);
        // 每个动作都可能改变基线（join 设置它，rollback 清掉一个 journal），
        // 所以下一次点击前重新读取，而不是指望一定会有一次配置 revision 变化。
        if (readSyncState) {
          Promise.resolve(readSyncState()).then(
            (state) => {
              if (state !== null && state !== undefined)
                setSyncState(state);
            },
            () => {},
          );
        }
        return true;
      };
      // 卡死守卫是对着最后一次心跳计的，从不从开始计：长安装会持续推动心跳，因此不会触发。
      // 窗口取数个心跳周期，一次缓慢的 describe() 不会被误判为 Host 已死。
      syncTimer.current = setInterval(() => {
        if (Date.now() - lastBeat <= STALL_AFTER_MS) return;
        if (!finish()) return;
        announce(t("syncNoResult"), "error");
        settle(null);
      }, 1000);
      // 这些读取每个都要一次 settings.describe() 往返，所以心跳每三个 tick 采样一次：
      // 1.5 秒仍远低于卡死窗口，而结果检查保持原有节奏。
      let pollTicks = 0;
      syncPollTimer.current = setInterval(async () => {
        pollTicks += 1;
        if (readSyncProgress && pollTicks % 3 === 1) {
          const beat = await readSyncProgress().catch(() => null);
          if (beat && beat.nonce === nonce) {
            lastBeat = Date.now();
            const line = describeProgress(beat, t);
            setProgress(line === "" ? null : line);
          }
        }
        const result = readSyncResult ? await readSyncResult() : null;
        if (result && result.nonce === nonce) {
          if (!finish()) return;
          // 预览不是结果：什么都没写。它替换确认卡片，绝不能被通告成成功或失败。
          if (result.preview) {
            setPreview(result.preview);
            announce(t("previewReady"), "info");
            settle(result);
            return;
          }
          // 历史分叉同理：备份在写入前停下了，什么都没推、什么都没改。
          // 这不是错误，是一个必须由用户拍板的岔路，所以走"替换卡片"这条路。
          if (result.divergence) {
            setDivergence(result.divergence);
            announce(t("divergenceNeeded"), "info");
            settle(result);
            return;
          }
          if (result.installs) setInstalls(result.installs);
          if (typeof result.orphansRestored === "number" && result.orphansRestored > 0)
            setOrphansRestored(result.orphansRestored);
          if (result.connections && result.connections.applied > 0)
            setConnectionsReport(result.connections);
          if (
            Array.isArray(result.settingsSkipped) &&
            result.settingsSkipped.length > 0
          ) {
            setSettingsSkipped(result.settingsSkipped);
            setSettingsRestartRequired(result.restartRequired === true);
          }
          if (
            Array.isArray(result.syncGaps) &&
            result.syncGaps.length > 0
          ) {
            setSyncGaps(result.syncGaps);
          }
          if (
            Array.isArray(result.enableSkipped) &&
            result.enableSkipped.length > 0
          ) {
            setEnableSkipped(result.enableSkipped);
          }
          // 回滚的账目。只有回滚类动作会带这些数，其它动作的结果里没有，
          // 因此按"存在才设置"处理，不会把上一次的账挂在这一次上。
          if (
            typeof result.configs === "number" ||
            typeof result.enabled === "number" ||
            typeof result.cleared === "number" ||
            Array.isArray(result.removed) ||
            Array.isArray(result.failures)
          ) {
            setRollbackReport({
              configs:
                typeof result.configs === "number" ? result.configs : 0,
              enabled:
                typeof result.enabled === "number" ? result.enabled : 0,
              unchanged:
                typeof result.unchanged === "number" ? result.unchanged : 0,
              // 快照里没有、本机配过的插件配置被收回默认的份数。它和 configs 是
              // 两种改动，账目上要各占一行。
              cleared: typeof result.cleared === "number" ? result.cleared : 0,
              removed: Array.isArray(result.removed) ? result.removed : [],
              failures: Array.isArray(result.failures) ? result.failures : [],
            });
          }
          // 恢复与回滚都是「写完文件就没下文」的动作：运行中的插件还是旧代码。
          // 这次真的写进去了才提示重启；因冲突停下、或本来无事可做的结果不提示，
          // 那种情况下让人去重启只会白折腾一趟。
          if (
            result.ok &&
            (id === "restore" || id === "restore-snapshot") &&
            !(Array.isArray(result.conflicts) && result.conflicts.length > 0) &&
            result.message !== "no-changes" &&
            result.message !== "snapshot-unchanged"
          ) {
            setRestartNeeded(true);
          }
          let summary = "";
          if (result.ok) {
            const code = asText(result.message);
            // 关掉冲突弹窗是一次主动放弃：Host 记了失败历史，面板按失败样式提示
            // "恢复已取消"，不能让绿色的"成功"误导用户以为数据已经同步。
            if (id === "cancel-restore") {
              summary = statusLabel(code, t) || t("restoreCancelled");
              announce(summary, "error");
            }
            // 因冲突而停下的恢复，不是用户应当读成成功或失败的结果：
            // 冲突弹窗出现，等他选完边之后再通告真正结果。
            else if (
              Array.isArray(result.conflicts) &&
              result.conflicts.length > 0
            ) {
              summary = t("conflictNeeded");
              announce(summary, "info");
            } else {
              summary = statusLabel(code, t) || t("syncOk");
              announce(summary, "ok");
            }
          } else {
            // 失败要留详情：hint 只是标题，缺 git 可执行文件和权限错误
            // 的区别只存在于 Host 的原文里。
            const explained = explainHostError(result.message, t);
            summary =
              explained === asText(result.message)
                ? t("syncError") + " — " + explained
                : explained;
            announce(summary, "error");
          }
          // 只有真正有"报告"可看的动作才弹结果框：备份/恢复/回滚/应用选择
          // 会产出账目、安装或跳过提示；其余动作（改路径、快照）没有报告，
          // 弹一个只有标题的框是噪音。冲突本身由冲突弹窗接管，这里不重复。
          // 直接从本次 result 判断，不读上面的 state：setState 是异步的，
          // 同一轮里读到的还是上一次的值。
          const hasReport =
            result.installs !== undefined ||
            (Array.isArray(result.settingsSkipped) &&
              result.settingsSkipped.length > 0) ||
            (Array.isArray(result.syncGaps) && result.syncGaps.length > 0) ||
            (Array.isArray(result.enableSkipped) &&
              result.enableSkipped.length > 0) ||
            (result.connections && result.connections.applied > 0) ||
            result.restartRequired === true ||
            typeof result.configs === "number" ||
            typeof result.enabled === "number" ||
            Array.isArray(result.removed) ||
            Array.isArray(result.failures) ||
            (result.ok &&
              (id === "restore" || id === "restore-snapshot") &&
              result.message !== "no-changes" &&
              result.message !== "snapshot-unchanged");
          const isFlowAction =
            id === "backup" ||
            id === "restore" ||
            id === "restore-snapshot" ||
            id === "restore-commit" ||
            id === "rollback" ||
            id === "resolve-paths";
          if (
            hasReport &&
            isFlowAction &&
            !(Array.isArray(result.conflicts) && result.conflicts.length > 0)
          ) {
            setResultDialog({ id, summary });
          }
          settle(result);
        }
      }, 500);
      return outcome;
    },
    [
      locked,
      writable,
      ready,
      migrating,
      saving,
      syncing,
      dirty,
      form,
      t,
      readSyncResult,
      readSyncState,
      readSyncProgress,
    ],
  );

  // 三个入口都不再从按钮直接执行。它们长在同一行上、外观一致，而按下去分别会写一条
  // 提交、覆盖本机、钉一份退路——都不是「看一眼」的代价。所以先把种类放进 state，
  // 由 ConfirmActionModal 接管；真正的动作发生在第二次点头之后。
  const requestBackup = useCallback(() => setActionConfirm({ kind: "backup" }), []);
  const requestSnapshot = useCallback(() => setActionConfirm({ kind: "snapshot" }), []);
  const cancelActionConfirm = useCallback(() => {
    if (actionConfirm === null) return;
    setActionConfirm(null);
    announce(t("confirmCancelled"), "info");
  }, [actionConfirm, t]);
  // 放弃一条排队等插件的设置。队列原本只有"插件装上"这一个出口，用户不打算装
  // 那个插件时它需要一个明确的终点——否则队列永远排不空，提示永远挂在那里。
  const discardPending = useCallback(
    (id) => runAction("discard-pending", id, "discardPendingStarted"),
    [runAction],
  );
  // 回滚不直接从按钮执行。快照列表里每行都挨着一个按钮，而回滚会整份覆盖本机配置，
  // 且这条路径不经过仓库——手滑一次没有任何远端副本可以对照。所以先只把「要回滚到哪一份」
  // 放到 state 里，由确认卡片接管；真正的动作发生在用户第二次明确点头之后。
  const requestSnapshotRollback = useCallback((item) => {
    setSnapshotConfirm({
      id: item.id,
      files: typeof item.files === "number" ? item.files : 0,
      revision: item.revision === null || item.revision === undefined ? null : item.revision,
    });
  }, []);
  const cancelSnapshotRollback = useCallback(() => {
    if (snapshotConfirm === null) return;
    setSnapshotConfirm(null);
    announce(t("snapshotConfirmCancel"), "info");
  }, [snapshotConfirm, t]);
  // 确认之后才真的发出去。先清掉卡片：动作一开始，进度对话框就是唯一该被看见的东西，
  // 两个模态框叠在一起只会让人分不清哪个还能点。
  const confirmSnapshotRollback = useCallback(async () => {
    if (snapshotConfirm === null) return;
    const id = snapshotConfirm.id;
    setSnapshotConfirm(null);
    // `fromSnapshotConfirm` 与 `preview` 那条路径同理：此刻 `locked` 仍是上一步 render
    // 算出的 true（确认卡片本身在里面），不放开这一道闸，确认按钮按下去就是空操作。
    await runAction("restore-snapshot", id, "snapshotRollbackStarted", {
      fromSnapshotConfirm: true,
    });
  }, [snapshotConfirm, runAction]);
  const joinLocal = useCallback(
    () => runAction("join-local", "", "joinStarted"),
    [runAction],
  );
  const joinCloud = useCallback(
    () => runAction("join-cloud", "", "joinStarted"),
    [runAction],
  );
  // 恢复发现冲突路径时会在写入前停下，把列表交回来而不是猜。逐路径问一次，然后应用。
  const restoreNowAndCollect = useCallback(
    async (options) => {
      const result = await runAction(
        "restore",
        "",
        "restoreStarted",
        options,
      );
      if (
        result &&
        Array.isArray(result.conflicts) &&
        result.conflicts.length > 0
      ) {
        setConflicts(result.conflicts);
        setConflictDetails(
          Array.isArray(result.conflictDetails) ? result.conflictDetails : null,
        );
        setChoices({});
      }
      return result;
    },
    [runAction],
  );

  // 关掉冲突弹窗 = 放弃这次恢复。Host 记一条恢复失败历史，面板提示"已取消"，
  // 然后回到空闲态。冲突阶段一个字节都没写，所以无需回滚任何东西。
  const closeConflictDialog = useCallback(async () => {
    await runAction("cancel-restore", "", "cancelRestoreStarted", {
      fromConflict: true,
    });
    setConflicts(null);
    setConflictDetails(null);
    setChoices({});
  }, [runAction]);

  const chooseSide = useCallback((path, side) => {
    setChoices((previous) => Object.assign({}, previous, { [path]: side }));
  }, []);

  const fillEveryConflict = useCallback(
    (side) => {
      setChoices(() => {
        const next = {};
        for (const path of conflicts || []) next[path] = side;
        return next;
      });
    },
    [conflicts],
  );

  const applyChoices = useCallback(async () => {
    const paths = conflicts || [];
    // 每条冲突路径都必须选边。发一份不完整的映射，Host 会把剩下的再报一遍，
    // 看起来就像什么都没发生。
    const missing = paths.filter((path) => !choices[path]);
    if (missing.length > 0) {
      announce(t("conflictIncomplete"), "error");
      return;
    }
    const result = await runAction(
      "resolve-paths",
      JSON.stringify(choices),
      "resolveStarted",
    );
    if (!result || !result.ok) return;
    // Host 会报告仍未决定的路径。此时保持卡片打开而不是清掉它：
    // 关掉会让人以为恢复完成了，而其中一部分还在等选择。
    if (Array.isArray(result.conflicts) && result.conflicts.length > 0) {
      setConflicts(result.conflicts);
      setConflictDetails(
        Array.isArray(result.conflictDetails) ? result.conflictDetails : null,
      );
      return;
    }
    setConflicts(null);
    setConflictDetails(null);
    setChoices({});
  }, [conflicts, choices, runAction, t]);

  // 恢复按钮先要计划。恢复可能覆盖一套可用的配置，而已被替换的配置没有撤销，
  // 所以用户必须先看到会改什么——并且可以走开——才写入任何东西。
  const requestRestorePreview = useCallback(async () => {
    setPreview(null);
    const result = await runAction("preview", "", "previewStarted", {
      fromPreview: true,
      // 此刻 `locked` 仍是上一步 render 算出的 true（确认卡片本身在里面），
      // 不放开这一道闸，确认按钮按下去就是空操作。
      fromActionConfirm: true,
    });
    // 预览失败（远端为空、没有凭据助手）时原因已经通告过了，没有可确认的东西。
    if (!result || !result.ok) return;
    if (result.preview) setPreview(result.preview);
  }, [runAction]);

  // 恢复按钮的二次确认。它挡在「要计划」之前：预览本身不写任何东西，但它是三步里
  // 的第一步，先问一句比让用户在半路才发现点错要好。
  const requestRestore = useCallback(() => setActionConfirm({ kind: "restore" }), []);

  // 确认卡片上的「确认」：按种类分派。三条路各自的第一步不同——备份和快照直接发出，
  // 恢复则先向 Host 要一份只读计划，再由那张卡片收尾。
  const confirmAction = useCallback(async () => {
    if (actionConfirm === null) return;
    const kind = actionConfirm.kind;
    setActionConfirm(null);
    if (kind === "restore") {
      await requestRestorePreview();
      return;
    }
    await runAction(
      kind === "snapshot" ? "snapshot" : "backup",
      "",
      kind === "snapshot" ? "snapshotStarted" : "syncStarted",
      { fromActionConfirm: true },
    );
  }, [actionConfirm, requestRestorePreview, runAction]);

  // 确认：执行真正的恢复。动作一开始计划卡片就关闭、由进度行接管，
  // 用户永远不会看到针对已在运行的工作的确认框。
  //
  // 冲突路径不阻止这一步：恢复会在写入任何东西之前停下并把列表交回来，
  // 那正是打开逐路径冲突卡片的条件；在这里拒绝，用户就会拿到一份冲突列表却无从下手。
  const confirmRestore = useCallback(async () => {
    if (!preview) return;
    // 确认后的恢复从预览状态出发，而那是 `locked` 的一部分；`fromPreview` 只放开这一道闸。
    await restoreNowAndCollect({ fromPreview: true });
  }, [preview, restoreNowAndCollect]);

  const cancelPreview = useCallback(() => {
    setPreview(null);
    announce(t("previewCancelled"), "info");
  }, [t]);

  // 岔路的两个出口。'local' = 用本机覆盖仓库，'cloud' = 恢复到仓库那一版。
  // 两者都会先经过 `locked` 闸（卡片本身算一个待决状态），所以这里不需要额外防抖。
  const resolveDivergence = useCallback(
    (side) =>
      runAction("resolve-divergence", side, "divergenceResolving", {
        fromDivergence: true,
      }),
    [runAction],
  );

  const cancelDivergence = useCallback(() => {
    setDivergence(null);
    announce(t("divergenceCancelled"), "info");
  }, [t]);

  // 回退到某个提交。和快照回滚一样不直接从列表行执行：它整份覆盖本机配置，
  // 而这一条路径同样不写仓库，手滑没有远端副本可以对照。先只记下"要回到哪一版"，
  // 由确认卡片接管；真正的动作发生在第二次点头之后。
  const requestCommitRestore = useCallback((commit) => {
    if (commit === null || typeof commit !== "object") return;
    if (typeof commit.sha !== "string" || !/^[0-9a-f]{4,64}$/i.test(commit.sha)) return;
    setCommitConfirm({
      sha: commit.sha.toLowerCase(),
      at: typeof commit.at === "string" ? commit.at : "",
      kind: commit.kind === "backup" || commit.kind === "restore" ? commit.kind : null,
      revision:
        typeof commit.revision === "number" && Number.isInteger(commit.revision)
          ? commit.revision
          : null,
    });
  }, []);

  const cancelCommitRestore = useCallback(() => {
    if (commitConfirm === null) return;
    setCommitConfirm(null);
    announce(t("commitRestoreCancelled"), "info");
  }, [commitConfirm, t]);

  const confirmCommitRestore = useCallback(async () => {
    if (commitConfirm === null) return;
    const sha = commitConfirm.sha;
    setCommitConfirm(null);
    // `fromCommitConfirm` 与 `fromPreview` 同理：此刻 `locked` 仍是上一次 render
    // 算出的 true（确认卡片本身在里面），不放开这道闸，确认按钮按下去就是空操作。
    await runAction("restore-commit", sha, "commitRestoreStarted", {
      fromCommitConfirm: true,
    });
  }, [commitConfirm, runAction]);
  const rollback = useCallback(
    (id) => runAction("rollback", id, "rollbackStarted"),
    [runAction],
  );
  // 一台机器可能留下多个中断的 journal（崩溃、重试、再崩溃）。
  // 只回滚第一个，剩下的会带着一个按了像没反应的按钮留在列表里，
  // 所以按顺序撤销每个待决 id，遇到第一个失败就停。
  const rollbackAll = useCallback(
    async (ids) => {
      for (const id of ids) {
        const result = await rollback(id);
        if (result === null || result.ok !== true) return;
      }
    },
    [rollback],
  );

  // 明确确认过「没有基线」、而远端已有内容时必须拦住普通推送：backup() 会从无到有
  // 造出 revision 1，可能埋掉一个已有数据的仓库。远端为空则没有可埋的东西，
  // 推送本机现状是唯一正确的动作。未知（null/读取失败）也不能拦，
  // 否则一次瞬时读取失败就会锁死这个面板存在的意义——那两个按钮。
  const needsBaseline =
    syncState !== null &&
    syncState.hasBaseline === false &&
    !syncState.remoteEmpty;

  // git 探测的唯一出口：递增 gitProbeTrigger，让 Host 重建 transport（拾取刚改的
  // gitExecutable）、重探 git，并重发 gitEnvironment 与 credentialState 两者。
  // silent=true 供「首次切到设置页」用——那不是一次用户主动发起的检测，不该弹提示。
  // 短暂轮询刷新后的值，让面板无需重载就更新；探测始终不发布则保留原状态。
  // 探测是异步轮询：卸载后必须停下，否则 setTimeout 继续跑、setState 打到已卸载组件。
  // 用 ref 记录存活状态（回调闭包拿不到最新的局部变量），并把等待中的 timer 收进 ref 以便清理。
  const probeAliveRef = useRef(true);
  const probeTimerRef = useRef(null);
  const probeEnvironment = useCallback(async (silent = false) => {
    const nonce = Date.now();
    if (!silent) announce(t("envChecking"), "info");
    try {
      const ok = await form.set("gitProbeTrigger", nonce);
      if (!probeAliveRef.current) return;
      if (!ok) {
        if (!silent) announce(t("credentialUnknown"), "error");
        return;
      }
    } catch {
      if (probeAliveRef.current && !silent) announce(t("credentialUnknown"), "error");
      return;
    }
    if (!readGitEnvironment && !readCredentialState) return;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      // 有界等待（10 次 × 300ms），且 timer 可取消：卸载时 clearTimeout 后 Promise 不再 resolve。
      await new Promise((resolve) => {
        probeTimerRef.current = setTimeout(resolve, 300);
      });
      probeTimerRef.current = null;
      if (!probeAliveRef.current) return;
      // Host 会为这个触发器重发两个字段；两个都读，一次点击才能刷新整个区块而不是一半。
      // 读取失败当作"这一轮还没发布"继续等，别让一次性探测变成未处理的 rejection。
      let envState;
      let credState;
      try {
        envState = readGitEnvironment
          ? await readGitEnvironment()
          : null;
        credState = readCredentialState
          ? await readCredentialState()
          : null;
      } catch {
        continue;
      }
      if (!probeAliveRef.current) return;
      if (envState !== null && envState !== undefined) setGitEnv(envState);
      if (credState !== null && credState !== undefined)
        setCredential(credState);
      if (
        (envState !== null && envState !== undefined) ||
        (credState !== null && credState !== undefined)
      ) {
        if (!silent) announce("", "info");
        return;
      }
    }
    if (!silent && probeAliveRef.current) announce(t("credentialUnknown"), "error");
  }, [form, t, readGitEnvironment, readCredentialState]);

  // 「重新检测」按钮：一次有提示的探测。
  const recheckEnvironment = useCallback(
    () => probeEnvironment(false),
    [probeEnvironment],
  );

  // 切页。第一次进入「设置」时静默探测一次 git——探测是打开这页才有意义的工作，
  // 没必要在插件启动时付两次子进程的代价。用 ref 记住，来回切页不会重复探测；
  // 之后连接变化由 Host 重探，「重新检测」按钮由用户主动触发。
  const probedRef = useRef(false);
  const selectTab = useCallback((id) => {
    setTab(id);
    if (id === "settings" && !probedRef.current) {
      probedRef.current = true;
      void probeEnvironment(true);
    }
  }, [probeEnvironment]);

  // 「打开日志」交给 Host 做：面板在浏览器里，打不开本地文件夹。
  // 它走 volatile 触发器而不是动作通道——打开一个文件夹不是一次同步，不该让整个面板
  // 进入"正在同步"、也不该锁住备份/恢复按钮。写一个 nonce，轮询读回结果，然后给一句提示。
  const openLogs = useCallback(async () => {
    const nonce = Date.now();
    announce(t("openingLogs"), "info");
    try {
      const ok = await form.set("openLogsTrigger", nonce);
      if (!probeAliveRef.current) return;
      if (!ok) {
        announce(t("logsOpenFailed"), "error");
        return;
      }
    } catch {
      if (probeAliveRef.current) announce(t("logsOpenFailed"), "error");
      return;
    }
    if (!readOpenLogsState) return;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await new Promise((resolve) => {
        probeTimerRef.current = setTimeout(resolve, 300);
      });
      probeTimerRef.current = null;
      if (!probeAliveRef.current) return;
      let state;
      try {
        state = await readOpenLogsState();
      } catch {
        continue;
      }
      if (!probeAliveRef.current) return;
      if (state === null || state === undefined) continue;
      // 只认这一次点击之后发布的结果：Host 可能还挂着上一次的 ok。
      // 用 `<` 而不是 `<=`：同一毫秒内发布也算这一次。
      if (state.at < nonce) continue;
      announce(state.ok ? t("logsOpened") : t("logsOpenFailed"), state.ok ? "info" : "error");
      return;
    }
    if (probeAliveRef.current) announce(t("logsOpenFailed"), "error");
  }, [form, t, readOpenLogsState]);

  useEffect(
    () => {
      // StrictMode 下 effect 会 mount→unmount→mount，setup 里要把存活标志恢复回来。
      probeAliveRef.current = true;
      return () => {
        // 探测轮询必须随卸载停下：清 timer + 翻转存活标志（await 之后的步骤据此退出）。
        probeAliveRef.current = false;
        if (probeTimerRef.current !== null) clearTimeout(probeTimerRef.current);
        // 两者现在都是间隔：卡死守卫按 tick 走，与最后一次心跳比较，而不是在固定截止时间触发一次。
        if (syncTimer.current !== null) clearInterval(syncTimer.current);
        if (syncPollTimer.current !== null)
          clearInterval(syncPollTimer.current);
      };
    },
    [],
  );

  const statusNote = migrating
    ? t("migrationInProgress")
    : syncing
      ? progress || t("syncing")
      : note;
  const statusKind = migrating || syncing ? "info" : noteKind;

  return {
    actionConfirm,
    applyChoices,
    backgroundProgress,
    cancelActionConfirm,
    cancelCommitRestore,
    cancelDivergence,
    cancelPreview,
    choices,
    chooseSide,
    commitConfirm,
    commits,
    confirmAction,
    confirmCommitRestore,
    confirmRestore,
    conflictDetails,
    conflicts,
    connectionsReport,
    credential,
    defaultPath,
    dirty,
    discardPending,
    divergence,
    drafts,
    fillEveryConflict,
    gitEnv,
    installs,
    orphansRestored,
    interrupted,
    interruptedDismissed,
    joinCloud,
    joinLocal,
    locked,
    migrating,
    needsBaseline,
    neverSynced,
    openLogs,
    pick,
    preview,
    progress,
    recheckEnvironment,
    restartNeeded,
    requestBackup,
    requestCommitRestore,
    requestRestore,
    requestSnapshot,
    resolveDivergence,
    resultDialog,
    closeResultDialog: () => setResultDialog(null),
    closeConflictDialog,
    restoreDialogIsRollback,
    restoreDialogOpen,
    selectTab,
    rollback,
    rollbackAll,
    cancelSnapshotRollback,
    confirmSnapshotRollback,
    requestSnapshotRollback,
    snapshotConfirm,
    save,
    saving,
    setDraft,
    setFeature,
    setInterruptedDismissed,
    setTab,
    settingsRestartRequired,
    settingsSkipped,
    syncGaps,
    enableSkipped,
    rollbackReport,
    snap,
    statusKind,
    statusNote,
    syncState,
    syncing,
    t,
    tab,
    value,
    writable,
  };
}
