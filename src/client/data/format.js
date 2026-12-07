// 把 Host 的原始值翻译成人能读的文字：快照时间戳、动作进度、错误码。
//
// 这里全是纯函数，不碰 React，也不碰 ctx —— 所以可以直接被测试调用。

import { AUTO_BACKUP_VALUES, DEFAULT_FEATURES } from "../core/constants.js";

// 三个上限的默认值。Host 侧同名 volatile 字段缺省时也用这些数，
// 面板在快照还没发布（或字段缺失/非法）时必须回落到同一组值，
// 否则草稿会凭空变成「已修改」，用户还没动过就看到脏标记。
export const DEFAULT_MAX_SNAPSHOTS = 10;
// 首页「最近活动」的默认条数，与 src/host/core/constants.js 的 DEFAULT_ACTIVITY_LIMIT 对齐。
// 它既是历史的保留上限，也是展示上限——两个数字分开会让面板没法自证「显示的就是全部」。
export const DEFAULT_ACTIVITY_LIMIT = 50;
// 与 src/host/core/constants.js 的 DEFAULT_MAX_TOTAL_MEGABYTES / MIN / MAX 对齐。
// 面板里填的是 MB 数字，Host 侧换算成字节；两边默认值必须一致，否则草稿会凭空变脏。
export const DEFAULT_MAX_TOTAL_MEGABYTES = 4;
export const MIN_MAX_TOTAL_MEGABYTES = 1;
export const MAX_MAX_TOTAL_MEGABYTES = 32;

export const asText = (v) => (typeof v === "string" ? v : "");
// Host 详情可能来自 git stderr、安装器或连接器，里面也许带着带 token 的 URL、
// Bearer 头或整块私钥。面板会把它显示成 title/文案，所以展示前必须先脱敏。
// 与 src/host/core/errors.js 的 redactError 保持同一组规则（客户端 bundle 走 esbuild，
// 不能跨模块 import host 侧文件，因此这里放一份等价实现）。
export const redactText = (v) => asText(v)
  .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[REDACTED PRIVATE KEY]")
  .replace(/\/\/[^\/@\s]+@/g, "//***@")
  .replace(/(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]+/gi, "$1 ***")
  .replace(/(token|password|secret|api[_-]?key|private[_-]?key|authorization)=[^\s&]+/gi, "$1=***")
  // JSON 形式："token": "sk-..." / "apiKey":"xyz"。
  .replace(/("(?:token|password|secret|api[_-]?key|private[_-]?key|authorization)"\s*:\s*)"(?:[^"\\]|\\.)*"/gi, '$1"***"')
  // 冒号形式：X-Api-Key: sk-... / password: hunter2（负向断言排除 URL 的 //）。
  .replace(/\b(token|password|secret|api[_-]?key|private[_-]?key|authorization|x-api-key)\b(\s*:\s*)(?!\/\/)[^\s,;"'}\]]+/gi, '$1$2***')
  .slice(0, 500);
// 旧配置里的 `user`（逐项裁决）与新语义的 `prompt`（弹窗裁决）是同一件事。
// 下拉框只有 local/prompt 两项，旧值不归一化的话会显示成空白。
export const asConflictPolicy = (v) => {
  const text = asText(v);
  if (text === "user") return "prompt";
  return text === "prompt" ? "prompt" : "local";
};
// 快照 id 是 `2026-12-03T03-45-08-606Z`（冒号点号换成连字符，见 Host 的 snapshotStamp）。
// 直接显示这串东西，用户得自己在脑子里做一次日期解析；这里还原成
// 「2026/12/03 11:45:08」。解析失败就原样返回，绝不因为格式化而隐藏一条记录。
export const formatStamp = (id) => {
  const text = asText(id);
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})(?:-(\d{3}))?Z$/.exec(
      text,
    );
  if (!match) return text;
  const [, y, mo, d, hh, mi, ss, ms] = match;
  const date = new Date(
    Date.UTC(
      Number(y),
      Number(mo) - 1,
      Number(d),
      Number(hh),
      Number(mi),
      Number(ss),
      ms ? Number(ms) : 0,
    ),
  );
  if (Number.isNaN(date.getTime())) return text;
  const pad = (n) => String(n).padStart(2, "0");
  // 用本地时区显示：快照是给人回滚用的，人对照的是自己墙上的钟。
  // 月日不补零，跟系统里其他时间显示保持一致：`2026/12/3 11:45:08`。
  return (
    date.getFullYear() +
    "/" +
    (date.getMonth() + 1) +
    "/" +
    date.getDate() +
    " " +
    pad(date.getHours()) +
    ":" +
    pad(date.getMinutes()) +
    ":" +
    pad(date.getSeconds())
  );
};
// 只认白名单里的分钟数，其它值一律读作「关闭」。
export const asInterval = (v) => (AUTO_BACKUP_VALUES.indexOf(v) >= 0 ? v : 0);
// 数字输入框可能给出字符串、NaN、小数或越界值。钳到 5..100 的整数，
// 非法值回退到默认值——绝不把 "abc" 或 0 送进 form.mutate()。
// 保留份数最少 5 份：再少就失去"留退路"的意义，用户设更低也无益。
export const asCount = (v, fallback) => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n)) return fallback;
  return Math.min(100, Math.max(5, Math.trunc(n)));
};
// 总量额度用 MB，区间与 Host 硬顶一致（1~32）。不能复用 asCount：它把值夹到 5~100。
export const asMegabytes = (v, fallback = DEFAULT_MAX_TOTAL_MEGABYTES) => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n)) return fallback;
  return Math.min(MAX_MAX_TOTAL_MEGABYTES, Math.max(MIN_MAX_TOTAL_MEGABYTES, Math.trunc(n)));
};

