// 「这次没有全做到的项」——恢复与回滚共用的提示块。
//
// 两种情况内容不同但形状一样：配置因为插件不在本机而没能写进去，或者启用状态
// 因为超时被跳过。都不是失败（其余部分已经完成），但都必须可见——沉默会被读成
// 「全部都应用了」，而这正是用户抱怨的那件事。

import { h } from "../../core/runtime.js";
import { hintText, infoBox, sectionTitle } from "../../core/styles.js";

export function SkippedBox({ title, items, hint, t }) {
  if (!Array.isArray(items) || items.length === 0) return null;
  return h(
    "div",
    { style: infoBox, role: "status" },
    h("div", { style: sectionTitle }, title),
    items.map((item) =>
      h(
        "p",
        {
          key: title + ":" + item.name,
          style: { ...hintText, margin: "0 0 6px" },
        },
        item.name + t("labelSep") + item.reason,
      ),
    ),
    hint ? h("div", { style: { marginTop: "6px" } }, hint) : null,
  );
}
