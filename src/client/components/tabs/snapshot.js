// 「快照」页：本地历史。与仓库那条线完全无关，所以单独一页。
//
// 回滚的账目、跳过项与重载提示已收进统一的结果弹窗（components/modals/action-result.js），
// 由回滚动作自动弹出；这里只保留快照列表本身，不再常驻任何报告卡片。

import { h } from "../../core/runtime.js";
import { actionRow, box, buttonBase, hintText, primaryButton, sectionTitle, snapshotList, snapshotMeta, snapshotRow, snapshotSpacer, snapshotWhen } from "../../core/styles.js";
import { formatStamp } from "../../data/format.js";

export function SnapshotTab({ panel }) {
  const {
    dirty,
    locked,
    needsBaseline,
    requestSnapshot,
    requestSnapshotRollback,
    syncState,
    syncing,
    t,
    tab,
  } = panel;

  return h(
    "div",
    null,
    // 本地快照：与仓库那条线完全无关的一条退路。仓库没配、凭据助手没装、
    // 甚至从没联网，它都照样能用——所以它不跟着 needsBaseline 隐藏。
    // 列表为空时仍然渲染：卡片要能解释「为什么是空的」并给出唯一能做的动作。
    syncState && syncState.hasBaseline !== null
      ? h(
          "div",
          { style: box },
          h(
            "div",
            { style: actionRow },
            h("div", { style: sectionTitle }, t("snapshotTitle")),
            h("span", { style: snapshotSpacer }),
            h(
              "button",
              {
                type: "button",
                style: primaryButton,
                // 与备份同一把锁：快照读的就是此刻的插件配置，
                // 有未保存修改时留下的是「用户还没决定要什么」的那一版。
                disabled: locked || dirty || syncing,
                title: dirty ? t("dirty") : t("snapshotTake"),
                // 快照本身不破坏任何东西，但它会把「此刻」钉成一份退路，
                // 而按钮和回滚按钮在同一屏上——误点到这张卡片比误点回滚便宜得多。
                onClick: requestSnapshot,
              },
              syncing ? t("syncing") : t("snapshotTake"),
            ),
          ),
          h(
            "p",
            { style: { ...hintText, margin: "8px 0 12px" } },
            t("snapshotHint"),
          ),
          syncState.snapshots.length === 0
            ? h(
                "p",
                { style: { ...hintText, margin: "0" } },
                t("snapshotEmpty"),
              )
            : h(
                "div",
                { style: snapshotList },
                syncState.snapshots.map((item) =>
                  h(
                    "div",
                    { key: item.id, style: snapshotRow },
                    // 时间在前：回滚时人先按"哪一份"定位，再确认规模。
                    // id 放进 title，需要精确对应目录名时悬停即可看到。
                    h(
                      "span",
                      { style: snapshotWhen, title: item.id },
                      formatStamp(item.id),
                    ),
                    h(
                      "span",
                      { style: snapshotMeta },
                      item.generatedAt === null
                        ? t("snapshotBroken")
                        : item.files +
                          " " +
                          t("snapshotFiles") +
                          (item.revision === null
                            ? ""
                            : " · r" + item.revision),
                    ),
                    h("span", { style: snapshotSpacer }),
                    h(
                      "button",
                      {
                        type: "button",
                        style: buttonBase,
                        disabled:
                          locked ||
                          dirty ||
                          syncing ||
                          item.generatedAt === null,
                        title: dirty
                          ? t("dirty")
                          : t("snapshotRestoreHint"),
                        // 只登记「要回滚到哪一份」，真正的动作在确认卡片里发生。
                        onClick: () => requestSnapshotRollback(item),
                      },
                      syncing
                        ? t("snapshotRestoring")
                        : t("snapshotRestore"),
                    ),
                  ),
                ),
              ),
        )
      : null,
    tab === "snapshot" &&
      !(syncState && syncState.hasBaseline !== null)
      ? h(
          "div",
          { style: box },
          h("p", { style: hintText }, t("unavailable")),
        )
      : null,
  );
}
