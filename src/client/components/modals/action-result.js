// 动作结果弹窗：恢复、回滚、备份之后"做了什么、漏了什么、要不要重载"全都在这里。
//
// 以前这些内容一部分贴在远端页、一部分贴在快照页，同一类报告两处出现，
// 用户根本分不清哪张卡片属于刚才那次点击。收进一个模态框后：
//   - 报告跟着动作走，不跟着标签页走；
//   - 只有真正有内容（账目/安装/跳过/重载/重启提示）时才弹；
//   - 外观统一由 frame.js 负责。

import { h } from "../../core/runtime.js";
import { explainInstallReason } from "../../data/format.js";
import { buttonBase, hintText, infoBox, sectionTitle } from "../../core/styles.js";
import { AccountingBox } from "../tabs/accounting.js";
import { RestartHint } from "../tabs/restart-hint.js";
import { SkippedBox } from "../tabs/skipped.js";
import { ModalFrame } from "./frame.js";

function installReportNode(installs, t) {
  if (!installs) return null;
  const empty =
    installs.installed.length === 0 &&
    installs.failed.length === 0 &&
    installs.skipped.length === 0 &&
    installs.pendingBuilds.length === 0 &&
    installs.drift.length === 0;
  return h(
    "div",
    null,
    h("div", { style: sectionTitle }, t("installTitle")),
    empty
      ? h("p", { style: { ...hintText, margin: "0" } }, t("installNone"))
      : h(
          "div",
          null,
          installs.installed.length > 0
            ? h(
                "p",
                { style: { ...hintText, margin: "0 0 8px" } },
                t("installInstalled") +
                  t("labelSep") +
                  installs.installed.join(t("listSep")),
              )
            : null,
          installs.failed.map((item) =>
            h(
              "p",
              {
                key: "failed:" + item.name,
                style: { ...hintText, margin: "0 0 8px" },
              },
              t("installFailed") +
                t("labelSep") +
                item.name +
                " — " +
                explainInstallReason(item.reason, t),
            ),
          ),
          installs.skipped.map((item) =>
            h(
              "p",
              {
                key: "skipped:" + item.name,
                style: { ...hintText, margin: "0 0 8px" },
              },
              t("installSkipped") +
                t("labelSep") +
                item.name +
                " — " +
                explainInstallReason(item.reason, t, { detail: false }),
            ),
          ),
          installs.skipped.length > 0
            ? h(
                "div",
                { style: infoBox, role: "status" },
                h("div", null, t("installSkippedHint")),
              )
            : null,
          installs.drift.length > 0
            ? h(
                "div",
                { style: infoBox, role: "status" },
                h(
                  "div",
                  null,
                  t("installDrift") +
                    t("labelSep") +
                    installs.drift
                      .map(
                        (item) =>
                          item.name + " " + item.local + " → " + item.remote,
                      )
                      .join(t("listSep")),
                ),
                h(
                  "div",
                  { style: { marginTop: "6px" } },
                  t("installDriftHint"),
                ),
              )
            : null,
          installs.pendingBuilds.length > 0
            ? h(
                "div",
                { style: infoBox, role: "status" },
                h(
                  "div",
                  null,
                  t("installPending") +
                    t("labelSep") +
                    installs.pendingBuilds.join(t("listSep")),
                ),
                h(
                  "div",
                  { style: { marginTop: "6px" } },
                  t("installPendingHint"),
                ),
              )
            : null,
        ),
  );
}

// 同步缺口：备份时因安全/身份策略被剥掉、永远不会搬到 B 机的设置键。
// 每条是 { name: 插件行 id, keys: 被剥掉的叶子键 }。形状与 SkippedBox 不同，
// 所以单独渲染，把键名逐个列出来让用户知道自己要在本机重填什么。
function syncGapsNode(syncGaps, t) {
  if (!Array.isArray(syncGaps) || syncGaps.length === 0) return null;
  return h(
    "div",
    { style: infoBox, role: "status" },
    h("div", { style: sectionTitle }, t("syncGapsTitle")),
    syncGaps.map((gap) =>
      h(
        "p",
        {
          key: "gap:" + gap.name,
          style: { ...hintText, margin: "0 0 6px" },
        },
        gap.name +
          t("labelSep") +
          t("syncGapsKeys") +
          " " +
          (gap.keys.length > 0 ? gap.keys.join(t("listSep")) : "—"),
      ),
    ),
    h("div", { style: { marginTop: "6px" } }, t("syncGapsHint")),
  );
}

export function ActionResultModal({ result, panel, t, onClose }) {
  const {
    installs,
    orphansRestored,
    settingsSkipped,
    syncGaps,
    enableSkipped,
    rollbackReport,
    settingsRestartRequired,
    connectionsReport,
    restartNeeded,
    syncing,
  } = panel;

  // 只报结果条数。连接器怎么载入属于实现细节，用户不需要为此读一段说明。
  const connectionsLine = () => {
    if (!connectionsReport || !(connectionsReport.applied > 0)) return null;
    const applied = t("connectionsApplied").replace(
      "{n}",
      String(connectionsReport.applied),
    );
    const skipped =
      typeof connectionsReport.skipped === "number" &&
      connectionsReport.skipped > 0
        ? t("connectionsSkipped").replace(
            "{n}",
            String(connectionsReport.skipped),
          )
        : "";
    return applied + skipped;
  };

  const hasDetails =
    installs !== null ||
    settingsSkipped !== null ||
    syncGaps !== null ||
    enableSkipped !== null ||
    rollbackReport !== null ||
    connectionsLine() !== null ||
    (typeof orphansRestored === "number" && orphansRestored > 0) ||
    restartNeeded === true ||
    settingsRestartRequired === true;

  return h(ModalFrame, {
    t,
    title: t("resultTitle"),
    hint: result.summary || "",
    dismissable: !syncing,
    onDismiss: onClose,
    children: h(
      "div",
      null,
      hasDetails
        ? h(
            "div",
            null,
            h(AccountingBox, { report: rollbackReport, t }),
            installReportNode(installs, t),
            typeof orphansRestored === "number" && orphansRestored > 0
              ? h(
                  "div",
                  { style: infoBox, role: "status" },
                  t("orphansRestored").replace("{n}", String(orphansRestored)),
                )
              : null,
            h(SkippedBox, {
              t,
              title: t("settingsSkippedTitle"),
              items: settingsSkipped,
              hint: t(
                settingsRestartRequired
                  ? "settingsSkippedRestartHint"
                  : "settingsSkippedHint",
              ),
            }),
            syncGapsNode(syncGaps, t),
            h(SkippedBox, {
              t,
              title: t("enableSkippedTitle"),
              items: enableSkipped,
              hint: t("enableSkippedHint"),
            }),
            connectionsLine() !== null
              ? h("div", { style: infoBox, role: "status" }, connectionsLine())
              : null,
            // 刚写完文件、运行中的插件还是旧的。新装的包要等重启才加载那一条
            // 由上面的 SkippedBox 用 settingsSkippedRestartHint 说，不在这里重复。
            h(RestartHint, { t, show: restartNeeded === true }),
          )
        : null,
    ),
    footer: [
      h(
        "button",
        {
          key: "close",
          type: "button",
          style: buttonBase,
          disabled: syncing,
          onClick: onClose,
        },
        t("modalClose"),
      ),
    ],
  });
}
