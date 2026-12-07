// 正在运行的恢复/回滚。刻意没有取消、也不可关闭：关掉设置页并不会让 Host 停下，
// 一个关闭按钮会暗示用户拥有并不存在的控制权。
// 诚实的 UI 是一个不可关闭、并且直说的模态框，配上它真实的进度。
//
// 计时器不是装饰。一个几十秒不动的进度行看起来和卡死没有区别，而这里恰恰有一段
// 宿主 reload 的静默期，任何阶段文案都可能停在同一行上很久。秒数在动，用户才
// 知道这东西还活着、值得等下去 —— 这也是「全程展示直到结束」的一部分。

import { useEffect, useState } from "react";

import { h } from "../../core/runtime.js";
import { hintText, infoBox } from "../../core/styles.js";
import { ModalFrame } from "./frame.js";

export function RestoreProgressModal({ t, line, rollback }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const startedAt = Date.now();
    setElapsed(0);
    const timer = setInterval(() => {
      setElapsed(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, []);
  // 分钟以上换成「1 分 05 秒」：纯秒数过了一百就没人再读得出量级。
  const stamp =
    elapsed < 60
      ? t("restoreElapsedSeconds").replace("{s}", String(elapsed))
      : t("restoreElapsedMinutes")
          .replace("{m}", String(Math.floor(elapsed / 60)))
          .replace("{s}", String(elapsed % 60));
  return h(ModalFrame, {
    t,
    title: rollback ? t("restoreRollbackTitle") : t("restoreRunningTitle"),
    hint: rollback ? t("restoreRollbackHint") : t("restoreRunningHint"),
    dismissable: false,
    onDismiss: () => {},
    children: h(
      "div",
      { style: infoBox, role: "status", "aria-live": "polite" },
      h(
        "div",
        { style: { ...hintText, margin: 0, fontWeight: 600 } },
        line === "" ? t("syncing") : line,
      ),
      h(
        "div",
        { style: { ...hintText, margin: "6px 0 0" } },
        t("restoreElapsedLabel").replace("{time}", stamp),
      ),
    ),
    footer: [],
  });
}
