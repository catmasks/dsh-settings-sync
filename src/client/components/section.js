// 面板本体：顶部四个标签页（首页 / 远端 / 快照 / 设置），下面是共用的操作栏与模态框。
//
// 四页共用同一份草稿与同一套动作，所以是标签而不是三段折叠面板 ——
// 切页不该丢掉用户刚敲进去的仓库地址。状态与动作全在 usePanel 里，
// 这里只负责排版：谁在哪一页、哪些东西跨页常驻。

import { h } from "../core/runtime.js";
import { hintText, migrationBox, tabBar, tabButton, warnBox } from "../core/styles.js";
import {
  ActionResultModal,
  CommitRestoreModal,
  ConflictModal,
  ConfirmActionModal,
  DivergenceModal,
  InterruptedRestoreModal,
  RestorePreviewModal,
  RestoreProgressModal,
  SnapshotRollbackModal,
} from "./modals/index.js";
import { usePanel } from "../data/use-panel.js";
import { ActionsBar } from "./tabs/actions.js";
import { HomeTab } from "./tabs/home.js";
import { RemoteTab } from "./tabs/remote.js";
import { SettingsTab } from "./tabs/settings.js";
import { SnapshotTab } from "./tabs/snapshot.js";

const TABS = [
  ["home", "tabHome"],
  ["remote", "tabRemote"],
  ["snapshot", "tabSnapshot"],
  ["settings", "tabSettings"],
];