// 一行描述 Host 此刻在做什么。
//
// 只有真正"没有工作"时才留空——短动作闪半秒的进度行是噪音。但"还在等宿主"
// 绝不是没有工作：那一段最长能到一分钟，留空就等于让面板在用户最需要解释的
// 时候静止不动。所以未识别的相位一律回落到一句通用的"正在进行"，宁可含糊
// 也不能空白。
export const describeProgress = (progress, t) => {
  const total = typeof progress.total === "number" ? progress.total : 0;
  const done = typeof progress.done === "number" ? progress.done : 0;
  const current = asText(progress.current);
  const counts = () =>
    total <= 0
      ? ""
      : " " +
        t("progressCounts")
          .replace("{done}", String(done))
          .replace("{total}", String(total));
  if (progress.phase === "fetching") return t("progressFetching");
  if (progress.phase === "installing") {
    if (total <= 0) return t("progressInstallingUnknown");
    return (
      (current === ""
        ? t("progressInstalling")
        : t("progressInstallingNamed").replace("{name}", current)) +
      " " +
      t("progressCounts")
        .replace("{done}", String(done))
        .replace("{total}", String(total))
    );
  }
  if (progress.phase === "applying") {
    if (total <= 0) return t("progressApplying");
    return t("progressApplying") + counts();
  }
  // 回滚特有：读本地快照、逐项应用启用状态、等宿主 reload、写配置。
  // 这四段过去全部沉默或挤在 "applying" 里，用户看不出回滚到底走到哪。
  if (progress.phase === "snapshot-reading")
    return t("progressReadingSnapshot");
  if (progress.phase === "enabling") {
    if (total <= 0) return t("progressEnabling");
    return (
      t("progressEnablingNamed").replace(
        "{name}",
        current === "" ? t("progressEnabling") : current,
      ) +
      " " +
      t("progressCounts")
        .replace("{done}", String(done))
        .replace("{total}", String(total))
    );
  }
  if (progress.phase === "settling")
    return t("progressSettling").replace("{s}", String(Math.max(0, done)));
  if (progress.phase === "writing") {
    if (total <= 0) return t("progressWriting");
    return t("progressWriting") + counts();
  }
  // 未知相位：宿主上报了但没有对应文案（版本不一致、或新加的相位）。
  // 明说"正在进行"而不是空白，面板才不会看起来停住。
  if (typeof progress.phase === "string" && progress.phase !== "done")
    return t("progressWorking");
  return "";
};

