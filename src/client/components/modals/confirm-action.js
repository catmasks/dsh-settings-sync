// 「立即备份 / 立即恢复 / 生成快照」三个按钮共用的二次确认。
//
// 三个按钮都长在标题行上、彼此只隔几十像素，而且点下去就是一个真实的动作：
// 备份会往仓库写一条提交，恢复会用仓库覆盖本机，快照会把当前状态钉成一份退路。
// 三个都不是「看一眼」的代价，但它们的按钮看起来完全一样，所以统一挡一道。
//
// 这里刻意只有一句话的取舍说明，不复述操作手册：用户已经知道按钮上写的是什么，
// 需要知道的只是「按下去会发生什么、能不能反悔」。

import { h } from "../../core/runtime.js";
import { buttonBase, hintText, infoBox, primaryButton } from "../../core/styles.js";
import { ModalFrame } from "./frame.js";

// 每个动作只需要四段文案：标题、一句提示、正文里的一句后果、确认按钮。
// 表格而不是 if 链：新增第四个入口时只加一行，弹窗本身不用改。
const KINDS = {
  backup: ["confirmBackupTitle", "confirmBackupHint", "confirmBackupBody", "confirmBackupOk"],
  restore: ["confirmRestoreTitle", "confirmRestoreHint", "confirmRestoreBody", "confirmRestoreOk"],
  snapshot: ["confirmSnapshotTitle", "confirmSnapshotHint", "confirmSnapshotBody", "confirmSnapshotOk"],
};

export function ConfirmActionModal({ action, t, busy, onConfirm, onCancel }) {
  const keys = action === null ? undefined : KINDS[action.kind];
  if (keys === undefined) return null;
  const [titleKey, hintKey, bodyKey, okKey] = keys;
  return h(ModalFrame, {
    t,
    title: t(titleKey),
    hint: t(hintKey),
    dismissable: !busy,
    onDismiss: onCancel,
    children: h(
      "div",
      { style: infoBox },
      h(
        "div",
        { style: { ...hintText, margin: 0 } },
        t(bodyKey),
      ),
    ),
    footer: [
      h(
        "button",
        {
          key: "confirm",
          type: "button",
          style: primaryButton,
          disabled: busy,
          onClick: onConfirm,
        },
        busy ? t("syncing") : t(okKey),
      ),
      h(
        "button",
        {
          key: "cancel",
          type: "button",
          style: buttonBase,
          disabled: busy,
          onClick: onCancel,
        },
        t("confirmCancel"),
      ),
    ],
  });
}
