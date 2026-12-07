// 回滚快照前的二次确认。回滚是唯一一条"整份退回某一刻"的路径：
// 它不经过仓库，所以出错时没有任何远端副本可以对照。
// 快照列表里那一排按钮挨得太近，误点一次就生效的代价太高，因此必须挡一道。

import { h } from "../../core/runtime.js";
import { buttonBase, hintText, infoBox, primaryButton } from "../../core/styles.js";
import { formatStamp } from "../../data/format.js";
import { ModalFrame } from "./frame.js";

export function SnapshotRollbackModal({ snapshot, t, busy, onConfirm, onCancel }) {
  return h(ModalFrame, {
    t,
    title: t("snapshotConfirmTitle"),
    hint: t("snapshotConfirmHint"),
    dismissable: !busy,
    onDismiss: onCancel,
    children: h(
      "div",
      { style: infoBox },
      h(
        "div",
        { style: { ...hintText, margin: "0 0 6px", fontWeight: 600 } },
        t("snapshotConfirmBody"),
      ),
      h(
        "div",
        { style: { ...hintText, margin: "0 0 6px" } },
        formatStamp(snapshot.id),
      ),
      h(
        "div",
        // 把规模摆在确认按钮旁边：文件数是"这次会动多少东西"的唯一线索，
        // 而它恰好是误点之后最想反悔时才会去找的数字。
        { style: { ...hintText, margin: 0 } },
        t("snapshotConfirmFiles").replace("{n}", String(snapshot.files)) +
          (snapshot.revision === null ? "" : " · r" + snapshot.revision),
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
        busy ? t("syncing") : t("snapshotConfirmOk"),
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
        t("snapshotConfirmCancel"),
      ),
    ],
  });
}
