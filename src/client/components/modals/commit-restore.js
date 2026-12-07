// 回退到仓库里某个提交之前的确认。与快照回滚同形：都是整份覆盖本机、
// 都不经过仓库，所以都必须先明确点头一次。
// 区别在于这里要说清"远端不动"——用户最怕的是回退把仓库也改旧了。

import { h } from "../../core/runtime.js";
import { buttonBase, hintText, infoBox, primaryButton } from "../../core/styles.js";
import { ModalFrame } from "./frame.js";

export function CommitRestoreModal({ commit, t, busy, onConfirm, onCancel }) {
  return h(ModalFrame, {
    t,
    title: t("commitRestoreTitle"),
    hint: t("commitRestoreHint"),
    dismissable: !busy,
    onDismiss: onCancel,
    children: h(
      "div",
      { style: infoBox },
      h(
        "div",
        { style: { ...hintText, margin: "0 0 6px", fontWeight: 600 } },
        t("commitRestoreBody"),
      ),
      h(
        "div",
        { style: { ...hintText, margin: "0 0 6px" } },
        (commit.at === "" ? commit.sha.slice(0, 7) : new Date(commit.at).toLocaleString()) +
          " · " +
          commit.sha.slice(0, 7),
      ),
      h(
        "div",
        { style: { ...hintText, margin: "0 0 6px" } },
        (commit.kind === null
          ? t("historyUnlabeled")
          : t(commit.kind === "backup" ? "historyBackup" : "historyRestore")) +
          (commit.revision === null ? "" : " · r" + commit.revision),
      ),
      h(
        "div",
        { style: { ...hintText, margin: 0 } },
        t("commitRestoreScope"),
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
        busy ? t("syncing") : t("commitRestoreOk"),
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
        t("commitRestoreCancel"),
      ),
    ],
  });
}
