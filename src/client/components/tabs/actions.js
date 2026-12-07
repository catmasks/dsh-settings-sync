// 底部操作栏：现在只剩「保存草稿」与状态/进度提示。
//
// 可编辑字段都在「设置」页，所以「保存设置」只在设置页常驻；另外两页平时没有任何
// 可改的东西，一个永远灰着的按钮只会让人怀疑自己漏看了什么。唯一的例外是草稿真的
// 脏了：那时用户在别页改过东西，得有个地方把改动落下去，于是保存带着「未保存」徽标回来。
// 备份/恢复已移到「远端」页顶部的标题行（和快照页同一布局），不再出现在这里。

import { h } from "../../core/runtime.js";
import { actionRow, badge, infoBox, noteBox, primaryButton, stickyFooter } from "../../core/styles.js";

export function ActionsBar({ panel }) {
    const { backgroundProgress, dirty, locked, save, saving, statusKind, statusNote, syncing, t, tab } = panel;

  // 只有设置页常驻保存；远端/快照页仅在草稿被别页改脏时才让它回来。
  const showsSave = tab === "settings" || dirty;
  const showsStatus = Boolean(statusNote);
  const showsBackground = !syncing && Boolean(backgroundProgress);
  if (!showsSave && !showsStatus && !showsBackground) return null;

  return h(
    "div",
    { style: stickyFooter },
    showsSave
      ? h(
          "div",
          { style: actionRow },
          h(
            "button",
            {
              type: "button",
              style: primaryButton,
              disabled: locked || !dirty,
              onClick: save,
            },
            saving ? t("saving") : t("save"),
          ),
          dirty ? h("span", { style: badge }, t("dirty")) : null,
        )
      : null,
    showsStatus
      ? h(
          "div",
          { style: noteBox(statusKind === "error"), role: "status" },
          statusNote,
        )
      : null,
    // 面板关闭后 Host 仍在工作。要说明这一点，并复用同一进度行，
    // 而不是在一个活着的恢复之上显示一个空闲面板。
    showsBackground
      ? h(
          "div",
          { style: infoBox, role: "status" },
          t("backgroundRunning") + " " + backgroundProgress,
        )
      : null,
  );
}
