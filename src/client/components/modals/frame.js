// 所有模态框共享的外框：统一的遮罩 / 卡片 / 标题 / 提示 / 页脚。
//
// 这是弹窗 UI 风格的唯一入口——要改所有弹窗的外观，改这里一次即可。
// 各弹窗模块只负责自己的正文和按钮，通过 ModalFrame 拿到一致的壳。
// 它们都经 portal 渲染进 document.body —— 一个只是长出卡片的设置页不构成确认，
// 因为发起它的按钮还在视野里，页面也还能滚。

import { useEffect } from "react";

import { h } from "../../core/runtime.js";
import { hintText, modalCard, modalFooter, modalMask, modalTitle } from "../../core/styles.js";

// 渲染进 document.body，免得任何祖先元素把遮罩裁掉或滚走。
// react-dom 不可用时退回原地渲染：对话框仍可用（只是没有浮层定位），而不是抛错。
export const renderModal = (node) => {
  try {
    const dom = require("react-dom");
    if (
      dom &&
      typeof dom.createPortal === "function" &&
      typeof document !== "undefined" &&
      document.body
    ) {
      return dom.createPortal(node, document.body);
    }
  } catch {
    /* no react-dom: render in place */
  }
  return node;
};

export function ModalFrame({
  title,
  hint,
  children,
  footer,
  dismissable,
  onDismiss,
  t,
}) {
  useEffect(() => {
    if (!dismissable) return undefined;
    const onKey = (event) => {
      if (event.key === "Escape") onDismiss();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [dismissable, onDismiss]);
  return renderModal(
    h(
      "div",
      {
        style: modalMask,
        role: "dialog",
        "aria-modal": "true",
        "aria-label": title,
        onMouseDown: dismissable
          ? (event) => {
              if (event.target === event.currentTarget) onDismiss();
            }
          : undefined,
      },
      h(
        "div",
        { style: modalCard },
        h("div", { style: modalTitle }, title),
        hint === ""
          ? null
          : h("p", { style: { ...hintText, margin: "0 0 14px" } }, hint),
        children,
        h("div", { style: modalFooter }, footer),
      ),
    ),
  );
}
