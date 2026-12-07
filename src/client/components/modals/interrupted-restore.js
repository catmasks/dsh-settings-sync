// 一个从未完成的恢复。用模态框而不是页内卡片呈现，因为一台半应用的机器不是一条通知：
// 用户要么撤销它，要么明确地放着不管。这也是唯一能覆盖「Host 在恢复途中被杀」的路径——
// 进程被杀死时 orchestrator.restore() 的失败分支根本不会跑，留下的 journal 是唯一证据。

import { h } from "../../core/runtime.js";
import { buttonBase, hintText, primaryButton } from "../../core/styles.js";
import { ModalFrame } from "./frame.js";

export function InterruptedRestoreModal({ ids, t, busy, onRollback, onDismiss }) {
  return h(ModalFrame, {
    t,
    title: t("restoreInterruptedTitle"),
    hint: t("restoreInterruptedHint"),
    dismissable: !busy,
    onDismiss,
    children: h(
      "div",
      null,
      ids.map((id) =>
        h(
          "p",
          {
            key: "interrupted:" + id,
            style: { ...hintText, margin: "0 0 6px" },
          },
          id,
        ),
      ),
    ),
    footer: [
      h(
        "button",
        {
          key: "rollback",
          type: "button",
          style: primaryButton,
          disabled: busy,
          onClick: () => onRollback(ids[0]),
        },
        busy ? t("syncing") : t("rollbackAction"),
      ),
      h(
        "button",
        {
          key: "later",
          type: "button",
          style: buttonBase,
          disabled: busy,
          onClick: onDismiss,
        },
        t("previewCancel"),
      ),
    ],
  });
}
