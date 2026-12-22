// 恢复预览确认：把即将写入 / 安装 / 冲突的文件列给用户，再让他点头。

import { h } from "../../core/runtime.js";
import { badge, buttonBase, conflictList, conflictPath, conflictRow, hintText, primaryButton } from "../../core/styles.js";
import { ModalFrame } from "./frame.js";

export function RestorePreviewModal({ plan, t, syncing, onConfirm, onCancel }) {
  return h(ModalFrame, {
    t,
    title: t("previewTitle"),
    hint: t("previewHint"),
    dismissable: !syncing,
    onDismiss: onCancel,
    children: h(
      "div",
      null,
      plan.writes.length > 0
        ? h(
            "div",
            { style: { marginBottom: "12px" } },
            h(
              "div",
              {
                style: { ...hintText, margin: "0 0 6px", fontWeight: 600 },
              },
              t("previewWrites") +
                t("labelSep") +
                String(plan.writes.length),
            ),
            h(
              "div",
              { style: conflictList },
              plan.writes.map((item) =>
                h(
                  "div",
                  { key: "preview:" + item.path, style: conflictRow },
                  h(
                    "code",
                    { style: conflictPath, title: item.path },
                    item.path,
                  ),
                  item.plugin !== ""
                    ? h("span", { style: badge }, item.plugin)
                    : null,
                ),
              ),
            ),
          )
        : h(
            "p",
            { style: { ...hintText, margin: "0 0 12px" } },
            t("previewNoWrites"),
          ),
      Array.isArray(plan.orphans) && plan.orphans.length > 0
        ? h(
            "div",
            { style: { marginBottom: "12px" } },
            h(
              "div",
              {
                style: { ...hintText, margin: "0 0 6px", fontWeight: 600 },
              },
              t("previewOrphans") +
                t("labelSep") +
                String(plan.orphans.length),
            ),
            h(
              "p",
              { style: { ...hintText, margin: "0 0 6px" } },
              t("previewOrphansHint"),
            ),
            h(
              "div",
              { style: conflictList },
              plan.orphans.map((path) =>
                h(
                  "div",
                  { key: "orphan:" + path, style: conflictRow },
                  h("code", { style: conflictPath, title: path }, path),
                ),
              ),
            ),
          )
        : null,
      plan.installs.length > 0
        ? h(
            "div",
            { style: { marginBottom: "12px" } },
            h(
              "div",
              {
                style: { ...hintText, margin: "0 0 6px", fontWeight: 600 },
              },
              t("previewInstalls"),
            ),
            h(
              "div",
              null,
              plan.installs.map((name) =>
                h(
                  "p",
                  {
                    key: "install:" + name,
                    style: { ...hintText, margin: "0 0 6px" },
                  },
                  name,
                ),
              ),
            ),
          )
        : null,
      plan.connections && plan.connections.count > 0
        ? h(
            "div",
            { style: { marginBottom: "12px" } },
            h(
              "div",
              {
                style: { ...hintText, margin: "0 0 6px", fontWeight: 600 },
              },
              t("previewConnections") +
                t("labelSep") +
                String(plan.connections.count),
            ),
            plan.connections.withheld.length > 0
              ? h(
                  "div",
                  null,
                  h(
                    "p",
                    { style: { ...hintText, margin: "0 0 6px" } },
                    t("previewConnectionsWithheldHint"),
                  ),
                  plan.connections.withheld.map((item) =>
                    h(
                      "p",
                      {
                        key: "withheld:" + item.key,
                        style: { ...hintText, margin: "0 0 6px" },
                      },
                      item.key + t("labelSep") + item.keys.join(", "),
                    ),
                  ),
                )
              : null,
          )
        : null,
      plan.conflicts.length > 0
        ? h(
            "p",
            { style: { ...hintText, margin: "0 0 12px", fontWeight: 600 } },
            t("previewHasConflicts"),
          )
        : null,
    ),
    footer: [
      h(
        "button",
        {
          key: "confirm",
          type: "button",
          style: primaryButton,
          disabled: syncing,
          onClick: onConfirm,
        },
        syncing ? t("syncing") : t("previewConfirm"),
      ),
      h(
        "button",
        {
          key: "cancel",
          type: "button",
          style: buttonBase,
          disabled: syncing,
          onClick: onCancel,
        },
        t("previewCancel"),
      ),
    ],
  });
}
