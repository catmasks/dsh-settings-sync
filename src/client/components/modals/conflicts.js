// 冲突处理弹窗：恢复发现本机与仓库都改过的路径时，从这里逐项选边并应用。
//
// 以前这块贴在远端页里，常驻、没有冲突时也讨论"要不要全用仓库"，
// 用户不知道它属于哪次操作。现在它只在真有冲突时由动作自动弹出，
// 外观由 frame.js 统一。
//
// 冲突按每页 CONFLICT_PAGE_SIZE 项展示：全部列出来会撑爆滚动区、翻起来也累，
// 但分页只影响渲染，选择状态按路径存在 choices 里，翻页来回不丢。

import { h } from "../../core/runtime.js";
import { useState } from "../../core/runtime.js";
import { actionRow, buttonBase, conflictDiff, conflictDiffAdded, conflictDiffHunk, conflictDiffLine, conflictDiffMark, conflictDiffRemoved, conflictDiffText, conflictList, conflictPath, conflictRow, hintText, primaryButton } from "../../core/styles.js";
import { ModalFrame } from "./frame.js";

const CONFLICT_PAGE_SIZE = 5;

// 把一条冲突的差异渲染成可以读的一段。
// 操作符本身承担语义（空格=两侧相同、-=本机独有、+=仓库独有），
// 所以符号列用等宽字符固定住，内容区才允许换行。
function conflictDiffNode(detail, t) {
  if (!detail) return null;
  if (detail.oversized) {
    return h("div", { style: conflictDiff }, t("conflictDiffOversized"));
  }
  if (detail.binary) {
    return h("div", { style: conflictDiff }, t("conflictDiffBinary"));
  }
  if (detail.missing === "local") {
    return h("div", { style: conflictDiff }, t("conflictDiffMissingLocal"));
  }
  if (detail.missing === "remote") {
    return h("div", { style: conflictDiff }, t("conflictDiffMissingRemote"));
  }
  if (!Array.isArray(detail.hunks) || detail.hunks.length === 0) return null;
  return h(
    "div",
    { style: conflictDiff },
    h(
      "div",
      { style: { ...hintText, marginBottom: "6px" } },
      t("conflictDiffSummary")
        .replace("{added}", String(detail.added))
        .replace("{removed}", String(detail.removed)),
    ),
    detail.hunks.map((hunk, hunkIndex) =>
      h(
        "div",
        { key: `hunk-${hunkIndex}`, style: conflictDiffHunk },
        hunk.lines.map((line, lineIndex) =>
          h(
            "div",
            { key: `line-${lineIndex}`, style: conflictDiffLine },
            h("span", { style: conflictDiffMark }, line.op),
            h(
              "span",
              {
                style:
                  line.op === "+"
                    ? { ...conflictDiffText, ...conflictDiffAdded }
                    : line.op === "-"
                      ? { ...conflictDiffText, ...conflictDiffRemoved }
                      : conflictDiffText,
              },
              line.text,
            ),
          ),
        ),
      ),
    ),
    detail.truncated
      ? h(
          "div",
          { style: { ...hintText, marginTop: "6px" } },
          t("conflictDiffTruncated"),
        )
      : null,
  );
}

export function ConflictModal({ panel, t, onClose }) {
  const {
    conflicts,
    conflictDetails,
    choices,
    chooseSide,
    fillEveryConflict,
    applyChoices,
    syncing,
  } = panel;

  const [page, setPage] = useState(0);

  const detailByPath = new Map();
  for (const item of conflictDetails || []) detailByPath.set(item.path, item);
  const list = Array.isArray(conflicts) ? conflicts : [];
  const pages = Math.max(1, Math.ceil(list.length / CONFLICT_PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const start = current * CONFLICT_PAGE_SIZE;
  const visible = list.slice(start, start + CONFLICT_PAGE_SIZE);

  return h(ModalFrame, {
    t,
    title: t("conflictTitle"),
    hint: t("conflictHint"),
    // 冲突可以关掉，但关掉即视为放弃这次恢复：走失败流程（记一条恢复失败历史、
    // 面板提示"恢复已取消"）。不允许用户带着一份待决冲突回到设置页却找不到入口。
    dismissable: true,
    onDismiss: onClose,
    children: h(
      "div",
      null,
      h(
        "div",
        { style: { ...actionRow, marginBottom: "12px" } },
        h(
          "button",
          {
            type: "button",
            style: buttonBase,
            disabled: syncing,
            onClick: () => fillEveryConflict("cloud"),
          },
          t("conflictAllCloud"),
        ),
        h(
          "button",
          {
            type: "button",
            style: buttonBase,
            disabled: syncing,
            onClick: () => fillEveryConflict("local"),
          },
          t("conflictAllLocal"),
        ),
      ),
      h(
        "div",
        { style: conflictList },
        visible.map((path) =>
          h(
            "div",
            { key: path, style: conflictRow },
            h("code", { style: conflictPath, title: path }, path),
            conflictDiffNode(detailByPath.get(path), t),
            h(
              "div",
              { style: { ...actionRow, marginTop: "0" } },
              h(
                "button",
                {
                  type: "button",
                  style:
                    choices[path] === "cloud" ? primaryButton : buttonBase,
                  disabled: syncing,
                  onClick: () => chooseSide(path, "cloud"),
                },
                t("conflictUseCloud"),
              ),
              h(
                "button",
                {
                  type: "button",
                  style:
                    choices[path] === "local" ? primaryButton : buttonBase,
                  disabled: syncing,
                  onClick: () => chooseSide(path, "local"),
                },
                t("conflictUseLocal"),
              ),
            ),
          ),
        ),
      ),
      pages > 1
        ? h(
            "div",
            { style: { ...actionRow, marginTop: "12px", justifyContent: "space-between" } },
            h(
              "button",
              {
                type: "button",
                style: buttonBase,
                disabled: syncing || current === 0,
                onClick: () => setPage((p) => Math.max(0, p - 1)),
              },
              t("conflictPrev"),
            ),
            h(
              "span",
              { style: hintText },
              t("conflictPage")
                .replace("{page}", String(current + 1))
                .replace("{pages}", String(pages))
                .replace("{total}", String(list.length)),
            ),
            h(
              "button",
              {
                type: "button",
                style: buttonBase,
                disabled: syncing || current === pages - 1,
                onClick: () => setPage((p) => Math.min(pages - 1, p + 1)),
              },
              t("conflictNext"),
            ),
          )
        : null,
    ),
    footer: h(
      "button",
      {
        type: "button",
        style: primaryButton,
        disabled: syncing,
        onClick: applyChoices,
      },
      syncing ? t("applyingChoices") : t("conflictApply"),
    ),
  });
}
