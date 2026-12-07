// 「改完之后还得重启一次 DSH」——恢复、回滚、以及排队配置落地之后共用的收尾提示。
//
// 这里**没有按钮**，是刻意的。
//
// 这个位置以前放过一个「重新加载插件」按钮，它调用宿主的 HMR 事务重新组装插件条目。
// 问题是 HMR 只换模块、不换进程：已经持有旧代码的插件（注册了服务、开着定时器、
// 缓存了 schema 的那些）在重载之后行为照旧，而面板已经说了"已生效"。用户按下去、
// 看到成功、然后发现插件还是老样子——这比没有按钮更糟，因为信任被消耗掉了。
//
// 真正能解决它的只有重启 DSH 进程。而插件没有那个能力：桌面版主进程持有单实例锁，
// 再 spawn 一个可执行文件只会把焦点交给已有窗口；杀掉宿主子进程也不会被自动重拉，
// 只会落到主进程的致命恢复对话框（详见 README「Why there is no restart button」）。
//
// 所以按钮就是没有。这里只把事实写清楚：哪一步已经做完了，为什么还需要重启。
// 让用户自己去退出重开，比给一个假装有用的按钮诚实。

import { h } from "../../core/runtime.js";
import { hintText, infoBox, sectionTitle } from "../../core/styles.js";

export function RestartHint({ show, hintKey, t }) {
  if (!show) return null;
  return h(
    "div",
    { style: infoBox, role: "status" },
    h("div", { style: sectionTitle }, t("reloadTitle")),
    h(
      "p",
      { style: { ...hintText, margin: "0 0 8px" } },
      t(hintKey === undefined ? "reloadHint" : hintKey),
    ),
  );
}
