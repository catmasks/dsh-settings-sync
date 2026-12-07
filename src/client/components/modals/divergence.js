// 历史分叉的裁决。新机器的工作区仓库是各自 `git init` 出来的，首个提交是无父的
// 根提交：它和仓库里已有的历史没有共同祖先，push 无论如何都会被 non-fast-forward
// 拒绝。这里不能替用户挑一边——覆盖仓库和丢开本机都不可逆——所以只把两条路摆出来。

import { h } from "../../core/runtime.js";
import { buttonBase, hintText, primaryButton } from "../../core/styles.js";
import { ModalFrame } from "./frame.js";

export function DivergenceModal({ divergence, t, busy, onResolve, onCancel }) {
  return h(ModalFrame, {
    t,
    title: t("divergenceTitle"),
    hint: t("divergenceHint"),
    dismissable: !busy,
    onDismiss: onCancel,
    children: h(
      "div",
      null,
      h(
        "div",
        { style: { ...hintText, margin: "0 0 10px" } },
        t("divergenceBody"),
      ),
      divergence && divergence.remoteHead
        ? h(
            "div",
            { style: { ...hintText, margin: "0 0 12px" } },
            t("divergenceRemoteHead") +
              " " +
              String(divergence.remoteHead).slice(0, 12),
          )
        : null,
      h(
        "div",
        { style: { ...hintText, margin: "0 0 6px", fontWeight: 600 } },
        t("divergenceLocalTitle"),
      ),
      h(
        "div",
        { style: { ...hintText, margin: "0 0 12px" } },
        t("divergenceLocalBody"),
      ),
      h(
        "div",
        { style: { ...hintText, margin: "0 0 6px", fontWeight: 600 } },
        t("divergenceCloudTitle"),
      ),
      h(
        "div",
        { style: { ...hintText, margin: 0 } },
        t("divergenceCloudBody"),
      ),
    ),
    footer: [
      h(
        "button",
        {
          key: "local",
          type: "button",
          style: primaryButton,
          disabled: busy,
          onClick: () => onResolve("local"),
        },
        busy ? t("syncing") : t("divergenceLocalAction"),
      ),
      h(
        "button",
        {
          key: "cloud",
          type: "button",
          style: buttonBase,
          disabled: busy,
          onClick: () => onResolve("cloud"),
        },
        t("divergenceCloudAction"),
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
        t("divergenceCancel"),
      ),
    ],
  });
}