export function SettingsSection(props) {
  const panel = usePanel(props);
  const {
    actionConfirm,
    backgroundProgress,
    cancelActionConfirm,
    cancelDivergence,
    cancelCommitRestore,
    cancelPreview,
    cancelSnapshotRollback,
    closeConflictDialog,
    closeResultDialog,
    commitConfirm,
    confirmAction,
    confirmCommitRestore,
    confirmRestore,
    confirmSnapshotRollback,
    divergence,
    interrupted,
    interruptedDismissed,
    migrating,
    preview,
    progress,
    resolveDivergence,
    resultDialog,
    restoreDialogIsRollback,
    restoreDialogOpen,
    snapshotConfirm,
    conflicts,
    rollbackAll,
    selectTab,
    setInterruptedDismissed,
    snap,
    syncing,
    t,
    tab,
    writable,
  } = panel;

  return h(
    "div",
    null,
    h(
      "div",
      { style: tabBar, role: "tablist" },
      TABS.map(([id, labelKey]) =>
        h(
          "button",
          {
            key: id,
            type: "button",
            role: "tab",
            "aria-selected": tab === id,
            style: tabButton(tab === id),
            onClick: () => selectTab(id),
          },
          t(labelKey),
        ),
      ),
    ),
    // 这些与标签页无关：配置不可写、正在搬家、配置读不出来，
    // 无论用户停在哪一页，面板此刻都不可用或正在变化，必须始终可见。
    !writable ? h("div", { style: warnBox }, t("notWritable")) : null,
    migrating
      ? h("div", { style: migrationBox }, t("migrationInProgress"))
      : null,
    snap.status === "loading"
      ? h("p", { style: hintText }, t("loading"))
      : null,
    snap.status === "unavailable"
      ? h("p", { style: hintText }, t("unavailable"))
      : null,
    tab === "home" ? h(HomeTab, { panel }) : null,
    tab === "remote" ? h(RemoteTab, { panel }) : null,
    tab === "snapshot" ? h(SnapshotTab, { panel }) : null,
    tab === "settings" ? h(SettingsTab, { panel }) : null,
    h(ActionsBar, { panel }),
    // 「立即备份 / 恢复 / 快照」的确认。挡在最前面：它是这三个入口的第一道门，
    // 后面的恢复计划、冲突、进度都只在它点头之后才可能出现。
    // 三个按钮长在标题行上、外观一致，点下去的后果却各不相同且都不可撤销。
    actionConfirm
      ? h(ConfirmActionModal, {
          action: actionConfirm,
          t,
          busy: syncing,
          onConfirm: confirmAction,
          onCancel: cancelActionConfirm,
        })
      : null,
    // 恢复计划，作为真正的模态框。经 portal 渲染进 document.body 而不是内联：
    // 一个只是长出卡片的设置页不构成确认，因为发起它的按钮还在视野里，页面也还在滚。
    // 遮罩固定并覆盖应用，唯一出路是底部的两个按钮。
    // 打开期间面板被锁（见 `locked`）——计划描述的是某一个仓库 revision，不能挺过编辑。
    preview
      ? h(RestorePreviewModal, {
          plan: preview,
          t,
          syncing,
          onConfirm: confirmRestore,
          onCancel: cancelPreview,
        })
      : null,
    // 回滚快照前的确认。与上面的恢复计划同一个理由：快照列表里按钮挨着按钮，
    // 而回滚整份覆盖本机配置、不经过仓库，误点一次没有任何远端副本可以对照。
    // 它和恢复计划互斥——`locked` 让两者不可能同时出现。
    snapshotConfirm
      ? h(SnapshotRollbackModal, {
          snapshot: snapshotConfirm,
          t,
          busy: syncing,
          onConfirm: confirmSnapshotRollback,
          onCancel: cancelSnapshotRollback,
        })
      : null,
    // 回退到某个提交之前的确认。与快照回滚同一个理由：整份覆盖本机、不经过仓库。
    // 它说的是一件快照回滚不会说的事——远端不动，别的机器不受影响。
    commitConfirm
      ? h(CommitRestoreModal, {
          commit: commitConfirm,
          t,
          busy: syncing,
          onConfirm: confirmCommitRestore,
          onCancel: cancelCommitRestore,
        })
      : null,
    // 历史分叉的裁决。备份在写入前停下，什么都没推、什么都没改；
    // 两条路都不可逆（覆盖仓库 / 丢掉本机那份），所以必须由用户点名一边。
    divergence
      ? h(DivergenceModal, {
          divergence,
          t,
          busy: syncing,
          onResolve: resolveDivergence,
          onCancel: cancelDivergence,
        })
      : null,
    // 真正在跑的恢复/回滚。它不可关闭，因为面板关闭时 Host 不会停；
    // 模态框直说这一点，而不是给一个不会起作用的控件。
    restoreDialogOpen
      ? h(RestoreProgressModal, {
          t,
          rollback: restoreDialogIsRollback,
          line:
            progress !== null
              ? progress
              : backgroundProgress !== null
                ? backgroundProgress
                : "",
        })
      : null,
    // 只在没有别的事情时显示：叠在运行中动作上、或压在待决冲突上的模态框
    // 会和那块屏幕抢同一块视线，而冲突是必须先处理的那个。
    !interruptedDismissed &&
      !syncing &&
      !restoreDialogOpen &&
      !(conflicts && conflicts.length > 0) &&
      interrupted !== null
      ? h(InterruptedRestoreModal, {
          ids: interrupted,
          t,
          busy: syncing,
          onRollback: () => {
            // 刻意不先关闭：闩锁由上方的 effect 在队列真正排空后释放，
            // 所以一次失败的回滚会让对话框带着 journal 继续留着，
            // 而不是把唯一解释「还剩什么要撤销」的屏幕藏起来。
            void rollbackAll(interrupted);
          },
          onDismiss: () => setInterruptedDismissed(true),
        })
      : null,
    // 冲突选择：恢复停在半路时自动弹出，选完边之前不可关闭。
    // 它不属于任何标签页——从哪个页发起的恢复，就该在哪里看到待决的决定。
    conflicts && conflicts.length > 0 && !restoreDialogOpen
      ? h(ConflictModal, {
          panel,
          t,
          onClose: closeConflictDialog,
        })
      : null,
    // 动作结果：恢复/回滚/备份真正做完、且确实有账目可看时自动弹出。
    // 同样跨标签页——报告跟着动作走，不跟着用户当时停在哪一页走。
    resultDialog && !conflicts && !restoreDialogOpen
      ? h(ActionResultModal, {
          result: resultDialog,
          panel,
          t,
          onClose: closeResultDialog,
        })
      : null,
  );
}
