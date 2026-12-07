// 「这次回滚到底动了什么」——把账目摆到台面上。
//
// 之前面板只会说「已回滚」，而同一句话既可能代表写了 9 项设置、也可能代表
// 一个字都没写。用户看到的都是成功，机器上的状态却完全不同。这一块把三件事
// 分开说：真正写进去的、本来就和快照一样的、以及没做到的。

import { h } from "../../core/runtime.js";
import { hintText, infoBox, sectionTitle } from "../../core/styles.js";

function count(report) {
  return (
    report.configs +
    report.enabled +
    (report.cleared ?? 0) +
    report.removed.length +
    report.failures.length
  );
}

export function AccountingBox({ report, t }) {
  if (report === null || report === undefined) return null;
  // 四个数全为零说明面板拿到的是一份空账，此时不说话比说错话好。
  if (count(report) === 0 && report.unchanged === 0) return null;
  const lines = [];
  if (report.configs > 0) {
    lines.push(t("accountingConfigs").replace("{n}", String(report.configs)));
  }
  if (report.enabled > 0) {
    lines.push(t("accountingEnabled").replace("{n}", String(report.enabled)));
  }
  if ((report.cleared ?? 0) > 0) {
    lines.push(t("accountingCleared").replace("{n}", String(report.cleared)));
  }
  if (report.unchanged > 0) {
    lines.push(
      t("accountingUnchanged").replace("{n}", String(report.unchanged)),
    );
  }
  if (report.removed.length > 0) {
    lines.push(
      t("accountingRemoved").replace("{n}", String(report.removed.length)),
    );
  }
  return h(
    "div",
    { style: infoBox, role: "status" },
    h("div", { style: sectionTitle }, t("accountingTitle")),
    lines.map((line) =>
      h("p", { key: line, style: { ...hintText, margin: "0 0 6px" } }, line),
    ),
    // 卸掉的包必须点名：它们是快照之后才装上去的，用户得知道少了什么。
    report.removed.length > 0
      ? h(
          "p",
          { style: { ...hintText, margin: "0 0 6px" } },
          report.removed.join(t("labelSep")),
        )
      : null,
    report.failures.length > 0
      ? h(
          "div",
          { style: { marginTop: "6px" } },
          h("div", { style: sectionTitle }, t("accountingFailuresTitle")),
          report.failures.map((item) =>
            h(
              "p",
              { key: "f:" + item, style: { ...hintText, margin: "0 0 6px" } },
              item,
            ),
          ),
        )
      : null,
  );
}
