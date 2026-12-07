// 「首页」页：最近活动的时间线。
//
// 它只回答一个问题——「这台机器上一次备份/恢复/生成快照是什么时候，成没成」。
// 数据源就是 Host 已经排好序、按上限截断的 syncState.history，客户端不做业务判断。
// 与「远端」页那张远端历史卡的区别：这里的快照是本地事件，失败也会留下一条记录。

import { h } from "../../core/runtime.js";
import {
  badgeError,
  badgeOk,
  box,
  hintText,
  sectionTitle,
  snapshotList,
  snapshotMeta,
  snapshotRow,
  snapshotWhen,
} from "../../core/styles.js";

// 四类事件的文案键。未知 kind 不猜，直接回落到原始字符串——
// 隐藏一条记录比显示一个奇怪的类型名更糟。
const KIND_KEYS = {
  backup: "activityBackup",
  restore: "activityRestore",
  snapshot: "activitySnapshot",
  rollback: "activityRollback",
};

export function HomeTab({ panel }) {
  const { syncState, t } = panel;
  const history =
    syncState && Array.isArray(syncState.history) ? syncState.history : null;

  return h(
    "div",
    null,
    h(
      "div",
      { style: box },
      h("div", { style: sectionTitle }, t("activityTitle")),
      h(
        "p",
        { style: { ...hintText, margin: "0 0 12px" } },
        t("activityHint"),
      ),
      history === null
        ? null
        : history.length === 0
          ? h(
              "p",
              { style: { ...hintText, margin: "0" } },
              t("activityEmpty"),
            )
          : h(
              "div",
              { style: snapshotList },
              history.map((item) => {
                const ok = item.ok !== false;
                const kindKey = KIND_KEYS[item.kind];
                const kindLabel =
                  typeof kindKey === "string" ? t(kindKey) : String(item.kind);
                // 失败的记录把错误原文放进 title：一行放不下整段 stderr，
                // 但用户把鼠标停上去就能看到完整的失败原因。
                const detail =
                  typeof item.error === "string" && item.error !== ""
                    ? item.error
                    : null;
                return h(
                  "div",
                  {
                    key: item.id,
                    style: snapshotRow,
                    ...(detail === null ? {} : { title: detail }),
                  },
                  h(
                    "span",
                    { style: snapshotWhen },
                    new Date(item.at).toLocaleString(),
                  ),
                  h(
                    "span",
                    { style: snapshotMeta },
                    kindLabel +
                      (item.revision === null
                        ? ""
                        : " · " + t("snapshotRevision") + " " + item.revision),
                  ),
                  h(
                    "span",
                    { style: ok ? badgeOk : badgeError },
                    ok ? t("activityOk") : t("activityFailed"),
                  ),
                );
              }),
            ),
    ),
  );
}
