// 「远端」页：远端历史、备份/恢复入口、基线选择与连接状态提示。
//
// 冲突处理、安装/账目报告、恢复后的重载提示、中断恢复的回滚列表，
// 已全部收进模态框（见 components/modals/）：它们跟着**动作**走，而不是
// 常驻在某一页里。同一类信息不再两处出现，用户也不必猜哪张卡片属于刚点的按钮。

import { h } from "../../core/runtime.js";
import { actionRow, box, buttonBase, hintText, infoBox, primaryButton, sectionTitle, snapshotList, snapshotMeta, snapshotRow, snapshotSpacer, snapshotWhen } from "../../core/styles.js";

// 补写成功提示的存活时间。面板每 2.5 秒读一次状态，过了这个窗口它自然不再渲染，
// 不需要任何"关闭"按钮。
const PENDING_FLUSH_TTL_MS = 10 * 60 * 1000;

export function RemoteTab({ panel }) {
  const {
    commits,
    dirty,
    discardPending,
    joinCloud,
    joinLocal,
    locked,
    needsBaseline,
    requestBackup,
    requestCommitRestore,
    requestRestore,
    setInterruptedDismissed,
    syncState,
    syncing,
    t,
  } = panel;
  // 历史来自仓库本身：git 的提交记录，而不是本机的活动表。
  // 这样只要配了仓库地址、能 fetch，就能看到别的机器推上去的版本，以及本机
  // 从未同步过的版本——本机活动表做不到这一点。
  const commitList = commits && Array.isArray(commits.commits) ? commits.commits : null;
  // 连仓库都没配时不要显示一张"没有历史"的空卡片：那会看起来像备份全丢了，
  // 而实际情况是还没告诉插件往哪看。
  const historyVisible = commits !== null && commits.unconfigured !== true;

  return h(
    "div",
    null,
    // 标题行：备份/恢复属于远端这条线，和标题放在一起（与快照页同一布局），
    // 不再挤在底部的通用操作栏里。保存设置已移到设置页，这里不出现。
    h(
      "div",
      { style: box },
      h(
        "div",
        { style: actionRow },
        h("div", { style: sectionTitle }, t("tabRemote")),
        h("span", { style: snapshotSpacer }),
        h(
          "button",
          {
            type: "button",
            style: primaryButton,
            // 没有基线就推送，会在仓库已有内容之上凭空造出 revision 1，
            // 所以首次运行必须走下面的基线区块。syncing 时 Host 一次只跑一个动作。
            disabled: locked || dirty || syncing || needsBaseline,
            title: needsBaseline ? t("joinChoiceHint") : t("syncNowHint"),
            onClick: requestBackup,
          },
          syncing ? t("syncing") : t("syncNow"),
        ),
        h(
          "button",
          {
            type: "button",
            style: buttonBase,
            disabled: locked || dirty || syncing,
            title: needsBaseline ? t("joinCloudHint") : t("restoreNowHint"),
            // 从不直接写入：先要一句确认，确认后才向 Host 要只读计划，
            // 计划本身也要再点头一次才落地。
            onClick: requestRestore,
          },
          syncing ? t("syncing") : t("restoreNow"),
        ),
      ),
      // 一行提示服务两个相反的方向：两个按钮各自带 tooltip，这里只说方向与顺序。
      h(
        "p",
        { style: { ...hintText, margin: "8px 0 0" } },
        t("actionsHint"),
      ),
    ),
    // 远端历史：渲染仓库的 git 提交记录，最新的在前。
    // 这份列表由 Host 从 `git log` 取回并已截断，客户端不做业务判断。
    // 每行末尾的回退按钮只把那一版恢复到本机，不动远端、也不重写任何历史。
    historyVisible
      ? h(
          "div",
          { style: box },
          h("div", { style: sectionTitle }, t("historyTitle")),
          h(
            "p",
            { style: { ...hintText, margin: "0 0 12px" } },
            t("historyHint"),
          ),
          commits.unsupported === true
            ? h(
                "p",
                { style: { ...hintText, margin: "0" } },
                t("historyUnsupported"),
              )
            : commitList === null || commitList.length === 0
              ? h(
                  "p",
                  { style: { ...hintText, margin: "0" } },
                  t("historyEmpty"),
                )
              : h(
                  "div",
                  { style: snapshotList },
                  commitList.map((item) =>
                    h(
                      "div",
                      {
                        key: item.sha,
                        style: snapshotRow,
                        title: item.subject,
                      },
                      h(
                        "span",
                        { style: snapshotWhen },
                        item.at === ""
                          ? item.sha.slice(0, 7)
                          : new Date(item.at).toLocaleString(),
                      ),
                      h(
                        "span",
                        {
                          // marginLeft:auto 把「类型 + 版本 + sha」推到行尾，与时间左右端对齐。
                          style: { ...snapshotMeta, marginLeft: "auto" },
                        },
                        (item.kind === null
                          ? t("historyUnlabeled")
                          : t(
                              item.kind === "backup"
                                ? "historyBackup"
                                : "historyRestore",
                            )) +
                          (item.revision === null
                            ? ""
                            : " · " +
                              t("snapshotRevision") +
                              " " +
                              item.revision) +
                          " · " +
                          item.sha.slice(0, 7),
                      ),
                      h(
                        "button",
                        {
                          type: "button",
                          style: buttonBase,
                          disabled: locked || dirty || syncing,
                          title: t("commitRestoreHint"),
                          onClick: () => requestCommitRestore(item),
                        },
                        t("commitRestore"),
                      ),
                    ),
                  ),
                ),
          commits.error
            ? h(
                "p",
                { style: { ...hintText, margin: "8px 0 0" } },
                t("historyUnreadable"),
              )
            : null,
        )
      : null,
    // 基线的分叉：本机已有一份自动记下的基线，远端却有别的历史。这不是"首次"，
    // 而是一次需要人决定的合并，所以只在远端确实有内容时出现。
    // 远端为空时不再提示——那时推送本机基线就是唯一正确的动作，直接做即可。
    syncState &&
    syncState.hasBaseline === false &&
    !syncState.remoteEmpty
      ? h(
          "div",
          { style: box },
          h("div", { style: sectionTitle }, t("joinTitle")),
          h(
            "p",
            { style: { ...hintText, margin: "0 0 12px" } },
            syncState.remoteEmpty ? t("joinEmptyHint") : t("joinChoiceHint"),
          ),
          h(
            "div",
            { style: actionRow },
            h(
              "button",
              {
                type: "button",
                style: buttonBase,
                disabled: locked || dirty || syncing,
                title: dirty ? t("dirty") : t("joinLocalHint"),
                onClick: joinLocal,
              },
              syncing ? t("syncing") : t("joinLocal"),
            ),
            h(
              "button",
              {
                type: "button",
                style: buttonBase,
                disabled: locked || dirty || syncing,
                title: dirty ? t("dirty") : t("joinCloudHint"),
                onClick: joinCloud,
              },
              syncing ? t("syncing") : t("joinCloud"),
            ),
          ),
        )
      : null,
    // 排队等插件的设置。这是活的连接状态，不是某次恢复的报告：插件装上、
    // 重载一次，宿主那边的队列自己就排空了，这块提示随即消失。
    // 以前这里显示的是一句启动时生成的英文句子，插件装好之后它仍然挂在那里，
    // 只有重启应用才肯消失——用户看到的正是"一直显示这个"。
    syncState &&
    Array.isArray(syncState.pendingSettings) &&
    syncState.pendingSettings.length > 0
      ? h(
          "div",
          { style: infoBox, role: "status" },
          h(
            "div",
            { style: sectionTitle },
            // 数字必须来自队列长度，而不是某个缓存下来的字符串。
            t("pendingQueueTitle").replace(
              "{n}",
              String(syncState.pendingSettings.length),
            ),
          ),
          syncState.pendingSettings.map((item) =>
            h(
              "div",
              {
                key: "pending-settings:" + item.id,
                // 一行一条：左边是说清"等的是谁、为什么"，右边是它自己的出口。
                // 队列原本只能靠"插件装上"排空；用户不打算装那个插件时，
                // 没有这个按钮，提示就永远挂在那里。
                style: {
                  display: "flex",
                  alignItems: "baseline",
                  gap: "8px",
                  margin: "0 0 6px",
                },
              },
              h(
                "p",
                { style: { ...hintText, margin: 0, flex: "1" } },
                // 理由按机器可读的码本地化：队列里的原文是几天前那一代代码写下的
                // 英文，直接贴到中文面板上会变成"已装好却说我未安装"的观感。
                // 码认不出来时才退回原文，空着就只显示 id。
                item.code === "not-installed"
                  ? item.id + t("labelSep") + t("pendingReasonNotInstalled")
                  : item.code === "restart"
                    ? item.id + t("labelSep") + t("pendingReasonRestart")
                    : item.reason === null
                      ? item.id
                      : item.id + t("labelSep") + item.reason,
              ),
              h(
                "button",
                {
                  type: "button",
                  style: buttonBase,
                  disabled: locked || syncing,
                  title: t("pendingDiscardHint"),
                  onClick: () => discardPending(item.id),
                },
                t("pendingDiscard"),
              ),
            ),
          ),
          h("div", { style: { marginTop: "6px" } }, t("pendingQueueHint")),
        )
      : null,
    // 上一次启动的回写补写成功了 N 条。只在真有补写时出现；它是一次性的事实，
    // 与上面那个"还欠着几条"的队列不是同一件事。
    syncState &&
    syncState.pendingFlush !== null &&
    typeof syncState.pendingFlush === "object" &&
    typeof syncState.pendingFlush.at === "number" &&
    Date.now() - syncState.pendingFlush.at < PENDING_FLUSH_TTL_MS
      ? h(
          "div",
          { style: infoBox, role: "status" },
          h("div", { style: sectionTitle }, t("pendingFlushedTitle")),
          h(
            "div",
            null,
            t("pendingFlushedHint").replace(
              "{n}",
              String(syncState.pendingFlush.applied),
            ),
          ),
        )
      : null,
    // 中断的恢复：Host 报告仍标记为 started 的 journal id。
    // 回滚列表与按钮都在 InterruptedRestoreModal 里——那个模态框在没有别的动作时
    // 自动弹出，关掉之后仍可从这里重新打开，所以这条提示只留一个入口。
    syncState && Array.isArray(syncState.pending) && syncState.pending.length > 0
      ? h(
          "div",
          { style: box },
          h("div", { style: sectionTitle }, t("rollbackTitle")),
          h(
            "p",
            { style: { ...hintText, margin: "0 0 12px" } },
            t("rollbackHint"),
          ),
          h(
            "button",
            {
              type: "button",
              style: buttonBase,
              disabled: locked || dirty || syncing,
              title: t("rollbackReopenHint"),
              // 闩锁是按"这一次事件"记的：重新打开只是把闩锁复位，
              // 真正的回滚仍在模态框里逐项确认。
              onClick: () => setInterruptedDismissed(false),
            },
            t("rollbackReopen"),
          ),
        )
      : null,
  );
}
