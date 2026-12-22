// 「设置」页：工作目录、远端连接（仓库/分支/定时/保留上限）、冲突策略、功能开关与 git 环境。

import { h } from "../../core/runtime.js";
import { actionRow, badgeOk, box, buttonBase, divider, envKey, envRow, envValue, hintText, infoBox, inlineRow, inputBase, labelText, monoInput, monoInputFlex, row, sectionTitle, warnBox } from "../../core/styles.js";
import { AUTO_BACKUP_OPTIONS, FEATURE_LIST } from "../../core/constants.js";
import { asInterval } from "../../data/format.js";
import { TextField, Toggle } from "../controls.js";

export function SettingsTab({ panel }) {
    const { credential, defaultPath, drafts, gitEnv, locked, neverSynced, openLogs, pick, recheckEnvironment, setDraft, setFeature, syncing, t } = panel;

  return h(
    "div",
    null,
    // 工作目录是唯一「改了就搬家」的字段，所以它单独成卡放在设置页，
    // 而不是和仓库地址挤在一起——那会让人以为改它只是改个路径字符串。
    h(
      "div",
      { style: box },
      h(
        "div",
        { style: row },
        h("span", { style: labelText }, t("workspacePath")),
        h(
          "div",
          { style: inlineRow },
          h("input", {
            style: monoInputFlex,
            value: drafts.workspacePath,
            placeholder: defaultPath,
            disabled: locked,
            spellCheck: false,
            onChange: (e) =>
              setDraft("workspacePath", e.target.value),
          }),
          h(
            "button",
            {
              type: "button",
              style: buttonBase,
              disabled: locked,
              onClick: pick,
            },
            t("chooseDirectory"),
          ),
        ),
        h("span", { style: hintText }, t("workspacePathHint")),
        h(
          "span",
          { style: hintText },
          t("defaultLocation") +
            "：" +
            (defaultPath || t("defaultLocationFallback")) +
            "。" +
            t("defaultLocationHint"),
        ),
      ),
    ),
    // 远端连接：从「远端」页搬过来的四个字段，外加两个保留上限。
    // 这些字段决定本机与远端如何同步、保留多少历史，因此归到「设置」页。
    h(
      "div",
      { style: box },
      h("div", { style: sectionTitle }, t("remoteConnection")),
      h(
        "p",
        { style: { ...hintText, margin: "0 0 12px" } },
        t("remoteConnectionHint"),
      ),
      TextField({
        label: t("repository"),
        hint: t("repositoryHint"),
        value: drafts.repo,
        mono: true,
        disabled: locked,
        onChange: (v) => setDraft("repo", v),
      }),
      TextField({
        label: t("branch"),
        hint: t("branchHint"),
        value: drafts.branch,
        mono: true,
        disabled: locked,
        onChange: (v) => setDraft("branch", v),
      }),
      h(
        "div",
        { style: row },
        h("span", { style: labelText }, t("autoBackup")),
        h(
          "select",
          {
            style: inputBase,
            value: drafts.autoBackupInterval,
            disabled: locked,
            onChange: (e) =>
              setDraft(
                "autoBackupInterval",
                asInterval(Number(e.target.value)),
              ),
          },
          AUTO_BACKUP_OPTIONS.map(([value, labelKey]) =>
            h(
              "option",
              { key: String(value), value: value },
              t(labelKey),
            ),
          ),
        ),
        h("span", { style: hintText }, t("autoBackupHint")),
        // 本机还没和仓库同步过任何一次时，定时备份不会运行（首次同步的方向必须
        // 由人拍板一次）。这个状态不提示的话，用户看到的就是"定时备份开着却一直
        // 没跑"，而错误日志里只有一轮接一轮的静默跳过。
        neverSynced && drafts.autoBackupInterval !== 0
          ? h(
              "span",
              { style: { ...hintText, color: "var(--warning, #b8860b)" }, role: "status" },
              t("autoBackupBlockedHint"),
            )
          : null,
      ),
      h(
        "div",
        { style: row },
        h("span", { style: labelText }, t("autoRestore")),
        h(
          "select",
          {
            style: inputBase,
            value: drafts.autoRestoreInterval,
            disabled: locked,
            onChange: (e) =>
              setDraft(
                "autoRestoreInterval",
                asInterval(Number(e.target.value)),
              ),
          },
          AUTO_BACKUP_OPTIONS.map(([value, labelKey]) =>
            h(
              "option",
              { key: String(value), value: value },
              t(labelKey),
            ),
          ),
        ),
        h("span", { style: hintText }, t("autoRestoreHint")),
      ),
      h(
        "div",
        { style: row },
        h("span", { style: labelText }, t("maxSnapshots")),
        h("input", {
          type: "number",
          min: 5,
          max: 100,
          step: 1,
          style: inputBase,
          value: drafts.maxSnapshots,
          disabled: locked,
          onChange: (e) => setDraft("maxSnapshots", e.target.value),
        }),
        h("span", { style: hintText }, t("maxSnapshotsHint")),
      ),
      h(
        "div",
        { style: row },
        h("span", { style: labelText }, t("activityLimit")),
        h("input", {
          type: "number",
          min: 5,
          max: 100,
          step: 1,
          style: inputBase,
          value: drafts.activityLimit,
          disabled: locked,
          onChange: (e) => setDraft("activityLimit", e.target.value),
        }),
        h("span", { style: hintText }, t("activityLimitHint")),
      ),
      h(
        "div",
        { style: row },
        h("span", { style: labelText }, t("maxTotalMegabytes")),
        h("input", {
          type: "number",
          min: 1,
          max: 32,
          step: 1,
          style: inputBase,
          value: drafts.maxTotalMegabytes,
          disabled: locked,
          onChange: (e) => setDraft("maxTotalMegabytes", e.target.value),
        }),
        h("span", { style: hintText }, t("maxTotalMegabytesHint")),
      ),
    ),
    h(
      "div",
      { style: box },
      h(
        "div",
        { style: Object.assign({}, row, { marginBottom: "10px" }) },
        h("span", { style: labelText }, t("policy")),
        h(
          "select",
          {
            style: inputBase,
            value: drafts.enabledStateConflictPolicy,
            disabled: locked,
            onChange: (e) =>
              setDraft("enabledStateConflictPolicy", e.target.value),
          },
          h("option", { value: "local" }, t("policyLocal")),
          h("option", { value: "prompt" }, t("policyUser")),
        ),
        h("span", { style: hintText }, t("policyHint")),
      ),
      // 策略只在定时恢复真正跑起来时才有机会生效：间隔为 0 时明确说出来，
      // 否则用户会以为"本机优先"已经生效，而实际上整条定时线都没启动。
      drafts.autoRestoreInterval === 0
        ? h(
            "p",
            { style: { ...hintText, margin: "0 0 10px", color: "var(--warning, #b8860b)" } },
            t("policyInactiveHint"),
          )
        : null,
      h(
        "div",
        { style: { ...labelText, marginBottom: "4px" } },
        t("features"),
      ),
      h(
        "p",
        { style: { ...hintText, margin: "0 0 8px" } },
        t("featuresHint"),
      ),
      FEATURE_LIST.map(([key, labelKey, hintKey]) =>
        h(
          "div",
          { key, style: { marginBottom: "2px" } },
          h(Toggle, {
            key,
            label: t(labelKey),
            checked: drafts.features[key] !== false,
            disabled: locked,
            onChange: (checked) => setFeature(key, checked),
          }),
          h("span", { style: { ...hintText, marginLeft: "26px" } }, t(hintKey)),
        ),
      ),
    ),
    // 插件私有配置白名单：一行一条相对 DSH_HOME 的路径，只有列出的文件会被同步。
    h(
      "div",
      { style: box },
      h("div", { style: sectionTitle }, t("pluginDataPaths")),
      h("p", { style: { ...hintText, margin: "0 0 12px" } }, t("pluginDataPathsHint")),
      h("textarea", {
        style: { ...monoInput, width: "100%", minHeight: "72px", resize: "vertical" },
        value: drafts.pluginDataPaths,
        placeholder: "dsh-pet/main-config.jsonc",
        disabled: locked,
        spellCheck: false,
        onChange: (e) => setDraft("pluginDataPaths", e.target.value),
      }),
    ),
    // 错误日志：面板只记得"最近一次"失败，关掉 DSH 就没了；无人值守的定时失败
    // 更是连看的机会都没有。开关默认开，按钮把日志目录交给系统文件管理器打开。
    h(
      "div",
      { style: box },
      h("div", { style: sectionTitle }, t("errorLog")),
      h(
        "div",
        { style: inlineRow },
        Toggle({
          label: t("errorLogEnabled"),
          checked: drafts.errorLogEnabled !== false,
          disabled: locked,
          onChange: (checked) => setDraft("errorLogEnabled", checked),
        }),
        h(
          "button",
          {
            type: "button",
            style: buttonBase,
            // 打开日志不经过动作通道，所以它既不锁面板也不该被"正在同步"挡住：
            // 用户正盯着一条失败记录，此时最需要的恰恰是把日志打开。
            disabled: locked,
            onClick: () => openLogs(),
          },
          t("openLogs"),
        ),
      ),
      h("p", { style: { ...hintText, margin: "8px 0 0" } }, t("errorLogHint")),
    ),
    // 环境：真正跑的是哪个 git，以及那个 git 有没有凭据助手。两者都是 Host 发布的只读探测。
    h(
      "div",
      { style: box },
      h("div", { style: sectionTitle }, t("environment")),
      h(
        "p",
        { style: { ...hintText, margin: "0 0 12px" } },
        t("environmentIntro"),
      ),
      TextField({
        label: t("gitExecutable"),
        hint: t("gitExecutableHint"),
        placeholder: t("gitDetected"),
        value: drafts.gitExecutable,
        mono: true,
        disabled: locked,
        onChange: (v) => setDraft("gitExecutable", v),
      }),
      h(
        "div",
        { style: envRow },
        h("span", { style: envKey }, t("gitResolved")),
        h(
          "span",
          { style: envValue },
          gitEnv && gitEnv.resolvedExecutable
            ? gitEnv.resolvedExecutable
            : t("gitUnknown"),
        ),
      ),
      h(
        "div",
        { style: envRow },
        h("span", { style: envKey }, t("gitVersion")),
        h(
          "span",
          { style: envValue },
          gitEnv && gitEnv.version ? gitEnv.version : t("gitUnknown"),
        ),
      ),
      gitEnv && gitEnv.error
        ? h("div", { style: warnBox, role: "status" }, gitEnv.error)
        : null,
      h("div", { style: divider }),
      h(
        "div",
        { style: { ...inlineRow, marginBottom: "6px" } },
        h("span", { style: labelText }, t("credential")),
        credential && credential.ready === true
          ? h("span", { style: badgeOk }, t("credentialOk"))
          : null,
      ),
      credential && credential.ready === true
        ? h(
            "div",
            { style: infoBox, role: "status" },
            t("credentialDetected") +
              (credential.helpers.length > 0
                ? " " + credential.helpers.join(", ")
                : ""),
          )
        : null,
      credential && credential.ready === false
        ? h(
            "div",
            { style: warnBox, role: "status" },
            t("credentialMissing") + " " + t("credentialHint"),
          )
        : null,
      credential && credential.ready === null
        ? h(
            "div",
            { style: infoBox, role: "status" },
            t("credentialUnknown"),
          )
        : null,
      !credential
        ? h(
            "div",
            { style: infoBox, role: "status" },
            t("credentialUnknown"),
          )
        : null,
      h(
        "div",
        { style: { ...actionRow, marginTop: "14px" } },
        h(
          "button",
          {
            type: "button",
            style: buttonBase,
            disabled: syncing,
            onClick: recheckEnvironment,
          },
          t("envCheck"),
        ),
      ),
    ),
  );
}