// Host 的失败以英文 [stage] CODE: detail 抵达。面板是本地化的，
// 所以把用户能采取行动的错误码映射成具体指引，其余回落原文：
// 没有映射的码也必须可见，而不是被一句通用文案盖掉。
export const HOST_ERROR_HINTS = [
  ["[setup] NOT_CONFIGURED", "errSetup"],
  ["[git] CREDENTIAL_HELPER_MISSING", "errCredentialHelper"],
  ["[git] INVALID_REPO", "errInvalidRepo"],
  ["[git] EXECUTABLE_NOT_FOUND", "errGitMissing"],
  ["[git] GIT_TIMEOUT", "errGitTimeout"],
  ["[state] WORKSPACE_FORBIDDEN", "errWorkspaceForbidden"],
  ["[state] INVALID_WORKSPACE", "errInvalidWorkspace"],
  ["[restore] REMOTE_EMPTY", "errRemoteEmpty"],
  ["[resolve] UNRESOLVED_CONFLICT", "errConflict"],
  ["[restore] APPLY_FAILED", "errApplyFailed"],
  ["[backup] HEAD_CHANGED", "errHeadChanged"],
  // 采集侧的额度是硬闸：超了就整次失败，一个字节都没写。这条必须给用户
  // 可执行的下一步（调大上限或删文件），否则他只看到一串字节数。
  // 采集层报 [data]，跨类别汇总超限则由 manifest 校验报 [manifest]，两处同一句文案。
  ["[data] TOO_LARGE", "errDataTooLarge"],
  ["[manifest] TOO_LARGE", "errDataTooLarge"],
  // 兜底：备份已经在历史分叉处停下来问用户了，所以这一条只会在用户明确选了
  // "用本机覆盖"之后远端又被动过时出现。前缀 GIT_FAILED 覆盖了太多情况
  // （超时、权限、网络），所以它必须额外带一个 `contains` 才匹配。
  ["[git] GIT_FAILED", "errNonFastForward", "non-fast-forward"],
];

// 提示只是标题，永远不替代详情。只被告知「恢复失败且已回滚」的用户，
// 无法区分是缺 git 可执行文件还是权限错误，而这个区别只存在于 Host 的详情里。
export function explainHostError(message, t) {
  const text = redactText(message);
  for (const [needle, key, contains] of HOST_ERROR_HINTS) {
    if (text.indexOf(needle) !== 0) continue;
    // 带 `contains` 的条目是"同一个前缀下的某一种具体情况"：不匹配就继续找下一条，
    // 而不是抢在更精确的条目前面把泛化文案贴上去。
    if (typeof contains === "string" && text.indexOf(contains) === -1) continue;
    const rest = text.slice(needle.length).replace(/^:\s*/, "").trim();
    return rest === "" ? t(key) : t(key) + " — " + rest;
  }
  return text;
}

// Host 在安装报告里给每条「跳过/失败」附一句 reason。那些句子是给日志和
// 清单看的英文技术说明（例如 `unsupported install spec: github:owner/repo`），
// 直接摆给用户等于什么都没说。这里按前缀翻成人话，翻不了的才回落原文——
// 宁可露出原文，也不要编一句和实情不符的解释。
const INSTALL_REASON_RULES = [
  ["unsupported install spec:", "reasonNotFixedVersion"],
  ["installed by the DSH installation; nothing to install", "reasonBundled"],
  ["this Host cannot install packages", "reasonCannotInstall"],
  ["install refused", "reasonInstallRefused"],
  ["install reported failure", "reasonInstallRefused"],
  ["plugin is not installed on this machine", "reasonNotInstalledHere"],
  ["enabling timed out", "reasonEnableTimeout"],
  ["install spec is missing", "reasonUnknownSource"],
];

export function explainInstallReason(reason, t, { detail = true } = {}) {
  const text = redactText(reason);
  if (text === "") return "";
  for (const [prefix, key] of INSTALL_REASON_RULES) {
    if (text.indexOf(prefix) !== 0) continue;
    // 跳过行只讲结论：那一整块本来就在说「这些不重要」，
    // 再把 github:owner/repo 这类原始 spec 摊在用户面前没有意义。
    // 失败行要保留来源，用户才能据此去修。
    if (!detail) return t(key);
    // 具体是哪个安装源，对用户有意义（他能据此把包装成固定版本），
    // 所以保留前缀后面那一段，只是不再把英文前缀本身显示出来。
    const rest = text.slice(prefix.length).replace(/^:\\s*/, "").trim();
    return rest === "" ? t(key) : t(key) + " — " + rest;
  }
  return text;
}

