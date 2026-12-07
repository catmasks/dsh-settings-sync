// 两个最小控件。刻意不依赖 Harness Client 的 UI 包：
// 那类包不对外提供模块，只能自己照着写。

import { h } from "../core/runtime.js";

import { hintText, inputBase, labelText, monoInput, row, toggleRow } from "../core/styles.js";

export function TextField({
  label,
  hint,
  placeholder,
  value,
  mono,
  disabled,
  onChange,
}) {
  return h(
    "div",
    { style: row },
    h("span", { style: labelText }, label),
    h("input", {
      style: mono ? monoInput : inputBase,
      value: value,
      placeholder: placeholder || "",
      disabled: !!disabled,
      spellCheck: false,
      onChange: (e) => onChange(e.target.value),
    }),
    hint ? h("span", { style: hintText }, hint) : null,
  );
}

export function Toggle({ label, checked, disabled, onChange }) {
  return h(
    "label",
    { style: toggleRow },
    h("span", { style: labelText }, label),
    h("input", {
      type: "checkbox",
      checked: !!checked,
      disabled: !!disabled,
      onChange: (e) => onChange(e.target.checked),
    }),
  );
}