// Host 用状态 token 报告备份结果（见 src/host/sync/orchestrator.js）。
// 已知 token 给本地化文案。未知 token 不再拼到通知栏上：它只是协议里的
// 英文标识（`restored-snapshot` 之类），用户读不懂，也不该出现在界面上。
export const STATUS_LABELS = {
  "backed-up": "syncBackedUp",
  "no-changes": "syncNoChanges",
  // 定时恢复发现远端 HEAD 与本机记录一致：没有新东西可恢复，什么都没跑。
  // 与 no-changes 分开说，是因为它根本没做规划，不是"算完发现没差异"。
  "up-to-date": "syncUpToDate",
  "needs-choice": "syncNeedsChoice",
  "needs-divergence-choice": "divergenceNeeded",
  restored: "syncRestored",
  joined: "syncJoined",
  "adopted-local": "syncAdoptedLocal",
  "adopted-cloud": "syncAdoptedCloud",
  "rolled-back": "syncRolledBack",
  snapshotted: "syncSnapshotted",
  "restored-snapshot": "syncSnapshotRestored",
  // 回滚跑完了，但本机设置本来就和快照一致。报"已回滚"会让用户以为改动
  // 发生过了，实际上一个字都没写。
  "snapshot-unchanged": "syncSnapshotUnchanged",
  // 快照里的插件本机没装，配置排队等它装上。与"本来就一致"必须分开：前者
  // 用户装完插件重启才生效，后者什么都不用做。
  "snapshot-queued": "syncSnapshotQueued",
  // 只装包的恢复：没有任何文件变化，但确实下载了东西，所以不算「无变化」。
  installed: "syncInstalledPackages",
  // 用户主动丢掉一条排队设置。它不是失败，也不是"应用了"——队列里少了一条而已。
  "pending-discarded": "syncPendingDiscarded",
  // 关掉冲突弹窗 = 放弃这次恢复。Host 记了一条失败历史，状态回到空闲。
  "restore-cancelled": "restoreCancelled",
  // 打开日志目录只是把文件夹交给系统文件管理器，不改变同步状态。
  "logs-opened": "logsOpened",
};

// 把 Host 的状态 token 换成当前语言的文案。未知 token 返回空串——通知栏
// 只说明结果，不该把协议里的英文标识（`restored-snapshot` 之类）漏到界面上。
export function statusLabel(code, t) {
  const key = STATUS_LABELS[code];
  return key ? t(key) : "";
}

export function draftFrom(snap) {
  const value =
    snap && snap.value && typeof snap.value === "object" ? snap.value : {};
  const rawFeatures =
    value.features && typeof value.features === "object"
      ? value.features
      : {};
  const features = {};
  for (const key of Object.keys(DEFAULT_FEATURES)) {
    features[key] =
      typeof rawFeatures[key] === "boolean"
        ? rawFeatures[key]
        : DEFAULT_FEATURES[key];
  }
  return {
    workspacePath: asText(value.workspacePath),
    repo: asText(value.repo),
    branch: asText(value.branch) || "main",
    enabledStateConflictPolicy:
      asConflictPolicy(value.enabledStateConflictPolicy),
    autoBackupInterval: asInterval(value.autoBackupInterval),
    autoRestoreInterval: asInterval(value.autoRestoreInterval),
    gitExecutable: asText(value.gitExecutable),
    maxSnapshots: asCount(value.maxSnapshots, DEFAULT_MAX_SNAPSHOTS),
    activityLimit: asCount(value.activityLimit, DEFAULT_ACTIVITY_LIMIT),
    maxTotalMegabytes: asMegabytes(value.maxTotalMegabytes),
    pluginDataPaths: asText(value.pluginDataPaths),
    // 默认开启：老配置里没有这个字段，缺省就是 true。
    errorLogEnabled: value.errorLogEnabled !== false,
    features,
  };
}

export function currentFieldsFrom(snap) {
  const value =
    snap && snap.value && typeof snap.value === "object" ? snap.value : {};
  return {
    workspacePath: asText(value.workspacePath),
    repo: asText(value.repo),
    branch: asText(value.branch) || "main",
    enabledStateConflictPolicy:
      asConflictPolicy(value.enabledStateConflictPolicy),
    autoBackupInterval: asInterval(value.autoBackupInterval),
    autoRestoreInterval: asInterval(value.autoRestoreInterval),
    gitExecutable: asText(value.gitExecutable),
    maxSnapshots: asCount(value.maxSnapshots, DEFAULT_MAX_SNAPSHOTS),
    activityLimit: asCount(value.activityLimit, DEFAULT_ACTIVITY_LIMIT),
    maxTotalMegabytes: asMegabytes(value.maxTotalMegabytes),
    pluginDataPaths: asText(value.pluginDataPaths),
    errorLogEnabled: value.errorLogEnabled !== false,
  };
}
