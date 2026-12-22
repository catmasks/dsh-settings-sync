window.__ModuleLoader__.load({
  id: "dsh-settings-sync",
  factory(require) {
    var module = { exports: {} };
    var exports = module.exports;
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/client/index.js
var index_exports = {};
__export(index_exports, {
  apply: () => apply,
  inject: () => inject
});
module.exports = __toCommonJS(index_exports);

// src/client/core/runtime.js
var import_react = __toESM(require("react"), 1);
var h = import_react.default.createElement;
var { useState, useEffect, useCallback, useRef } = import_react.default;

// src/client/core/constants.js
var NS = "settings.settingsSync";
var MIGRATION_TIMEOUT_MS = 3e4;
var MIGRATION_SETTLE_MS = 1200;
var STALL_AFTER_MS = 45e3;
var FIELD_KEYS = [
  "workspacePath",
  "repo",
  "branch",
  "enabledStateConflictPolicy",
  "autoBackupInterval",
  "autoRestoreInterval",
  "gitExecutable",
  "maxSnapshots",
  "activityLimit",
  "maxTotalMegabytes",
  "pluginDataPaths",
  "errorLogEnabled"
];
var AUTO_BACKUP_OPTIONS = [
  [0, "autoBackupOff"],
  [2, "autoBackup2m"],
  [60, "autoBackup1h"],
  [180, "autoBackup3h"],
  [360, "autoBackup6h"],
  [720, "autoBackup12h"],
  [1440, "autoBackup24h"]
];
var AUTO_BACKUP_VALUES = AUTO_BACKUP_OPTIONS.map(([value]) => value);
var DEFAULT_FEATURES = {
  settings: true,
  plugins: true,
  mcp: true,
  prompts: true,
  skills: true,
  agentPresets: true,
  agentInstructions: true,
  ui: true,
  pluginData: true
};
var FEATURE_LIST = [
  ["settings", "featureSettings", "featureSettingsHint"],
  ["plugins", "featurePlugins", "featurePluginsHint"],
  ["mcp", "featureMcp", "featureMcpHint"],
  ["prompts", "featurePrompts", "featurePromptsHint"],
  ["skills", "featureSkills", "featureSkillsHint"],
  ["agentPresets", "featureAgentPresets", "featureAgentPresetsHint"],
  ["agentInstructions", "featureAgentInstructions", "featureAgentInstructionsHint"],
  ["ui", "featureUi", "featureUiHint"],
  ["pluginData", "featurePluginData", "featurePluginDataHint"]
];

// src/client/core/locale.js
var messages = {
  zh: {
    nav: "\u8BBE\u7F6E\u540C\u6B65",
    intro: "\u901A\u8FC7 git \u4ED3\u5E93\u5907\u4EFD\u4E0E\u6062\u590D\u63D2\u4EF6\u8BBE\u7F6E\u53CA\u542F\u7528\u72B6\u6001\u3002\u4FEE\u6539\u540E\u9700\u4FDD\u5B58\u751F\u6548\u3002",
    remoteConnection: "\u8FDC\u7AEF\u8FDE\u63A5",
    remoteConnectionHint: "\u4ED3\u5E93\u5730\u5740\u3001\u5206\u652F\u4E0E\u4E24\u9879\u5B9A\u65F6\u4EFB\u52A1\u51B3\u5B9A\u540C\u6B65\u65B9\u5F0F\uFF0C\u5747\u5728\u672C\u9875\u7EF4\u62A4\u3002",
    repository: "\u540C\u6B65\u4ED3\u5E93",
    repositoryHint: "\u5B8C\u6574\u7684 git URL\uFF0C\u4F8B\u5982 https://github.com/owner/repo.git \u6216 git@host:owner/repo.git",
    workspacePath: "\u672C\u5730\u5DE5\u4F5C\u76EE\u5F55",
    workspacePathHint: "\u5B58\u653E\u540C\u6B65\u6570\u636E\u7684\u5DE5\u4F5C\u76EE\u5F55\u3002\u5207\u6362\u540E\u539F\u76EE\u5F55\u5185\u5BB9\u81EA\u52A8\u8FC1\u79FB\u3002",
    chooseDirectory: "\u9009\u62E9\u76EE\u5F55",
    defaultLocation: "\u9ED8\u8BA4\u4F4D\u7F6E",
    defaultLocationHint: "\u7559\u7A7A\u5219\u4F7F\u7528\u6B64\u4F4D\u7F6E\uFF0C\u4E5F\u53EF\u901A\u8FC7\u300C\u9009\u62E9\u76EE\u5F55\u300D\u53E6\u9009\u3002",
    defaultLocationFallback: "\u4F60\u7684\u7528\u6237\u76EE\u5F55\u4E0B\u7684 .dsh-settings-sync",
    branch: "\u5206\u652F",
    branchHint: "\u540C\u6B65\u4F7F\u7528\u7684\u5206\u652F\uFF0C\u9ED8\u8BA4 main\u3002",
    autoBackup: "\u5B9A\u65F6\u5907\u4EFD",
    autoBackupHint: "\u6309\u6240\u9009\u95F4\u9694\u81EA\u52A8\u5907\u4EFD\u672C\u673A\u6539\u52A8\uFF0C\u8BA1\u65F6\u81EA\u4FDD\u5B58\u6210\u529F\u540E\u5F00\u59CB\u3002",
    autoRestore: "\u5B9A\u65F6\u6062\u590D",
    autoRestoreHint: "\u6309\u6240\u9009\u95F4\u9694\u7528\u4ED3\u5E93\u5907\u4EFD\u66F4\u65B0\u672C\u673A\uFF0C\u4E24\u9879\u5B9A\u65F6\u4EFB\u52A1\u53EF\u540C\u65F6\u5173\u95ED\u3002",
    autoBackupOff: "\u5173\u95ED",
    autoBackupBlockedHint: "\u672C\u673A\u5C1A\u672A\u4E0E\u4ED3\u5E93\u540C\u6B65\u8FC7\uFF1A\u5B9A\u65F6\u5907\u4EFD\u6682\u4E0D\u751F\u6548\uFF0C\u8BF7\u5148\u624B\u52A8\u300C\u7ACB\u5373\u5907\u4EFD\u300D\u6216\u300C\u6062\u590D\u300D\u4E00\u6B21\uFF08\u9996\u6B21\u9700\u9009\u62E9\u672C\u673A\u8986\u76D6\u6216\u4ED3\u5E93\u8986\u76D6\uFF09\uFF0C\u4E4B\u540E\u81EA\u52A8\u542F\u7528\u3002",
    autoBackup2m: "\u6BCF 2 \u5206\u949F\uFF08\u8C03\u8BD5\uFF09",
    autoBackup1h: "\u6BCF 1 \u5C0F\u65F6",
    autoBackup3h: "\u6BCF 3 \u5C0F\u65F6",
    autoBackup6h: "\u6BCF 6 \u5C0F\u65F6",
    autoBackup12h: "\u6BCF 12 \u5C0F\u65F6",
    autoBackup24h: "\u6BCF 24 \u5C0F\u65F6",
    maxSnapshots: "\u672C\u5730\u5FEB\u7167\u6700\u591A\u4FDD\u7559",
    maxSnapshotsHint: "\u672C\u5730\u5FEB\u7167\u6700\u591A\u4FDD\u7559\u51E0\u4EFD\uFF0C\u8D85\u51FA\u540E\u6700\u65E7\u7684\u4F1A\u88AB\u81EA\u52A8\u5220\u9664\u3002\u8303\u56F4 5\u2013100\uFF0C\u9ED8\u8BA4 10\u3002",
    activityLimit: "\u9996\u9875\u6D3B\u52A8\u6700\u591A\u5C55\u793A",
    activityLimitHint: "\u9996\u9875\u300C\u6700\u8FD1\u6D3B\u52A8\u300D\u6700\u591A\u5C55\u793A\u51E0\u6761\u5907\u4EFD\u3001\u6062\u590D\u3001\u56DE\u6EDA\u4E0E\u5FEB\u7167\u8BB0\u5F55\u3002\u8303\u56F4 5\u2013100\uFF0C\u9ED8\u8BA4 50\u3002",
    maxTotalMegabytes: "\u540C\u6B65\u6570\u636E\u603B\u91CF\u4E0A\u9650\uFF08MB\uFF09",
    maxTotalMegabytesHint: "\u5355\u6B21\u5907\u4EFD\u7684\u6570\u636E\u4E0A\u9650\uFF0C\u8D85\u51FA\u65F6\u672C\u6B21\u5907\u4EFD\u5931\u8D25\u3002\u8303\u56F4 1\u201332\uFF0C\u9ED8\u8BA4 4\u3002",
    snapshotRevision: "\u7248\u672C",
    historyTitle: "\u4ED3\u5E93\u5386\u53F2",
    historyEmpty: "\u8BE5\u4ED3\u5E93\u6682\u65E0\u63D0\u4EA4\u8BB0\u5F55\uFF0C\u9996\u6B21\u5907\u4EFD\u540E\u663E\u793A\u4E8E\u6B64\u3002",
    historyBackup: "\u5907\u4EFD",
    historyRestore: "\u6062\u590D",
    historyHint: "\u4ED3\u5E93\u7684\u63D0\u4EA4\u8BB0\u5F55\uFF0C\u6700\u65B0\u5728\u524D\uFF0C\u542B\u5176\u4ED6\u673A\u5668\u63A8\u9001\u7684\u7248\u672C\u3002",
    historyUnlabeled: "\u672A\u6807\u6CE8\u7248\u672C",
    historyUnsupported: "\u5F53\u524D git \u7248\u672C\u4E0D\u652F\u6301\u8BFB\u53D6\u63D0\u4EA4\u8BB0\u5F55\uFF0C\u8BF7\u5347\u7EA7 git \u540E\u91CD\u8BD5\u3002",
    historyUnreadable: "\u63D0\u4EA4\u8BB0\u5F55\u65E0\u6CD5\u8BFB\u53D6\uFF0C\u8BF7\u68C0\u67E5\u4ED3\u5E93\u5730\u5740\u4E0E\u51ED\u636E\u3002",
    commitRestore: "\u56DE\u9000\u5230\u6B64\u7248\u672C",
    commitRestoreHint: "\u5C06\u6B64\u7248\u672C\u6062\u590D\u81F3\u672C\u673A\uFF0C\u4ED3\u5E93\u4E0D\u53D7\u5F71\u54CD\u3002",
    commitRestoreTitle: "\u56DE\u9000\u5230\u8FD9\u4E2A\u7248\u672C\uFF1F",
    commitRestoreBody: "\u5C06\u6062\u590D\u7684\u7248\u672C",
    commitRestoreScope: "\u4EC5\u4F5C\u7528\u4E8E\u672C\u673A\uFF0C\u4ED3\u5E93\u7684\u63D0\u4EA4\u4E0D\u4F1A\u88AB\u6539\u5199\u6216\u5220\u9664\u3002\u56DE\u9000\u540E\u53EF\u53E6\u9009\u8F83\u65B0\u7248\u672C\u6062\u590D\u3002",
    commitRestoreOk: "\u56DE\u9000",
    commitRestoreCancel: "\u53D6\u6D88",
    commitRestoreStarted: "\u6B63\u5728\u56DE\u9000\u5230\u8FD9\u4E2A\u7248\u672C\u2026",
    commitRestoreCancelled: "\u5DF2\u53D6\u6D88\u56DE\u9000\u3002",
    activityTitle: "\u6700\u8FD1\u6D3B\u52A8",
    activityEmpty: "\u6682\u65E0\u8BB0\u5F55\u3002\u5907\u4EFD\u3001\u6062\u590D\u3001\u56DE\u6EDA\u6216\u751F\u6210\u5FEB\u7167\u540E\u663E\u793A\u4E8E\u6B64\u3002",
    activityHint: "\u5907\u4EFD\u3001\u6062\u590D\u3001\u56DE\u6EDA\u4E0E\u5FEB\u7167\u8BB0\u5F55\uFF0C\u6309\u65F6\u95F4\u5012\u5E8F\uFF0C\u65F6\u95F4\u6309\u672C\u673A\u65F6\u533A\u663E\u793A\u3002",
    activityBackup: "\u5907\u4EFD",
    activityRestore: "\u6062\u590D",
    activitySnapshot: "\u5FEB\u7167",
    activityRollback: "\u56DE\u6EDA",
    activityOk: "\u6210\u529F",
    activityFailed: "\u5931\u8D25",
    policy: "\u81EA\u52A8\u6062\u590D\u51B2\u7A81\u7B56\u7565",
    policyLocal: "\u672C\u673A\u4F18\u5148\uFF08\u9ED8\u8BA4\uFF09",
    policyUser: "\u5F39\u7A97\u88C1\u51B3",
    policyHint: "\u4EC5\u4F5C\u7528\u4E8E\u5B9A\u65F6\u6062\u590D\uFF0C\u624B\u52A8\u6062\u590D\u59CB\u7EC8\u9010\u9879\u786E\u8BA4\u3002",
    policyInactiveHint: "\u5F53\u524D\u300C\u5B9A\u65F6\u6062\u590D\u300D\u4E3A\u5173\u95ED\uFF0C\u6B64\u7B56\u7565\u4E0D\u4F1A\u751F\u6548\uFF1A\u8BF7\u5728\u4E0A\u65B9\u9009\u62E9\u6062\u590D\u95F4\u9694\u3002",
    features: "\u5907\u4EFD\u7684\u6570\u636E\u7C7B\u522B",
    featuresHint: "\u52FE\u9009\u7684\u7C7B\u522B\u5199\u5165\u4ED3\u5E93\u5E76\u5728\u6062\u590D\u65F6\u5E94\u7528\uFF1B\u53D6\u6D88\u52FE\u9009\u540E\uFF0C\u4E0B\u6B21\u5907\u4EFD\u5C06\u79FB\u9664\u5BF9\u5E94\u5185\u5BB9\u3002\u51ED\u636E\u4E0D\u4F1A\u4E0A\u4F20\u3002",
    featureSettings: "\u8BBE\u7F6E",
    featureSettingsHint: "DSH \u5168\u91CF\u8BBE\u7F6E\uFF08namespace \u5206\u533A\uFF09",
    featurePlugins: "\u63D2\u4EF6\u6E05\u5355",
    featurePluginsHint: "\u5DF2\u5B89\u88C5\u63D2\u4EF6\u6E05\u5355\u4E0E\u542F\u7528\u72B6\u6001",
    featureMcp: "MCP \u670D\u52A1\u5668",
    featureMcpHint: "MCP \u670D\u52A1\u5668\u5730\u5740\u4E0E\u53C2\u6570",
    featurePrompts: "\u63D0\u793A\u8BCD",
    featurePromptsHint: "System Prompt / Plan Mode \u63D0\u793A\u8BCD",
    featureSkills: "\u6280\u80FD",
    featureSkillsHint: "~/.dsh/skills \u4E0B\u7684\u6280\u80FD\u6587\u4EF6",
    featureAgentPresets: "Agent \u9884\u8BBE",
    featureAgentPresetsHint: "~/.dsh/.agent-presets \u4E0B\u7684\u9884\u8BBE",
    featureAgentInstructions: "\u5168\u5C40\u6307\u4EE4",
    featureAgentInstructionsHint: "~/.dsh/AGENTS.md",
    featureUi: "UI \u504F\u597D",
    featureUiHint: "UI \u7C7B settings namespace",
    featurePluginData: "\u63D2\u4EF6\u79C1\u6709\u914D\u7F6E",
    featurePluginDataHint: "\u767D\u540D\u5355\u91CC\u63D2\u4EF6\u81EA\u5DF1\u7684\u914D\u7F6E\u6587\u4EF6",
    pluginDataPaths: "\u63D2\u4EF6\u79C1\u6709\u914D\u7F6E\u767D\u540D\u5355",
    pluginDataPathsHint: "\u4E00\u884C\u4E00\u6761\u76F8\u5BF9 DSH_HOME \u7684\u8DEF\u5F84\uFF0C\u53EA\u6709\u5217\u51FA\u7684\u6587\u4EF6\u4F1A\u88AB\u540C\u6B65",
    errorLog: "\u9519\u8BEF\u65E5\u5FD7",
    errorLogEnabled: "\u8BB0\u5F55\u9519\u8BEF\u65E5\u5FD7",
    errorLogHint: "\u5C06\u540C\u6B65\u5931\u8D25\u4FE1\u606F\u8BB0\u5F55\u5230\u5DE5\u4F5C\u76EE\u5F55\u7684 logs/settings-sync.log\uFF0C\u9ED8\u8BA4\u5F00\u542F\u3002",
    openLogs: "\u6253\u5F00\u65E5\u5FD7",
    openingLogs: "\u6B63\u5728\u6253\u5F00\u65E5\u5FD7\u2026",
    logsOpened: "\u5DF2\u6253\u5F00\u65E5\u5FD7\u76EE\u5F55",
    logsOpenFailed: "\u6253\u4E0D\u5F00\u65E5\u5FD7\u76EE\u5F55",
    credential: "\u51ED\u636E\u72B6\u6001",
    credentialOk: "\u72B6\u6001\u6B63\u5E38",
    credentialDetected: "\u5DF2\u68C0\u6D4B\u5230 Git \u51ED\u636E\u52A9\u624B\uFF1A",
    credentialMissing: "\u672A\u68C0\u6D4B\u5230 Git \u51ED\u636E\u52A9\u624B\uFF08credential.helper\uFF09\uFF0C\u65E0\u6CD5\u8BBF\u95EE\u79C1\u6709\u4ED3\u5E93\u3002",
    credentialUnknown: "\u51ED\u636E\u72B6\u6001\u6682\u65F6\u4E0D\u53EF\u8BFB\u53D6\u3002",
    credentialHint: "\u4EC5\u68C0\u6D4B\u662F\u5426\u5DF2\u914D\u7F6E\uFF0C\u4E0D\u8BFB\u53D6\u4E5F\u4E0D\u4FDD\u5B58\u51ED\u636E\u3002",
    environment: "\u73AF\u5883\u68C0\u6D4B",
    environmentIntro: "\u6307\u5B9A\u540C\u6B65\u4F7F\u7528\u7684 git\u3002\u7559\u7A7A\u5219\u4ECE PATH \u81EA\u52A8\u68C0\u6D4B\u3002",
    gitExecutable: "git \u53EF\u6267\u884C\u6587\u4EF6",
    gitExecutableHint: "\u7559\u7A7A\u8868\u793A\u81EA\u52A8\u68C0\u6D4B\u3002\u4EC5\u5728\u68C0\u6D4B\u7ED3\u679C\u6709\u8BEF\u65F6\u586B\u5199\u7EDD\u5BF9\u8DEF\u5F84\uFF0C\u4F8B\u5982 D:\\DevTools\\Git\\cmd\\git.exe\u3002",
    gitDetected: "\u81EA\u52A8\u68C0\u6D4B",
    gitResolved: "\u5B9E\u9645\u8FD0\u884C",
    gitVersion: "\u7248\u672C",
    gitUnknown: "\u672A\u77E5",
    envCheck: "\u91CD\u65B0\u68C0\u6D4B",
    envChecking: "\u6B63\u5728\u68C0\u6D4B\u73AF\u5883\u2026",
    notWritable: "\u5F53\u524D\u914D\u7F6E\u4E0D\u53EF\u5199\uFF08\u53D7 profile \u7B56\u7565\u9650\u5236\uFF09\u3002",
    loading: "\u6B63\u5728\u8BFB\u53D6\u914D\u7F6E\u2026",
    unavailable: "\u6B64\u63D2\u4EF6\u7684\u914D\u7F6E\u6682\u4E0D\u53EF\u7528\u3002",
    tabHome: "\u9996\u9875",
    tabRemote: "\u8FDC\u7AEF",
    tabSnapshot: "\u5FEB\u7167",
    tabSettings: "\u8BBE\u7F6E",
    dirty: "\u6709\u672A\u4FDD\u5B58\u7684\u4FEE\u6539",
    saved: "\u5DF2\u4FDD\u5B58",
    saveFailed: "\u4FDD\u5B58\u5931\u8D25\uFF0C\u8BF7\u91CD\u8BD5\u3002",
    save: "\u4FDD\u5B58\u8BBE\u7F6E",
    saving: "\u6B63\u5728\u4FDD\u5B58\u2026",
    errSetup: "\u540C\u6B65\u524D\u8BF7\u5148\u586B\u5199\u5E76\u4FDD\u5B58\u300C\u540C\u6B65\u4ED3\u5E93\u300D\u3002",
    errCredentialHelper: "\u672A\u914D\u7F6E Git \u51ED\u636E\u52A9\u624B\uFF08credential.helper\uFF09\uFF0C\u65E0\u6CD5\u8BBF\u95EE\u79C1\u6709\u4ED3\u5E93\u3002\u8BF7\u5148\u914D\u7F6E\u540E\u91CD\u8BD5\u3002",
    errInvalidRepo: "\u4ED3\u5E93\u5730\u5740\u683C\u5F0F\u4E0D\u6B63\u786E\uFF0C\u8BF7\u586B\u5199\u5B8C\u6574 URL\uFF0C\u4F8B\u5982 https://gitee.com/owner/repo.git\u3002",
    errGitMissing: "\u672A\u627E\u5230 git \u53EF\u6267\u884C\u6587\u4EF6\u3002\u8BF7\u786E\u8BA4 Git \u5DF2\u5B89\u88C5\u5E76\u4F4D\u4E8E PATH \u4E2D\u3002",
    errWorkspaceForbidden: "\u8BE5\u76EE\u5F55\u4E0E DSH \u53D7\u4FDD\u62A4\u76EE\u5F55\u91CD\u53E0\uFF0C\u8BF7\u66F4\u6362\u76EE\u5F55\u3002",
    errInvalidWorkspace: "\u672C\u5730\u5DE5\u4F5C\u76EE\u5F55\u5FC5\u987B\u662F\u7EDD\u5BF9\u8DEF\u5F84\u3002",
    errGitTimeout: "\u8FDE\u63A5 Git \u4ED3\u5E93\u8D85\u65F6\u3002\u8BF7\u68C0\u67E5\u7F51\u7EDC\u6216\u4EE3\u7406\u540E\u91CD\u8BD5\u3002",
    errRemoteEmpty: "\u4ED3\u5E93\u4E2D\u6682\u65E0\u5907\u4EFD\u3002\u8BF7\u5148\u5907\u4EFD\u6216\u5EFA\u7ACB\u540C\u6B65\u5173\u7CFB\u3002",
    errConflict: "\u672C\u673A\u4E0E\u4ED3\u5E93\u4FEE\u6539\u4E86\u540C\u4E00\u4EFD\u6570\u636E\uFF0C\u8BF7\u5728\u51B2\u7A81\u533A\u4E3A\u6BCF\u4E00\u9879\u9009\u62E9\u91C7\u7528\u54EA\u4E00\u8FB9\u3002",
    errApplyFailed: "\u5E94\u7528\u6062\u590D\u65F6\u51FA\u9519\uFF0C\u5DF2\u81EA\u52A8\u56DE\u6EDA\u5230\u6062\u590D\u524D\u72B6\u6001\u3002",
    errHeadChanged: "\u4ED3\u5E93\u5DF2\u88AB\u5176\u4ED6\u673A\u5668\u66F4\u65B0\uFF0C\u8BF7\u5148\u6062\u590D\uFF0C\u518D\u5907\u4EFD\u3002",
    errNonFastForward: "\u63A8\u9001\u88AB\u62D2\u7EDD\uFF1A\u672C\u673A\u4E0E\u4ED3\u5E93\u7684\u5386\u53F2\u4ECD\u4E0D\u4E00\u81F4\u3002\u8BF7\u91CD\u65B0\u5907\u4EFD\u5E76\u518D\u6B21\u9009\u62E9\u3002",
    errDataTooLarge: "\u540C\u6B65\u6570\u636E\u8D85\u8FC7\u300C\u540C\u6B65\u6570\u636E\u603B\u91CF\u4E0A\u9650\u300D\uFF0C\u672C\u6B21\u672A\u5199\u5165\u4EFB\u4F55\u5185\u5BB9\u3002\u8BF7\u5728\u8BBE\u7F6E\u9875\u8C03\u5927\u4E0A\u9650\uFF0C\u6216\u5148\u5220\u9664\u5927\u6587\u4EF6\u3002",
    installTitle: "\u63D2\u4EF6\u5B89\u88C5\u7ED3\u679C",
    settingsSkippedTitle: "\u672A\u80FD\u6062\u590D\u7684\u8BBE\u7F6E",
    settingsSkippedHint: "\u8FD9\u4E9B\u8BBE\u7F6E\u6682\u65F6\u65E0\u6CD5\u5199\u5165\u672C\u673A\uFF0C\u5DF2\u6392\u961F\uFF0C\u5F85\u5BF9\u5E94\u63D2\u4EF6\u53EF\u7528\u540E\u81EA\u52A8\u8865\u5199\u3002",
    settingsSkippedRestartHint: "\u672C\u6B21\u6062\u590D\u5B89\u88C5\u4E86\u8FD9\u4E9B\u63D2\u4EF6\u3002\u63D2\u4EF6\u52A0\u8F7D\u5B8C\u6210\u540E\u4F1A\u81EA\u52A8\u8865\u5199\uFF0C\u4E0D\u5FC5\u91CD\u542F DSH\uFF1B\u82E5\u786E\u5B9E\u9700\u8981\u91CD\u542F\uFF0C\u90A3\u8BF4\u660E\u6062\u590D\u672C\u8EAB\u5DF2\u7ECF\u5B8C\u6210\u3002",
    syncGapsTitle: "\u672A\u7EB3\u5165\u540C\u6B65\u7684\u8BBE\u7F6E",
    syncGapsKeys: "\u88AB\u5265\u6389\u7684\u952E\uFF1A",
    syncGapsHint: "\u8FD9\u4E9B\u952E\u56E0\u5B89\u5168\u6216\u8EAB\u4EFD\u7B56\u7565\u88AB\u6545\u610F\u6392\u9664\uFF0C\u6C38\u8FDC\u4E0D\u4F1A\u642C\u5230\u53E6\u4E00\u53F0\u673A\u5668\u3002\u8BF7\u5728\u76EE\u6807\u673A\u4E0A\u6309\u9700\u91CD\u65B0\u8BBE\u7F6E\u3002",
    enableSkippedTitle: "\u672A\u5207\u6362\u7684\u542F\u7528\u72B6\u6001",
    enableSkippedHint: "\u4EE5\u4E0B\u63D2\u4EF6\u6216\u63D2\u4EF6\u5305\u7684\u542F\u7528\u72B6\u6001\u672A\u80FD\u5207\u6362\uFF0C\u5176\u4F59\u90E8\u5206\u5DF2\u5B8C\u6210\u3002",
    pendingQueueTitle: "\u5C1A\u6709 {n} \u6761\u8BBE\u7F6E\u672A\u5199\u5165",
    pendingQueueHint: "\u8FD9\u4E9B\u63D2\u4EF6\u88C5\u597D\u540E\u4F1A\u81EA\u52A8\u5199\u5165\uFF0C\u4E0D\u7528\u518D\u91CD\u542F DSH\u3002\u88C5\u4E0D\u4E86\u5C31\u70B9\u300C\u4E0D\u518D\u7B49\u5F85\u300D\u4E22\u6389\u3002",
    pendingReasonNotInstalled: "\u8FD9\u53F0\u673A\u5668\u4E0A\u6CA1\u6709\u8FD9\u4E2A\u63D2\u4EF6",
    pendingReasonRestart: "\u63D2\u4EF6\u521A\u88C5\u4E0A\uFF0C\u52A0\u8F7D\u5B8C\u6210\u540E\u81EA\u52A8\u5199\u5165",
    pendingFlushedTitle: "\u8865\u5199\u6392\u961F\u8BBE\u7F6E",
    pendingFlushedHint: "\u672C\u6B21\u542F\u52A8\u8865\u5199\u4E86 {n} \u6761\u4E0A\u6B21\u6392\u961F\u7684\u8BBE\u7F6E\u3002",
    pendingDiscard: "\u4E0D\u518D\u7B49\u5F85",
    pendingDiscardHint: "\u4E22\u5F03\u8BE5\u6392\u961F\u8BBE\u7F6E\u540E\uFF0C\u6B64\u63D0\u793A\u4E0D\u518D\u663E\u793A\u3002",
    discardPendingStarted: "\u5DF2\u4E22\u5F03\u4E00\u6761\u6392\u961F\u8BBE\u7F6E\uFF0C\u6B63\u5728\u7B49\u5F85\u7ED3\u679C\u2026",
    syncPendingDiscarded: "\u5DF2\u4E22\u5F03\u8FD9\u6761\u6392\u961F\u8BBE\u7F6E",
    installInstalled: "\u5DF2\u5B89\u88C5",
    installFailed: "\u5B89\u88C5\u5931\u8D25",
    installSkipped: "\u8DF3\u8FC7",
    installSkippedHint: "\u8FD9\u4E9B\u63D2\u4EF6\u672A\u81EA\u52A8\u5B89\u88C5\uFF1A\u5B89\u88C5\u6E90\u4E0D\u662F\u56FA\u5B9A\u7248\u672C\uFF0C\u6216\u672C\u673A\u65E0\u6CD5\u5B89\u88C5\u3002",
    reasonNotFixedVersion: "\u5B89\u88C5\u6E90\u4E0D\u662F\u56FA\u5B9A\u7248\u672C\uFF0C\u65E0\u6CD5\u5728\u522B\u7684\u673A\u5668\u4E0A\u91CD\u73B0",
    reasonBundled: "DSH \u81EA\u5E26\uFF0C\u4E0D\u9700\u8981\u53E6\u5916\u5B89\u88C5",
    reasonCannotInstall: "\u5F53\u524D DSH \u7248\u672C\u4E0D\u80FD\u81EA\u52A8\u5B89\u88C5\u63D2\u4EF6",
    reasonInstallRefused: "\u5B89\u88C5\u5668\u62D2\u7EDD\u4E86\u8FD9\u6B21\u5B89\u88C5",
    reasonNotInstalledHere: "\u672C\u673A\u6CA1\u6709\u5B89\u88C5\u8FD9\u4E2A\u63D2\u4EF6",
    reasonEnableTimeout: "\u5207\u6362\u542F\u7528\u72B6\u6001\u8D85\u65F6",
    reasonUnknownSource: "\u4ED3\u5E93\u91CC\u6CA1\u6709\u8BB0\u5F55\u5B89\u88C5\u6E90",
    installPending: "\u9700\u8981\u5BA1\u6279\u6784\u5EFA\u811A\u672C",
    installPendingHint: "\u8FD9\u4E9B\u5305\u5E26\u6709\u5B89\u88C5\u811A\u672C\uFF0C\u9ED8\u8BA4\u88AB\u62E6\u622A\uFF0C\u9700\u5728\u5305\u7BA1\u7406\u4E2D\u81EA\u884C\u6279\u51C6\u3002",
    installNone: "\u6CA1\u6709\u9700\u8981\u5B89\u88C5\u6216\u8DF3\u8FC7\u7684\u63D2\u4EF6\u3002",
    installDrift: "\u7248\u672C\u4E0D\u4E00\u81F4\uFF08\u672A\u6539\u52A8\uFF09",
    installDriftHint: "\u672C\u673A\u7248\u672C\u4E0E\u4ED3\u5E93\u8BB0\u5F55\u4E0D\u4E00\u81F4\uFF0C\u672A\u4F5C\u53D8\u66F4\u3002\u5982\u9700\u5BF9\u9F50\uFF0C\u8BF7\u5728\u5305\u7BA1\u7406\u4E2D\u8C03\u6574\u3002",
    syncInstalledPackages: "\u5DF2\u5B89\u88C5\u7F3A\u5931\u7684\u63D2\u4EF6\u3002",
    reloadTitle: "\u5EFA\u8BAE\u91CD\u542F DSH",
    reloadHint: "\u91CD\u542F DSH \u540E\uFF0C\u672C\u6B21\u5199\u5165\u7684\u63D2\u4EF6\u4E0E\u8BBE\u7F6E\u624D\u4F1A\u751F\u6548\u3002",
    listSep: "\u3001",
    labelSep: "\uFF1A",
    noChanges: "\u65E0\u9700\u8981\u4FDD\u5B58\u7684\u4FEE\u6539\u3002",
    migrationInProgress: "\u6B63\u5728\u8FC1\u79FB\u5DE5\u4F5C\u76EE\u5F55\uFF0C\u671F\u95F4\u65E0\u6CD5\u4FEE\u6539\u8BBE\u7F6E\uFF0C\u8BF7\u7A0D\u5019\u2026",
    migrationTimeout: "\u8FC1\u79FB\u786E\u8BA4\u8D85\u65F6\uFF0C\u8BF7\u68C0\u67E5\u72B6\u6001\u540E\u91CD\u8BD5\u3002",
    pickFailed: "\u65E0\u6CD5\u6253\u5F00\u76EE\u5F55\u9009\u62E9\u6846\uFF08\u5F53\u524D\u73AF\u5883\u4E0D\u652F\u6301\u539F\u751F\u9009\u62E9\uFF09\u3002",
    syncNow: "\u7ACB\u5373\u5907\u4EFD",
    syncNowHint: "\u5C06\u672C\u673A\u63D2\u4EF6\u8BBE\u7F6E\u5907\u4EFD\u5230\u4ED3\u5E93\u3002\u6709\u672A\u4FDD\u5B58\u4FEE\u6539\u65F6\u8BF7\u5148\u4FDD\u5B58\u3002",
    actionsHint: "\u300C\u5907\u4EFD\u300D\u628A\u672C\u673A\u8BBE\u7F6E\u5199\u5165\u4ED3\u5E93\uFF1B\u300C\u6062\u590D\u300D\u7528\u4ED3\u5E93\u5907\u4EFD\u66F4\u65B0\u672C\u673A\u3002\u672C\u63D2\u4EF6\u81EA\u8EAB\u7684\u8BBE\u7F6E\u4E0D\u53C2\u4E0E\u540C\u6B65\u3002",
    restoreNow: "\u7ACB\u5373\u6062\u590D",
    restoreNowHint: "\u5148\u751F\u6210\u6062\u590D\u6E05\u5355\uFF0C\u786E\u8BA4\u540E\u518D\u5199\u5165\u672C\u673A\u3002",
    // 三个入口共用一张确认卡片。标题是问句，正文只说后果，不复述按钮上已经写着的东西。
    confirmBackupTitle: "\u73B0\u5728\u5907\u4EFD\uFF1F",
    confirmBackupHint: "\u5C06\u672C\u673A\u5F53\u524D\u7684\u63D2\u4EF6\u8BBE\u7F6E\u5199\u5165\u4ED3\u5E93\u3002",
    confirmBackupBody: "\u5C06\u65B0\u589E\u4E00\u6761\u63D0\u4EA4\uFF0C\u5DF2\u63A8\u9001\u7684\u7248\u672C\u4E0E\u672C\u673A\u8BBE\u7F6E\u5747\u4E0D\u53D7\u5F71\u54CD\u3002",
    confirmBackupOk: "\u5907\u4EFD",
    confirmRestoreTitle: "\u73B0\u5728\u6062\u590D\uFF1F",
    confirmRestoreHint: "\u7528\u4ED3\u5E93\u4E2D\u7684\u5907\u4EFD\u8986\u76D6\u672C\u673A\u8BBE\u7F6E\u3002",
    confirmRestoreBody: "\u4E0B\u4E00\u6B65\u5C06\u5217\u51FA\u5F85\u5199\u5165\u7684\u5185\u5BB9\uFF0C\u5C4A\u65F6\u4ECD\u53EF\u53D6\u6D88\u3002\u786E\u8BA4\u540E\u672C\u673A\u539F\u6709\u8BBE\u7F6E\u88AB\u66FF\u6362\u3002",
    confirmRestoreOk: "\u7EE7\u7EED",
    confirmSnapshotTitle: "\u73B0\u5728\u751F\u6210\u5FEB\u7167\uFF1F",
    confirmSnapshotHint: "\u5C06\u672C\u673A\u5F53\u524D\u7684\u63D2\u4EF6\u8BBE\u7F6E\u4FDD\u5B58\u4E3A\u4E00\u4EFD\u5FEB\u7167\u3002",
    confirmSnapshotBody: "\u5FEB\u7167\u4EC5\u4FDD\u5B58\u5728\u672C\u673A\uFF0C\u4E0D\u8BBF\u95EE\u7F51\u7EDC\uFF0C\u53EF\u968F\u65F6\u56DE\u6EDA\u3002",
    confirmSnapshotOk: "\u751F\u6210",
    confirmCancel: "\u53D6\u6D88",
    confirmCancelled: "\u5DF2\u53D6\u6D88\u3002",
    previewStarted: "\u6B63\u5728\u751F\u6210\u6062\u590D\u6E05\u5355\u2026",
    previewReady: "\u6062\u590D\u6E05\u5355\u5DF2\u751F\u6210\uFF0C\u8BF7\u786E\u8BA4\u8981\u6062\u590D\u7684\u5185\u5BB9\u3002",
    previewTitle: "\u6062\u590D\u524D\u7684\u786E\u8BA4",
    previewHint: "\u4EE5\u4E0B\u662F\u7528\u4ED3\u5E93\u5907\u4EFD\u66F4\u65B0\u672C\u673A\u65F6\u7684\u53D8\u66F4\uFF0C\u786E\u8BA4\u524D\u4E0D\u5199\u5165\u4EFB\u4F55\u5185\u5BB9\u3002",
    previewWrites: "\u5C06\u5199\u5165\u7684\u8BBE\u7F6E",
    previewOrphans: "\u4ECE\u4ED3\u5E93\u8865\u56DE\u7684\u5386\u53F2\u6587\u4EF6",
    previewOrphansHint: "\u8FD9\u4E9B\u6587\u4EF6\u5728\u5907\u4EFD\u6E05\u5355\u91CC\u6CA1\u6709\u767B\u8BB0\uFF0C\u4F46\u5B58\u5728\u4E8E\u4ED3\u5E93\u4E2D\uFF0C\u6062\u590D\u65F6\u4F1A\u8865\u56DE\u672C\u673A\u3002",
    previewInstalls: "\u5C06\u5B89\u88C5\u7684\u63D2\u4EF6",
    previewNoWrites: "\u4ED3\u5E93\u5907\u4EFD\u4E0E\u672C\u673A\u4E00\u81F4\uFF0C\u65E0\u9700\u5199\u5165\u3002",
    previewConnections: "\u5C06\u6062\u590D\u7684 MCP \u8FDE\u63A5",
    connectionsApplied: "\u5DF2\u63A5\u5165 {n} \u6761 MCP \u8FDE\u63A5",
    connectionsSkipped: "\uFF08\u53E6\u6709 {n} \u6761\u65E0\u6CD5\u5199\u5165\uFF09",
    orphansRestored: "\u4ECE\u4ED3\u5E93\u8865\u56DE {n} \u4E2A\u5386\u53F2\u6587\u4EF6\uFF08\u5907\u4EFD\u6E05\u5355\u91CC\u6CA1\u6709\u767B\u8BB0\uFF09",
    previewConnectionsWithheldHint: "\u4EE5\u4E0B\u8FDE\u63A5\u7684\u51ED\u636E\u4E0D\u968F\u4ED3\u5E93\u4F20\u8F93\uFF0C\u6062\u590D\u540E\u9700\u5728\u672C\u673A\u91CD\u65B0\u586B\u5199\uFF1A",
    previewHasConflicts: "\u4EE5\u4E0B\u8BBE\u7F6E\u4E0E\u4ED3\u5E93\u51B2\u7A81\uFF0C\u6062\u590D\u5C06\u505C\u5728\u51B2\u7A81\u5904\uFF0C\u968F\u540E\u9010\u9879\u786E\u8BA4\u3002",
    previewCancelled: "\u5DF2\u53D6\u6D88\u6062\u590D\uFF0C\u672C\u673A\u672A\u505A\u4EFB\u4F55\u4FEE\u6539\u3002",
    divergenceNeeded: "\u672C\u673A\u4E0E\u4ED3\u5E93\u7684\u5386\u53F2\u4E0D\u4E00\u81F4\uFF0C\u9700\u8981\u9009\u62E9\u4E00\u65B9",
    divergenceTitle: "\u672C\u673A\u4E0E\u4ED3\u5E93\u7684\u5386\u53F2\u65E0\u5173",
    divergenceHint: "\u63A8\u9001\u65E0\u6CD5\u5B8C\u6210\uFF0C\u9700\u5148\u786E\u5B9A\u4EE5\u54EA\u4E00\u65B9\u4E3A\u51C6\u3002\u4E24\u79CD\u9009\u62E9\u5747\u4E0D\u53EF\u9006\u3002",
    divergenceBody: "\u5907\u4EFD\u5C1A\u672A\u63A8\u9001\uFF0C\u672C\u673A\u4E0E\u4ED3\u5E93\u5747\u672A\u6539\u52A8\u3002",
    divergenceRemoteHead: "\u4ED3\u5E93\u5F53\u524D\u7248\u672C\uFF1A",
    divergenceLocalTitle: "\u7528\u672C\u673A\u8986\u76D6\u4ED3\u5E93",
    divergenceLocalBody: "\u4EE5\u672C\u673A\u914D\u7F6E\u6574\u4F53\u8986\u76D6\u4ED3\u5E93\uFF0C\u672C\u673A\u4E0D\u4F5C\u6539\u52A8\u3002",
    divergenceCloudTitle: "\u6062\u590D\u5230\u4ED3\u5E93",
    divergenceCloudBody: "\u4EE5\u4ED3\u5E93\u914D\u7F6E\u6574\u4F53\u8986\u76D6\u672C\u673A\uFF0C\u4ED3\u5E93\u4E0D\u4F5C\u6539\u52A8\u3002",
    divergenceLocalAction: "\u7528\u672C\u673A\u8986\u76D6\u4ED3\u5E93",
    divergenceCloudAction: "\u6062\u590D\u5230\u4ED3\u5E93",
    divergenceCancel: "\u6682\u4E0D\u5904\u7406",
    divergenceCancelled: "\u5DF2\u53D6\u6D88\uFF0C\u672C\u673A\u4E0E\u4ED3\u5E93\u90FD\u672A\u6539\u52A8\u3002",
    divergenceResolving: "\u6B63\u5728\u63A5\u7EED\u4ED3\u5E93\u5386\u53F2\u2026",
    restoreRunningTitle: "\u6B63\u5728\u6062\u590D\uFF0C\u8BF7\u52FF\u5173\u95ED",
    restoreRollbackTitle: "\u6B63\u5728\u56DE\u6EDA\uFF0C\u8BF7\u52FF\u5173\u95ED",
    restoreElapsedLabel: "\u5DF2\u7528\u65F6 {time}",
    restoreElapsedSeconds: "{s} \u79D2",
    restoreElapsedMinutes: "{m} \u5206 {s} \u79D2",
    restoreRunningHint: "\u6062\u590D\u5728\u540E\u53F0\u6267\u884C\uFF0C\u5B8C\u6210\u540E\u663E\u793A\u7ED3\u679C\uFF0C\u5931\u8D25\u65F6\u81EA\u52A8\u56DE\u6EDA\u3002",
    restoreRollbackHint: "\u56DE\u6EDA\u5728\u540E\u53F0\u6267\u884C\uFF0C\u4EC5\u4F5C\u7528\u4E8E\u672C\u673A\uFF0C\u4ED3\u5E93\u4E0D\u53D7\u5F71\u54CD\u3002",
    restoreInterruptedTitle: "\u4E0A\u6B21\u6062\u590D\u88AB\u4E2D\u65AD",
    restoreInterruptedHint: "\u4E0A\u6B21\u6062\u590D\u672A\u6B63\u5E38\u7ED3\u675F\uFF0C\u672C\u673A\u53EF\u80FD\u5904\u4E8E\u672A\u5B8C\u6210\u72B6\u6001\u3002\u53EF\u56DE\u6EDA\u5230\u6062\u590D\u524D\u7684\u72B6\u6001\u3002",
    previewConfirm: "\u786E\u8BA4\u6062\u590D",
    previewCancel: "\u53D6\u6D88",
    backgroundRunning: "\u540E\u53F0\u4ECD\u5728\u7EE7\u7EED\uFF08\u5173\u95ED\u9762\u677F\u4E0D\u4F1A\u4E2D\u65AD\uFF09\uFF1A",
    syncing: "\u6B63\u5728\u540C\u6B65\u2026",
    syncStarted: "\u5DF2\u8BF7\u6C42\u5907\u4EFD\uFF0C\u6B63\u5728\u7B49\u5F85\u7ED3\u679C\u2026",
    restoreStarted: "\u5DF2\u8BF7\u6C42\u4ECE\u4ED3\u5E93\u6062\u590D\uFF0C\u6B63\u5728\u7B49\u5F85\u7ED3\u679C\u2026",
    syncFailed: "\u540C\u6B65\u8BF7\u6C42\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u914D\u7F6E\u6216\u72B6\u6001\u3002",
    syncOk: "\u540C\u6B65\u6210\u529F",
    syncError: "\u540C\u6B65\u5931\u8D25",
    syncNoResult: "\u957F\u65F6\u95F4\u672A\u6536\u5230\u8FDB\u5EA6\uFF0C\u5DF2\u505C\u6B62\u7B49\u5F85\u3002\u8BF7\u67E5\u770B\u72B6\u6001\u6216\u5237\u65B0\u754C\u9762\u786E\u8BA4\u7ED3\u679C\u3002",
    progressFetching: "\u6B63\u5728\u4ECE\u4ED3\u5E93\u8BFB\u53D6\u6E05\u5355\u2026",
    progressInstalling: "\u6B63\u5728\u5B89\u88C5\u7F3A\u5931\u7684\u63D2\u4EF6\u2026",
    progressInstallingNamed: "\u6B63\u5728\u5B89\u88C5\u63D2\u4EF6\uFF1A{name}",
    progressInstallingUnknown: "\u6B63\u5728\u5B89\u88C5\u7F3A\u5931\u7684\u63D2\u4EF6\uFF0C\u6B63\u5728\u51C6\u5907\u2026",
    progressApplying: "\u6B63\u5728\u5199\u5165\u63D2\u4EF6\u8BBE\u7F6E\u2026",
    progressCounts: "\uFF08{done}/{total}\uFF09",
    progressReadingSnapshot: "\u6B63\u5728\u8BFB\u53D6\u672C\u5730\u5FEB\u7167\u2026",
    progressEnabling: "\u6B63\u5728\u5E94\u7528\u63D2\u4EF6\u542F\u7528\u72B6\u6001\u2026",
    progressEnablingNamed: "\u6B63\u5728\u5E94\u7528\u542F\u7528\u72B6\u6001\uFF1A{name}",
    progressSettling: "\u6B63\u5728\u7B49\u5F85\u5BBF\u4E3B\u5237\u65B0\u63D2\u4EF6\u5217\u8868\u2026\uFF08\u5DF2\u7B49 {s} \u79D2\uFF09",
    progressWriting: "\u6B63\u5728\u5199\u5165\u8BBE\u7F6E\u2026",
    progressWorking: "\u6B63\u5728\u8FDB\u884C\u2026",
    syncBackedUp: "\u5DF2\u5907\u4EFD\u81F3\u4ED3\u5E93",
    syncNoChanges: "\u65E0\u53D8\u66F4\uFF0C\u65E0\u9700\u5907\u4EFD",
    syncUpToDate: "\u5DF2\u662F\u6700\u65B0\u7248\u672C\uFF0C\u65E0\u9700\u6062\u590D",
    syncNeedsChoice: "\u9700\u5148\u786E\u5B9A\u57FA\u7EBF\uFF1A\u8BF7\u5728\u4E0B\u65B9\u9009\u62E9\u4E00\u65B9\u3002",
    syncRestored: "\u5DF2\u4ECE\u4ED3\u5E93\u6062\u590D",
    syncJoined: "\u5DF2\u5EFA\u7ACB\u540C\u6B65\u5173\u7CFB",
    syncAdoptedLocal: "\u5DF2\u5C06\u672C\u673A\u6570\u636E\u4F5C\u4E3A\u65B0\u57FA\u7EBF\u63A8\u9001\u81F3\u4ED3\u5E93",
    syncAdoptedCloud: "\u5DF2\u4EE5\u4ED3\u5E93\u5907\u4EFD\u5EFA\u7ACB\u57FA\u7EBF",
    syncRolledBack: "\u5DF2\u56DE\u6EDA\u81F3\u6062\u590D\u524D\u72B6\u6001",
    joinTitle: "\u8FDC\u7AEF\u5DF2\u6709\u5907\u4EFD",
    joinEmptyHint: "\u672C\u673A\u5C1A\u65E0\u57FA\u7EBF\uFF0C\u4ED3\u5E93\u4E5F\u6CA1\u6709\u5907\u4EFD\uFF0C\u53EF\u5C06\u672C\u673A\u6570\u636E\u4F5C\u4E3A\u8D77\u70B9\u3002",
    joinChoiceHint: "\u4ED3\u5E93\u4E2D\u5DF2\u6709\u5907\u4EFD\uFF0C\u8BF7\u5148\u786E\u5B9A\u4EE5\u54EA\u4E00\u8FB9\u4E3A\u57FA\u7EBF\uFF0C\u518D\u6267\u884C\u5907\u4EFD\u3002",
    joinLocal: "\u4EE5\u672C\u673A\u4E3A\u57FA\u7EBF",
    joinLocalHint: "\u4EE5\u672C\u673A\u5F53\u524D\u8BBE\u7F6E\u4E3A\u57FA\u7EBF\uFF0C\u8986\u76D6\u4ED3\u5E93\u4E2D\u7684\u5907\u4EFD\u3002",
    joinCloud: "\u4EE5\u4ED3\u5E93\u4E3A\u57FA\u7EBF",
    joinCloudHint: "\u5148\u9605\u8BFB\u4ED3\u5E93\u4E2D\u7684\u5907\u4EFD\uFF0C\u518D\u6062\u590D\u5230\u672C\u673A\u3002",
    joinStarted: "\u5DF2\u8BF7\u6C42\u5EFA\u7ACB\u57FA\u7EBF\uFF0C\u6B63\u5728\u7B49\u5F85\u7ED3\u679C\u2026",
    snapshotTitle: "\u672C\u5730\u5FEB\u7167",
    snapshotHint: "\u5FEB\u7167\u4EC5\u4FDD\u5B58\u5728\u672C\u673A\uFF0C\u7528\u4E8E\u5728\u8986\u76D6\u524D\u4FDD\u7559\u4E00\u4EFD\u8BBE\u7F6E\u3002",
    snapshotEmpty: "\u5C1A\u65E0\u5FEB\u7167\u3002\u4E0B\u4E00\u6B21\u5907\u4EFD\u6216\u300C\u751F\u6210\u5FEB\u7167\u300D\u4F1A\u751F\u6210\u7B2C\u4E00\u4EFD\u3002",
    snapshotTake: "\u751F\u6210\u5FEB\u7167",
    snapshotStarted: "\u5DF2\u8BF7\u6C42\u751F\u6210\u5FEB\u7167\uFF0C\u6B63\u5728\u7B49\u5F85\u7ED3\u679C\u2026",
    snapshotRollbackStarted: "\u5DF2\u786E\u8BA4\u56DE\u6EDA\uFF0C\u6B63\u5728\u7B49\u5F85\u7ED3\u679C\u2026",
    snapshotRestore: "\u56DE\u6EDA\u5230\u8FD9\u4EFD",
    snapshotRestoring: "\u6B63\u5728\u56DE\u6EDA\u2026",
    snapshotRestoreHint: "\u5C06\u672C\u673A\u8BBE\u7F6E\u9000\u56DE\u81F3\u8FD9\u4EFD\u5FEB\u7167\uFF0C\u4E4B\u540E\u9700\u518D\u6B21\u5907\u4EFD\u624D\u80FD\u540C\u6B65\u5230\u4ED3\u5E93\u3002",
    // 回滚比恢复更具破坏性：它把整台机器退回到某一刻，且不经过仓库。
    // 一个点错就生效的按钮代价太高，所以先要一次明确的确认。
    snapshotConfirmTitle: "\u786E\u8BA4\u56DE\u6EDA",
    snapshotConfirmHint: "\u56DE\u6EDA\u4F1A\u5C06\u672C\u673A\u8BBE\u7F6E\u4E0E\u542F\u7528\u72B6\u6001\u6574\u4EFD\u9000\u56DE\u8BE5\u5FEB\u7167\uFF0C\u671F\u95F4\u4E0D\u63A8\u9001\u4E5F\u4E0D\u62C9\u53D6\u3002\u5FEB\u7167\u4E4B\u540E\u5B89\u88C5\u7684\u53EF\u91CD\u88C5\u63D2\u4EF6\u5305\u5C06\u88AB\u5378\u8F7D\u3002",
    snapshotConfirmBody: "\u5373\u5C06\u56DE\u6EDA\u5230\uFF1A",
    snapshotConfirmFiles: "\u8FD9\u4EFD\u5FEB\u7167\u5305\u542B {n} \u4E2A\u6587\u4EF6",
    snapshotConfirmOk: "\u786E\u8BA4\u56DE\u6EDA",
    snapshotConfirmCancel: "\u53D6\u6D88",
    snapshotFiles: "\u4E2A\u6587\u4EF6",
    snapshotBroken: "\u8BE5\u5FEB\u7167\u7684\u6E05\u5355\u65E0\u6CD5\u8BFB\u53D6\uFF0C\u53EF\u80FD\u4E0D\u5B8C\u6574\u3002",
    syncSnapshotted: "\u5DF2\u521B\u5EFA\u672C\u5730\u5FEB\u7167",
    syncSnapshotRestored: "\u5DF2\u56DE\u6EDA\u5230\u672C\u5730\u5FEB\u7167",
    syncSnapshotUnchanged: "\u56DE\u6EDA\u5B8C\u6210\uFF0C\u672C\u673A\u8BBE\u7F6E\u4E0E\u8BE5\u5FEB\u7167\u4E00\u81F4\uFF0C\u65E0\u9700\u6539\u52A8\u3002",
    syncSnapshotQueued: "\u5FEB\u7167\u4E2D\u7684\u63D2\u4EF6\u5C1A\u672A\u5B89\u88C5\uFF0C\u914D\u7F6E\u5DF2\u6392\u961F\uFF0C\u5B89\u88C5\u5E76\u91CD\u542F DSH \u540E\u81EA\u52A8\u5199\u5165\u3002",
    // 回滚的账目：区分"真写了"、"本来一致"、"卸了包"、"没做到"。
    accountingTitle: "\u672C\u6B21\u56DE\u6EDA\u7684\u64CD\u4F5C",
    accountingConfigs: "\u5199\u5165\u4E86 {n} \u4EFD\u63D2\u4EF6\u8BBE\u7F6E",
    accountingEnabled: "\u5207\u6362\u4E86 {n} \u4E2A\u63D2\u4EF6\u5F00\u5173",
    accountingUnchanged: "\u53E6\u6709 {n} \u4EFD\u8BBE\u7F6E\u4E0E\u8BE5\u5FEB\u7167\u4E00\u81F4",
    accountingCleared: "\u6E05\u9664\u4E86 {n} \u4EFD\u8BE5\u5FEB\u7167\u4E2D\u4E0D\u5B58\u5728\u7684\u63D2\u4EF6\u8BBE\u7F6E",
    accountingRemoved: "\u5378\u8F7D\u4E86 {n} \u4E2A\u5FEB\u7167\u4E4B\u540E\u5B89\u88C5\u7684\u5305",
    accountingFailuresTitle: "\u4EE5\u4E0B\u9879\u76EE\u672A\u751F\u6548",
    conflictTitle: "\u9700\u8981\u4F60\u51B3\u5B9A\u51B2\u7A81",
    conflictHint: "\u4EE5\u4E0B\u6570\u636E\u672C\u673A\u4E0E\u4ED3\u5E93\u5747\u6709\u6539\u52A8\uFF0C\u6062\u590D\u5DF2\u6682\u505C\u4E14\u5C1A\u672A\u5199\u5165\u3002\u8BF7\u9010\u9879\u9009\u62E9\u540E\u5E94\u7528\u3002",
    conflictAllCloud: "\u5168\u90E8\u7528\u4ED3\u5E93",
    conflictAllLocal: "\u5168\u90E8\u4FDD\u7559\u672C\u673A",
    conflictUseCloud: "\u7528\u4ED3\u5E93",
    conflictUseLocal: "\u4FDD\u7559\u672C\u673A",
    conflictApply: "\u5E94\u7528\u9009\u62E9",
    conflictNeeded: "\u6062\u590D\u5DF2\u6682\u505C\uFF1A\u5B58\u5728\u51B2\u7A81\u9700\u8981\u9009\u62E9",
    conflictIncomplete: "\u4ECD\u6709\u672A\u9009\u62E9\u7684\u51B2\u7A81\u9879\uFF0C\u8BF7\u9010\u9879\u9009\u62E9\u3002",
    conflictDiffSummary: "\u672C\u673A \u2212{removed} \u884C\uFF0C\u4ED3\u5E93 +{added} \u884C",
    conflictDiffTruncated: "\u5DEE\u5F02\u592A\u957F\uFF0C\u53EA\u663E\u793A\u4E86\u4E00\u90E8\u5206\u3002",
    conflictDiffBinary: "\u4E8C\u8FDB\u5236\u6587\u4EF6\uFF0C\u4E0D\u5C55\u793A\u5185\u5BB9\u5DEE\u5F02\u3002",
    conflictDiffMissingLocal: "\u8BE5\u6587\u4EF6\u4EC5\u5B58\u5728\u4E8E\u4ED3\u5E93\u3002",
    conflictDiffMissingRemote: "\u8BE5\u6587\u4EF6\u4EC5\u5B58\u5728\u4E8E\u672C\u673A\u3002",
    conflictDiffOversized: "\u5185\u5BB9\u8FC7\u5927\uFF0C\u672A\u5C55\u793A\u5DEE\u5F02\u3002\u8BF7\u6309\u8DEF\u5F84\u81EA\u884C\u68C0\u67E5\u540E\u9009\u8FB9\u3002",
    conflictPage: "\u7B2C {page} / {pages} \u9875\uFF08\u5171 {total} \u9879\uFF09",
    conflictPrev: "\u4E0A\u4E00\u9875",
    conflictNext: "\u4E0B\u4E00\u9875",
    restoreCancelled: "\u6062\u590D\u5DF2\u53D6\u6D88\uFF08\u5DF2\u8BB0\u5165\u6D3B\u52A8\u5386\u53F2\uFF09",
    cancelRestoreStarted: "\u6B63\u5728\u53D6\u6D88\u6062\u590D\u2026",
    applyingChoices: "\u6B63\u5728\u5E94\u7528\u2026",
    resolveStarted: "\u5DF2\u63D0\u4EA4\u9009\u62E9\uFF0C\u6B63\u5728\u7B49\u5F85\u7ED3\u679C\u2026",
    rollbackTitle: "\u4E2D\u65AD\u7684\u6062\u590D",
    rollbackHint: "\u4E0A\u6B21\u6062\u590D\u672A\u6B63\u5E38\u7ED3\u675F\uFF0C\u53EF\u56DE\u6EDA\u81F3\u6062\u590D\u524D\u72B6\u6001\u3002",
    rollbackAction: "\u56DE\u6EDA\u8FD9\u6B21\u6062\u590D",
    rollbackStarted: "\u5DF2\u8BF7\u6C42\u56DE\u6EDA\uFF0C\u6B63\u5728\u7B49\u5F85\u7ED3\u679C\u2026",
    rollbackReopen: "\u6253\u5F00\u56DE\u6EDA\u5F39\u7A97",
    rollbackReopenHint: "\u91CD\u65B0\u67E5\u770B\u5E76\u56DE\u6EDA\u4E0A\u6B21\u4E2D\u65AD\u7684\u6062\u590D\u3002",
    resultTitle: "\u672C\u6B21\u64CD\u4F5C\u7ED3\u679C",
    modalClose: "\u5173\u95ED"
  },
  en: {
    nav: "Settings Sync",
    intro: "Back up and restore plugin settings and enabled state through a git repository. Save changes to apply them.",
    remoteConnection: "Remote connection",
    remoteConnectionHint: "The repository, branch and two schedules define how sync runs. They are maintained on this tab.",
    repository: "Repository",
    repositoryHint: "A full git URL, e.g. https://github.com/owner/repo.git or git@host:owner/repo.git",
    workspacePath: "Local workspace",
    workspacePathHint: "Working directory for sync data. Switching migrates the existing content.",
    chooseDirectory: "Choose directory\u2026",
    defaultLocation: "Default location",
    defaultLocationHint: 'Leaving the field empty uses this location; "Choose directory" picks another.',
    defaultLocationFallback: ".dsh-settings-sync under your home folder",
    branch: "Branch",
    branchHint: "Branch used for sync, default main.",
    autoBackup: "Scheduled backup",
    autoBackupHint: "Backs up local changes at the chosen interval, timed from a successful save.",
    autoRestore: "Scheduled restore",
    autoRestoreHint: "Update this machine from the repository backup at the selected interval. Both schedules may be off.",
    autoBackupOff: "Off",
    autoBackupBlockedHint: 'This machine has never synced with the repository: scheduled backup stays inactive until you run "Back up now" or "Restore" once (the first run asks whether local or repository wins), then it starts automatically.',
    autoBackup2m: "Every 2 minutes (debug)",
    autoBackup1h: "Every hour",
    autoBackup3h: "Every 3 hours",
    autoBackup6h: "Every 6 hours",
    autoBackup12h: "Every 12 hours",
    autoBackup24h: "Every 24 hours",
    maxSnapshots: "Maximum local snapshots",
    maxSnapshotsHint: "How many local snapshots to keep; the oldest are removed beyond this count. Range 5\u2013100, default 10.",
    activityLimit: "Maximum activity entries",
    activityLimitHint: "How many backup, restore, rollback and snapshot records the home tab shows. Range 5\u2013100, default 50.",
    maxTotalMegabytes: "Sync data size limit (MB)",
    maxTotalMegabytesHint: "Maximum megabytes per backup; exceeding it fails the run. Range 1\u201332, default 4.",
    snapshotRevision: "revision",
    historyTitle: "Repository history",
    historyEmpty: "This repository has no commits yet. The first backup appears here.",
    historyBackup: "Backup",
    historyRestore: "Restore",
    historyHint: "Commits in the repository, newest first, including versions pushed by other machines.",
    historyUnlabeled: "Unlabeled version",
    historyUnsupported: "This git version cannot read the commit list. Upgrade git and try again.",
    historyUnreadable: "The commit list cannot be read. Check the repository URL and credentials.",
    commitRestore: "Restore this version",
    commitRestoreHint: "Restores this version onto this machine; the repository is untouched.",
    commitRestoreTitle: "Restore this version?",
    commitRestoreBody: "Version to restore",
    commitRestoreScope: "Affects this machine only; no commit is rewritten or deleted. Pick a newer version to go back.",
    commitRestoreOk: "Restore",
    commitRestoreCancel: "Cancel",
    commitRestoreStarted: "Restoring this version\u2026",
    commitRestoreCancelled: "Restore cancelled.",
    activityTitle: "Recent activity",
    activityEmpty: "No records yet. Backups, restores, rollbacks and snapshots appear here.",
    activityHint: "Backups, restores, rollbacks and snapshots, newest first, in local time.",
    activityBackup: "Backup",
    activityRestore: "Restore",
    activitySnapshot: "Snapshot",
    activityRollback: "Rollback",
    activityOk: "Succeeded",
    activityFailed: "Failed",
    policy: "Auto-restore conflict policy",
    policyLocal: "Local first (default)",
    policyUser: "Ask via dialog",
    policyHint: "Applies to scheduled restores only. Manual restores always ask per conflict.",
    policyInactiveHint: "Scheduled restore is off, so this policy never runs. Pick a restore interval above to enable it.",
    features: "Data categories to back up",
    featuresHint: "Checked categories are written to the repository and applied on restore; unchecking removes them on the next backup. Credentials never leave this machine.",
    featureSettings: "Settings",
    featureSettingsHint: "All DSH settings (namespace partitions) \xB7 portable, synced by default",
    featurePlugins: "Plugin inventory",
    featurePluginsHint: "Installed plugin list and enabled state (no binaries) \xB7 portable, synced by default",
    featureMcp: "MCP servers",
    featureMcpHint: "MCP server addresses and arguments \xB7 platform-specific, synced by default",
    featurePrompts: "Prompts",
    featurePromptsHint: "System Prompt / Plan Mode instructions \xB7 portable, synced by default",
    featureSkills: "Skills",
    featureSkillsHint: "Skill files under ~/.dsh/skills \xB7 portable, synced by default",
    featureAgentPresets: "Agent presets",
    featureAgentPresetsHint: "Presets under ~/.dsh/.agent-presets \xB7 portable, synced by default",
    featureAgentInstructions: "Global instructions",
    featureAgentInstructionsHint: "~/.dsh/AGENTS.md \xB7 portable, synced by default",
    featureUi: "UI preferences",
    featureUiHint: "UI settings namespaces (localStorage is not migrated) \xB7 portable, synced by default",
    featurePluginData: "Plugin private config",
    featurePluginDataHint: "Each plugin's own config files on the whitelist",
    pluginDataPaths: "Plugin config whitelist",
    pluginDataPathsHint: "One path per line, relative to DSH_HOME. Only listed files are synced.",
    errorLog: "Error log",
    errorLogEnabled: "Record error log",
    errorLogHint: "Logs synchronization failures to logs/settings-sync.log in the workspace. On by default.",
    openLogs: "Open log",
    openingLogs: "Opening log\u2026",
    logsOpened: "Log folder opened",
    logsOpenFailed: "Could not open the log folder",
    credential: "Credentials",
    credentialOk: "Ready",
    credentialDetected: "A git credential helper is configured:",
    credentialMissing: "No git credential helper (credential.helper) found, so private repositories cannot be reached.",
    credentialUnknown: "Credential status is unavailable.",
    credentialHint: "Only reports whether a helper is configured; credentials are never read or stored.",
    environment: "Environment",
    environmentIntro: "Specify the git used for sync. Leave empty to detect it from PATH.",
    gitExecutable: "git executable",
    gitExecutableHint: "Empty means auto-detect. Set an absolute path only when detection is wrong, e.g. D:\\DevTools\\Git\\cmd\\git.exe.",
    gitDetected: "Auto-detected",
    gitResolved: "Actually running",
    gitVersion: "Version",
    gitUnknown: "Unknown",
    envCheck: "Check again",
    envChecking: "Checking the environment\u2026",
    notWritable: "Configuration is read-only here (profile policy).",
    loading: "Loading configuration\u2026",
    unavailable: "Configuration for this plugin is unavailable.",
    tabHome: "Home",
    tabRemote: "Remote",
    tabSnapshot: "Snapshots",
    tabSettings: "Settings",
    dirty: "Unsaved changes",
    saved: "Saved",
    saveFailed: "Could not save. Please retry.",
    save: "Save settings",
    saving: "Saving\u2026",
    errSetup: "Set and save the repository before syncing.",
    errCredentialHelper: "Git has no credential helper (credential.helper), so private repositories cannot be reached. Configure one and retry.",
    errInvalidRepo: "The repository URL is not valid. Use a full URL such as https://gitee.com/owner/repo.git.",
    errGitMissing: "The git executable was not found. Confirm Git is installed and on PATH.",
    errWorkspaceForbidden: "That directory overlaps a protected DSH directory. Choose another one.",
    errInvalidWorkspace: "The local workspace must be an absolute path.",
    errGitTimeout: "Timed out talking to the Git remote. Check the network or proxy, then retry.",
    errRemoteEmpty: "The repository has no backup yet. Run a backup or join the repository first.",
    errConflict: "This machine and the repository changed the same data. Choose a side for each item below.",
    errApplyFailed: "Applying the restore failed and was rolled back to the previous state.",
    errHeadChanged: "Another machine updated the repository. Restore first, then back up.",
    errNonFastForward: "The push was rejected: the histories still differ. Run the backup again and pick a side.",
    errDataTooLarge: "The data exceeds the sync data size limit and nothing was written. Raise the limit in Settings, or delete the large files.",
    installTitle: "Plugin install results",
    settingsSkippedTitle: "Settings that could not be restored",
    settingsSkippedHint: "These settings cannot be written yet; they are queued and go in once their plugin is available.",
    settingsSkippedRestartHint: "This restore installed these plugins. Their settings are written once the plugins load \u2014 no DSH restart needed. If a restart is ever required, the restore itself is already complete.",
    syncGapsTitle: "Settings excluded from sync",
    syncGapsKeys: "Keys withheld:",
    syncGapsHint: "These keys are deliberately excluded for security or identity reasons and are never moved to another machine. Set them again on the target machine as needed.",
    enableSkippedTitle: "Enablement not switched",
    enableSkippedHint: "The enablement state of the plugins or bundles below was not switched. Everything else completed.",
    pendingQueueTitle: "{n} queued setting(s) not written yet",
    pendingQueueHint: "They are written as soon as their plugin is installed \u2014 no restart needed. Drop the ones you will not install.",
    pendingReasonNotInstalled: "that plugin is not on this machine",
    pendingReasonRestart: "plugin just installed; writing once it loads",
    pendingFlushedTitle: "Queued settings applied",
    pendingFlushedHint: "This start wrote {n} setting(s) queued last time.",
    pendingDiscard: "Stop waiting",
    pendingDiscardHint: "Dropping the queued setting removes this notice.",
    discardPendingStarted: "Discarded a queued setting, waiting for the result\u2026",
    syncPendingDiscarded: "Queued setting discarded",
    installInstalled: "Installed",
    installFailed: "Failed",
    installSkipped: "Skipped",
    installSkippedHint: "These plugins were not installed: the install source is not a fixed version, or this Host cannot install it.",
    reasonNotFixedVersion: "the install source is not a fixed version",
    reasonBundled: "ships with DSH, nothing to install",
    reasonCannotInstall: "this DSH version cannot install plugins automatically",
    reasonInstallRefused: "the installer refused this install",
    reasonNotInstalledHere: "the plugin is not installed on this machine",
    reasonEnableTimeout: "switching it on timed out",
    reasonUnknownSource: "the repository records no install source",
    installPending: "Build scripts need approval",
    installPendingHint: "These packages ship install scripts, which are blocked by default; approve them in the package manager.",
    installNone: "No plugin needed installing or skipping.",
    installDrift: "Version differs (left untouched)",
    installDriftHint: "These plugins differ in version from the repository and were left untouched. Align them in the package manager.",
    syncInstalledPackages: "Installed the plugins that were missing.",
    reloadTitle: "Restarting DSH is recommended",
    reloadHint: "Restart DSH for the plugins and settings written in this run to take effect.",
    listSep: ", ",
    labelSep: ": ",
    noChanges: "Nothing to save.",
    migrationInProgress: "Migrating the workspace; settings are locked until it finishes.",
    migrationTimeout: "Migration confirmation timed out; check status and retry.",
    pickFailed: "Could not open the directory picker (native picker unavailable).",
    syncNow: "Back up now",
    syncNowHint: "Back up local plugin settings to the repository. Save pending edits first.",
    actionsHint: "Back up writes this machine's settings to the repository; restore updates this machine from it. This plugin's own settings are never synced.",
    restoreNow: "Restore now",
    restoreNowHint: "Build the restore plan first; nothing is written until you confirm.",
    confirmBackupTitle: "Back up now?",
    confirmBackupHint: "Writes this machine's current plugin settings to the repository.",
    confirmBackupBody: "Adds one commit; pushed versions and local settings stay unchanged.",
    confirmBackupOk: "Back up",
    confirmRestoreTitle: "Restore now?",
    confirmRestoreHint: "Replaces local settings with the backup in the repository.",
    confirmRestoreBody: "The next step lists what will be written and can still be cancelled. Once written, local settings are replaced.",
    confirmRestoreOk: "Continue",
    confirmSnapshotTitle: "Generate a snapshot now?",
    confirmSnapshotHint: "Saves this machine's current plugin settings as a snapshot.",
    confirmSnapshotBody: "The snapshot stays on this machine, needs no network, and can be rolled back at any time.",
    confirmSnapshotOk: "Generate",
    confirmCancel: "Cancel",
    confirmCancelled: "Cancelled.",
    previewStarted: "Building the restore plan\u2026",
    previewReady: "The restore plan is ready. Review what will change.",
    previewTitle: "Confirm restore",
    previewHint: "Changes made by updating from the repository. Nothing is written before you confirm.",
    previewWrites: "Settings to write",
    previewOrphans: "Historical files restored from the repository",
    previewOrphansHint: "These files exist in the repository but are missing from the backup manifest; they will be restored.",
    previewInstalls: "Plugins that will be installed",
    previewNoWrites: "The repository matches this machine; nothing to write.",
    previewConnections: "MCP connections that will be restored",
    connectionsApplied: "Connected {n} MCP connections",
    connectionsSkipped: " ({n} could not be written)",
    orphansRestored: "Restored {n} historical file(s) from the repository (not listed in the backup manifest)",
    previewConnectionsWithheldHint: "Credentials for these connections do not travel through the repository and must be re-entered here:",
    previewHasConflicts: "These settings conflict with the repository; the restore stops there and asks per path.",
    previewCancelled: "Restore cancelled. Nothing on this machine was changed.",
    divergenceNeeded: "Unrelated history between this machine and the repository",
    divergenceTitle: "Unrelated history with the repository",
    divergenceHint: "The push cannot complete until one side prevails. Both choices are irreversible.",
    divergenceBody: "Nothing has been pushed; neither side has changed.",
    divergenceRemoteHead: "Repository is at:",
    divergenceLocalTitle: "Overwrite the repository with this machine",
    divergenceLocalBody: "Overwrites the repository with this machine's configuration; the local copy stays as is.",
    divergenceCloudTitle: "Restore from the repository",
    divergenceCloudBody: "Replaces local configuration with the repository's; the repository is not modified.",
    divergenceLocalAction: "Overwrite repository",
    divergenceCloudAction: "Restore from repository",
    divergenceCancel: "Decide later",
    divergenceCancelled: "Cancelled. Neither side was modified.",
    divergenceResolving: "Rebuilding on the repository history\u2026",
    restoreRunningTitle: "Restoring \u2014 do not close",
    restoreRollbackTitle: "Rolling back \u2014 do not close",
    restoreElapsedLabel: "Elapsed {time}",
    restoreElapsedSeconds: "{s}s",
    restoreElapsedMinutes: "{m}m {s}s",
    restoreRunningHint: "The restore runs in the background; the result appears when done, and a failure rolls back.",
    restoreRollbackHint: "The rollback runs in the background; it affects this machine only.",
    restoreInterruptedTitle: "A previous restore was interrupted",
    restoreInterruptedHint: "The last restore did not finish; this machine may be half-applied. Rolling back returns it to the pre-restore state.",
    previewConfirm: "Confirm restore",
    previewCancel: "Cancel",
    backgroundRunning: "Still running in the background (closing this panel does not stop it):",
    syncing: "Syncing\u2026",
    syncStarted: "Backup requested. Waiting for the result\u2026",
    restoreStarted: "Restore requested. Waiting for the result\u2026",
    syncFailed: "The sync request failed. Check the configuration or status.",
    syncOk: "Sync succeeded",
    syncError: "Sync failed",
    syncNoResult: "No progress received for a while, so waiting stopped. Check the status or refresh to confirm.",
    progressFetching: "Reading the manifest from the repository\u2026",
    progressInstalling: "Installing missing plugins\u2026",
    progressInstallingNamed: "Installing {name}",
    progressInstallingUnknown: "Installing missing plugins, preparing\u2026",
    progressApplying: "Writing plugin settings\u2026",
    progressCounts: " ({done}/{total})",
    progressReadingSnapshot: "Reading the local snapshot\u2026",
    progressEnabling: "Applying plugin enablement\u2026",
    progressEnablingNamed: "Applying enablement: {name}",
    progressSettling: "Waiting for the host to refresh plugin entries\u2026 ({s}s)",
    progressWriting: "Writing settings\u2026",
    progressWorking: "Working\u2026",
    syncBackedUp: "Backed up to the repository",
    syncNoChanges: "No changes to back up",
    syncUpToDate: "Already up to date; nothing to restore",
    syncNeedsChoice: "Choose a baseline first: pick a side below.",
    syncRestored: "Restored from the repository",
    joinTitle: "The repository already has a backup",
    joinEmptyHint: "This machine has no baseline and the repository holds no backup; local data can be the starting point.",
    joinChoiceHint: "The repository already holds a backup. Choose which side becomes the baseline before backing up.",
    joinLocal: "Use this machine",
    joinLocalHint: "Makes this machine's current settings the baseline and overwrites the repository backup.",
    joinCloud: "Use the repository",
    joinCloudHint: "Reads the repository backup first, then restores it to this machine.",
    joinStarted: "Baseline requested. Waiting for the result\u2026",
    snapshotTitle: "Local snapshots",
    snapshotHint: "Snapshots are kept on this machine only, to preserve the settings before an overwrite.",
    snapshotEmpty: "No snapshots yet. The next backup or Generate snapshot writes the first one.",
    snapshotTake: "Generate snapshot",
    snapshotStarted: "Snapshot requested. Waiting for the result\u2026",
    snapshotRollbackStarted: "Rollback confirmed. Waiting for the result\u2026",
    snapshotRestore: "Roll back to this",
    snapshotRestoring: "Rolling back\u2026",
    snapshotRestoreHint: "Returns local settings to this snapshot; back up again to reach the repository.",
    snapshotConfirmTitle: "Confirm rollback",
    snapshotConfirmHint: "Rolling back returns local settings and enablement to this snapshot; nothing is pushed or pulled. Reinstallable packages installed after the snapshot are removed.",
    snapshotConfirmBody: "Rolling back to:",
    snapshotConfirmFiles: "This snapshot holds {n} files",
    snapshotConfirmOk: "Roll back now",
    snapshotConfirmCancel: "Cancel",
    snapshotFiles: "files",
    snapshotBroken: "This snapshot's manifest cannot be read; it may be incomplete.",
    syncSnapshotted: "Local snapshot created",
    syncSnapshotRestored: "Rolled back to the local snapshot",
    syncSnapshotUnchanged: "Rollback finished; this machine already matched the snapshot.",
    syncSnapshotQueued: "The snapshot's plugins are not installed; their settings are queued until you install them and restart DSH.",
    accountingTitle: "Operations in this rollback",
    accountingConfigs: "Wrote {n} plugin settings",
    accountingEnabled: "Switched {n} plugin toggles",
    accountingUnchanged: "{n} setting(s) already matched the snapshot",
    accountingCleared: "Cleared {n} plugin setting(s) the snapshot did not have",
    accountingRemoved: "Removed {n} package(s) installed after the snapshot",
    accountingFailuresTitle: "These did not take effect",
    conflictTitle: "Conflicts need your decision",
    conflictHint: "Both sides changed the data below; the restore is paused and nothing is written. Choose a side for each item, then apply.",
    conflictAllCloud: "Use the repository for all",
    conflictAllLocal: "Keep this machine for all",
    conflictUseCloud: "Use the repository",
    conflictUseLocal: "Keep this machine",
    conflictApply: "Apply choices",
    conflictNeeded: "Restore paused: conflicts need your decision",
    conflictIncomplete: "Some conflicts still have no side. Choose one for each.",
    conflictDiffSummary: "This machine \u2212{removed} lines, repository +{added} lines",
    conflictDiffTruncated: "The difference is too long to show in full.",
    conflictDiffBinary: "Binary file. No line-by-line difference to show.",
    conflictDiffMissingLocal: "This file exists only in the repository.",
    conflictDiffMissingRemote: "This file exists only on this machine.",
    conflictDiffOversized: "Too large to show here. Inspect the file by path before choosing.",
    conflictPage: "Page {page} of {pages} ({total} items)",
    conflictPrev: "Previous",
    conflictNext: "Next",
    restoreCancelled: "Restore cancelled (recorded in activity history)",
    cancelRestoreStarted: "Cancelling restore\u2026",
    applyingChoices: "Applying\u2026",
    resolveStarted: "Choice submitted. Waiting for the result\u2026",
    rollbackTitle: "Interrupted restore",
    rollbackHint: "The last restore did not finish; roll back to the pre-restore state.",
    rollbackAction: "Roll back that restore",
    rollbackStarted: "Rollback requested. Waiting for the result\u2026",
    rollbackReopen: "Open rollback dialog",
    rollbackReopenHint: "Review and roll back the last interrupted restore again.",
    resultTitle: "Result of this action",
    modalClose: "Close",
    syncJoined: "Sync relationship established",
    syncAdoptedLocal: "Local data pushed as the new baseline",
    syncAdoptedCloud: "Baseline established from the repository backup",
    syncRolledBack: "Rolled back to the pre-restore state"
  }
};

// src/client/data/readers.js
function createReaders(ctx) {
  const form = ctx.configForms.get("settings-sync");
  const readSyncResult = async () => {
    const remote = ctx.remote && ctx.remote.settings;
    if (!remote || typeof remote.describe !== "function") return null;
    try {
      const response = await remote.describe();
      if (!response || !response.ok || !response.value) return null;
      const namespaces = response.value.namespaces || [];
      const entry = namespaces.find(
        (ns) => ns && ns.ns === "settings-sync"
      );
      if (!entry) return null;
      const raw = entry.value && entry.value.syncResult;
      if (typeof raw !== "string" || raw === "") return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed.nonce !== "number") return null;
      const normalised = { ...parsed };
      if (Array.isArray(parsed.conflicts)) {
        normalised.conflicts = parsed.conflicts.filter(
          (path) => typeof path === "string" && path !== ""
        );
      }
      if (Array.isArray(parsed.conflictDetails)) {
        normalised.conflictDetails = parsed.conflictDetails.filter(
          (item) => item && typeof item === "object" && typeof item.path === "string" && item.path !== ""
        ).map((item) => ({
          path: item.path,
          missing: item.missing === "local" || item.missing === "remote" ? item.missing : null,
          binary: item.binary === true,
          truncated: item.truncated === true,
          // oversized 决定 UI 显示"差异过大，不展开"分支。Host 在冲突详情里
          // 明确带这个标志，漏抄会让面板给出空差异而不是解释。
          oversized: item.oversized === true,
          added: typeof item.added === "number" ? item.added : 0,
          removed: typeof item.removed === "number" ? item.removed : 0,
          hunks: Array.isArray(item.hunks) ? item.hunks.filter((hunk) => hunk && Array.isArray(hunk.lines)).map((hunk) => ({
            oldStart: typeof hunk.oldStart === "number" ? hunk.oldStart : 1,
            newStart: typeof hunk.newStart === "number" ? hunk.newStart : 1,
            lines: hunk.lines.filter(
              (line) => line && typeof line.text === "string" && (line.op === " " || line.op === "-" || line.op === "+")
            ).map((line) => ({ op: line.op, text: line.text }))
          })).filter((hunk) => hunk.lines.length > 0) : []
        }));
      }
      if (parsed.divergence && typeof parsed.divergence === "object") {
        const state = parsed.divergence.state;
        normalised.divergence = state === "unrelated" || state === "diverged" ? {
          state,
          remoteHead: typeof parsed.divergence.remoteHead === "string" ? parsed.divergence.remoteHead : "",
          revision: typeof parsed.divergence.revision === "number" ? parsed.divergence.revision : 0
        } : null;
      }
      if (parsed.installs && typeof parsed.installs === "object") {
        const raw2 = parsed.installs;
        const names = (value) => Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
        const reasons = (value) => Array.isArray(value) ? value.filter(
          (item) => item && typeof item.name === "string" && typeof item.reason === "string"
        ) : [];
        const drift = Array.isArray(raw2.drift) ? raw2.drift.filter(
          (item) => item && typeof item.name === "string" && typeof item.local === "string" && typeof item.remote === "string"
        ) : [];
        normalised.installs = {
          installed: names(raw2.installed),
          failed: reasons(raw2.failed),
          skipped: reasons(raw2.skipped),
          pendingBuilds: names(raw2.pendingBuilds),
          drift
        };
      }
      if (Array.isArray(parsed.settingsSkipped)) {
        const skippedSettings = parsed.settingsSkipped.filter(
          (item) => item && typeof item.reason === "string" && (typeof item.name === "string" || typeof item.id === "string")
        ).map((item) => ({
          name: typeof item.name === "string" ? item.name : item.id,
          reason: item.reason
        }));
        if (skippedSettings.length > 0)
          normalised.settingsSkipped = skippedSettings;
        if (skippedSettings.length > 0 && parsed.restartRequired === true) {
          normalised.restartRequired = true;
        }
      }
      if (Array.isArray(parsed.syncGaps)) {
        const gaps = parsed.syncGaps.filter(
          (item) => item && typeof item.name === "string" && item.name !== "" && Array.isArray(item.keys)
        ).map((item) => ({
          name: item.name,
          keys: item.keys.filter((key) => typeof key === "string")
        }));
        if (gaps.length > 0) normalised.syncGaps = gaps;
      }
      if (Array.isArray(parsed.enableSkipped)) {
        const skippedEnable = parsed.enableSkipped.filter(
          (item) => item && typeof item.reason === "string" && (typeof item.name === "string" || typeof item.id === "string")
        ).map((item) => ({
          name: typeof item.name === "string" ? item.name : item.id,
          reason: item.reason
        }));
        if (skippedEnable.length > 0)
          normalised.enableSkipped = skippedEnable;
      }
      for (const key of ["configs", "enabled", "unchanged"]) {
        if (typeof parsed[key] === "number" && Number.isFinite(parsed[key]))
          normalised[key] = parsed[key];
      }
      if (Array.isArray(parsed.removed)) {
        const removed = parsed.removed.filter(
          (name) => typeof name === "string" && name !== ""
        );
        if (removed.length > 0) normalised.removed = removed;
      }
      if (Array.isArray(parsed.failures)) {
        const failures = parsed.failures.filter(
          (line) => typeof line === "string" && line !== ""
        );
        if (failures.length > 0) normalised.failures = failures;
      }
      if (parsed.preview && typeof parsed.preview === "object") {
        const plan = parsed.preview;
        const paths = (value) => Array.isArray(value) ? value.filter(
          (item) => typeof item === "string" && item !== ""
        ) : [];
        const writes = Array.isArray(plan.writes) ? plan.writes.filter(
          (item) => item && typeof item.path === "string" && item.path !== ""
        ).map((item) => ({
          path: item.path,
          plugin: typeof item.plugin === "string" ? item.plugin : ""
        })) : [];
        const withheldConnections = plan.connections && Array.isArray(plan.connections.withheld) ? plan.connections.withheld.filter(
          (item) => item && typeof item.key === "string" && item.key !== ""
        ).map((item) => ({
          key: item.key,
          keys: Array.isArray(item.keys) ? item.keys.filter(
            (key) => typeof key === "string" && key !== ""
          ) : []
        })) : [];
        normalised.preview = {
          revision: typeof plan.revision === "number" ? plan.revision : 0,
          writes,
          installs: paths(plan.installs),
          conflicts: paths(plan.conflicts),
          // 从 git 树补回、manifest 没列的历史孤儿文件，预览里单独标出来。
          orphans: paths(plan.orphans),
          connections: plan.connections && typeof plan.connections.count === "number" ? {
            count: Math.max(0, Math.trunc(plan.connections.count)),
            withheld: withheldConnections
          } : null
        };
      }
      return normalised;
    } catch {
      return null;
    }
  };
  const readSyncProgress = async () => {
    const remote = ctx.remote && ctx.remote.settings;
    if (!remote || typeof remote.describe !== "function") return null;
    try {
      const response = await remote.describe();
      if (!response || !response.ok || !response.value) return null;
      const namespaces = response.value.namespaces || [];
      const entry = namespaces.find(
        (ns) => ns && ns.ns === "settings-sync"
      );
      if (!entry) return null;
      const raw = entry.value && entry.value.syncProgress;
      if (typeof raw !== "string" || raw === "") return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed.nonce !== "number") return null;
      const count2 = (value) => typeof value === "number" && value >= 0 ? value : null;
      return {
        nonce: parsed.nonce,
        phase: typeof parsed.phase === "string" ? parsed.phase : "",
        total: count2(parsed.total),
        done: count2(parsed.done),
        current: typeof parsed.current === "string" ? parsed.current : "",
        at: typeof parsed.at === "number" ? parsed.at : 0
      };
    } catch {
      return null;
    }
  };
  const readSyncState = async () => {
    const remote = ctx.remote && ctx.remote.settings;
    if (!remote || typeof remote.describe !== "function") return null;
    try {
      const response = await remote.describe();
      if (!response || !response.ok || !response.value) return null;
      const namespaces = response.value.namespaces || [];
      const entry = namespaces.find(
        (ns) => ns && ns.ns === "settings-sync"
      );
      if (!entry) return null;
      const raw = entry.value && entry.value.syncState;
      if (typeof raw !== "string" || raw === "") return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return null;
      const hasBaseline = parsed.hasBaseline === true || parsed.hasBaseline === false ? parsed.hasBaseline : null;
      const remoteHead = parsed.remoteHead;
      const history = Array.isArray(parsed.history) ? parsed.history.filter(
        (item) => item && typeof item.id === "string" && typeof item.at === "string" && (item.kind === "backup" || item.kind === "restore" || item.kind === "snapshot" || item.kind === "rollback") && (item.revision === null || typeof item.revision === "number")
      ).slice(0, 100).map((item) => ({
        id: item.id,
        at: item.at,
        kind: item.kind,
        revision: item.revision,
        ok: item.ok !== false,
        error: typeof item.error === "string" && item.error !== "" ? item.error : null
      })) : [];
      return {
        revision: typeof parsed.revision === "number" ? parsed.revision : 0,
        hasBaseline,
        remoteEmpty: remoteHead === null || remoteHead === void 0,
        // 本机最近一次成功同步的时间（备份、恢复或 join 都会写）。null 表示
        // 本机从未与仓库建立过同步关系——面板据此判断"定时备份为什么一直不跑"。
        lastSyncAt: typeof parsed.lastSyncAt === "string" && parsed.lastSyncAt !== "" ? parsed.lastSyncAt : null,
        pending: Array.isArray(parsed.pending) ? parsed.pending.filter((id) => typeof id === "string") : [],
        // 本地快照列表。读不出来时退回空数组而不是 null：面板要能区分
        // 「这台机器还没有快照」和「整个状态读不到」，后者由 hasBaseline === null 表达。
        snapshots: Array.isArray(parsed.snapshots) ? parsed.snapshots.filter((item) => item && typeof item.id === "string").map((item) => ({
          id: item.id,
          files: typeof item.files === "number" ? item.files : 0,
          revision: typeof item.revision === "number" ? item.revision : null,
          generatedAt: typeof item.generatedAt === "string" ? item.generatedAt : null
        })) : [],
        // 远端推送/恢复时间线。已按时间倒序、最多 20 条；客户端只渲染。
        history,
        // Host 此刻在做什么，与本组件无关。`running` 是「恢复还在跑吗」的权威答案，
        // 所以在恢复途中打开的面板会保持对话框。
        action: parsed.action && typeof parsed.action === "object" ? {
          id: typeof parsed.action.id === "string" ? parsed.action.id : null,
          running: parsed.action.running === true,
          // nonce 必须带出来。面板重挂之后（装包会 reload 本插件）它既没有
          // 请求在手，也没有别的办法认出「这条结果说的是我刚才那个动作」，
          // 全靠这个数。漏掉它，认领逻辑就永远拿到 null，等于没写。
          nonce: typeof parsed.action.nonce === "number" && Number.isFinite(parsed.action.nonce) ? parsed.action.nonce : null
        } : { id: null, running: false, nonce: null },
        error: typeof parsed.error === "string" ? parsed.error : null,
        // 排队等插件的配置。它是活数据：插件装上、重载一次，队列自己会排空，
        // 这个列表随之变空，提示也就消失了。以前面板显示的是一句启动时算好的
        // 字符串，插件装好之后它仍然挂在那里，只能靠重启应用让它消失。
        pendingSettings: Array.isArray(parsed.pendingSettings) ? parsed.pendingSettings.filter(
          (item) => item && typeof item.id === "string" && item.id !== ""
        ).map((item) => ({
          id: item.id,
          reason: typeof item.reason === "string" ? item.reason : null
        })) : [],
        // 本次启动的回写补写了几条。只报这个数；剩下的条目由上面那个列表自己说。
        pendingFlush: parsed.pendingFlush && typeof parsed.pendingFlush === "object" && typeof parsed.pendingFlush.applied === "number" ? {
          applied: parsed.pendingFlush.applied,
          // 时间戳决定它还能显示多久。缺了就当它是旧的，不显示。
          at: typeof parsed.pendingFlush.at === "number" && Number.isFinite(parsed.pendingFlush.at) ? parsed.pendingFlush.at : null
        } : null
      };
    } catch {
      return null;
    }
  };
  const readCredentialState = async () => {
    const remote = ctx.remote && ctx.remote.settings;
    if (!remote || typeof remote.describe !== "function") return null;
    try {
      const response = await remote.describe();
      if (!response || !response.ok || !response.value) return null;
      const namespaces = response.value.namespaces || [];
      const entry = namespaces.find(
        (ns) => ns && ns.ns === "settings-sync"
      );
      if (!entry) return null;
      const raw = entry.value && entry.value.credentialState;
      if (typeof raw !== "string" || raw === "") return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return null;
      const ready = parsed.ready;
      if (ready !== true && ready !== false && ready !== null)
        return null;
      const helpers = Array.isArray(parsed.helpers) ? parsed.helpers.filter((name) => typeof name === "string") : [];
      const checkedAt = typeof parsed.checkedAt === "number" ? parsed.checkedAt : 0;
      return { ready, helpers, checkedAt };
    } catch {
      return null;
    }
  };
  const readGitEnvironment = async () => {
    const remote = ctx.remote && ctx.remote.settings;
    if (!remote || typeof remote.describe !== "function") return null;
    try {
      const response = await remote.describe();
      if (!response || !response.ok || !response.value) return null;
      const namespaces = response.value.namespaces || [];
      const entry = namespaces.find(
        (ns) => ns && ns.ns === "settings-sync"
      );
      if (!entry) return null;
      const raw = entry.value && entry.value.gitEnvironment;
      if (typeof raw !== "string" || raw === "") return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return null;
      const asNullableText = (v) => typeof v === "string" && v !== "" ? v : null;
      return {
        configuredExecutable: asNullableText(parsed.configuredExecutable) || "",
        resolvedExecutable: asNullableText(parsed.resolvedExecutable),
        version: asNullableText(parsed.version),
        error: asNullableText(parsed.error)
      };
    } catch {
      return null;
    }
  };
  const readCommits = async () => {
    const remote = ctx.remote && ctx.remote.settings;
    if (!remote || typeof remote.describe !== "function") return null;
    try {
      const response = await remote.describe();
      if (!response || !response.ok || !response.value) return null;
      const namespaces = response.value.namespaces || [];
      const entry = namespaces.find(
        (ns) => ns && ns.ns === "settings-sync"
      );
      if (!entry) return null;
      const raw = entry.value && entry.value.commits;
      if (typeof raw !== "string" || raw === "") return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return null;
      const commits = Array.isArray(parsed.commits) ? parsed.commits.filter(
        (item) => item && typeof item === "object" && typeof item.sha === "string" && /^[0-9a-f]{4,64}$/i.test(item.sha)
      ).map((item) => ({
        sha: item.sha.toLowerCase(),
        at: typeof item.at === "string" ? item.at : "",
        kind: item.kind === "backup" || item.kind === "restore" ? item.kind : null,
        revision: typeof item.revision === "number" && Number.isInteger(item.revision) && item.revision >= 0 ? item.revision : null,
        subject: typeof item.subject === "string" ? item.subject : ""
      })) : [];
      return {
        commits,
        unconfigured: parsed.unconfigured === true,
        unsupported: parsed.unsupported === true,
        error: typeof parsed.error === "string" && parsed.error !== "" ? parsed.error : null,
        at: typeof parsed.at === "number" ? parsed.at : 0
      };
    } catch {
      return null;
    }
  };
  const readOpenLogsState = async () => {
    const remote = ctx.remote && ctx.remote.settings;
    if (!remote || typeof remote.describe !== "function") return null;
    try {
      const response = await remote.describe();
      if (!response || !response.ok || !response.value) return null;
      const namespaces = response.value.namespaces || [];
      const entry = namespaces.find(
        (ns) => ns && ns.ns === "settings-sync"
      );
      if (!entry) return null;
      const raw = entry.value && entry.value.openLogsState;
      if (typeof raw !== "string" || raw === "") return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return null;
      return {
        ok: parsed.ok === true,
        message: typeof parsed.message === "string" && parsed.message !== "" ? parsed.message : null,
        at: typeof parsed.at === "number" ? parsed.at : 0
      };
    } catch {
      return null;
    }
  };
  const pickDirectory = async () => {
    const picker = ctx.remote && ctx.remote.directoryPicker;
    if (!picker || typeof picker.pick !== "function")
      return { ok: false, error: "unavailable" };
    return picker.pick();
  };
  const getHome = async () => {
    const picker = ctx.remote && ctx.remote.directoryPicker;
    if (!picker || typeof picker.list !== "function") return "";
    try {
      const result = await picker.list("");
      const payload = result && typeof result === "object" && "ok" in result ? result.ok ? result.value : void 0 : result;
      if (payload && typeof payload === "object") {
        if (typeof payload.home === "string" && payload.home !== "")
          return payload.home;
        if (typeof payload.path === "string" && payload.path !== "")
          return payload.path;
      }
    } catch {
    }
    return "";
  };
  return {
    form,
    pickDirectory,
    getHome,
    readSyncResult,
    readSyncState,
    readSyncProgress,
    readCredentialState,
    readGitEnvironment,
    readOpenLogsState,
    readCommits
  };
}

// src/client/core/styles.js
var tabBar = {
  position: "sticky",
  top: 0,
  zIndex: 3,
  display: "flex",
  alignItems: "center",
  gap: "4px",
  marginBottom: "16px",
  padding: "6px 8px",
  // 整行铺一层与卡片同色的背景条，既挡住滚动内容又和下面的卡片协调，
  // 不会像 bg-layer-1 那样在面板里留下一个突兀的异色矩形。
  background: "var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-2))",
  borderBottom: "1px solid var(--dsw-alias-border-l3)",
  borderRadius: "0",
  flexWrap: "wrap"
};
var tabButton = (active) => ({
  padding: "8px 14px",
  fontSize: "13px",
  fontWeight: active ? 600 : 400,
  cursor: "pointer",
  color: active ? "var(--dsw-alias-label-primary)" : "var(--dsw-alias-label-secondary)",
  // 整行已有底色，按钮自身保持透明，选中项只靠底边的强调色区分。
  background: "transparent",
  border: "none",
  // 选中项靠这条底边与标签栏的分隔线连成一体，未选中项留空以免整行抖动。
  borderBottom: active ? "2px solid var(--dsw-alias-state-business-primary)" : "2px solid transparent",
  marginBottom: "-1px",
  whiteSpace: "nowrap"
});
var box = {
  background: "var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-2))",
  border: "1px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l3))",
  borderRadius: "var(--dsw-radius-lg, 8px)",
  padding: "18px 20px",
  marginBottom: "16px",
  // Host 的长消息必须能折在卡片里，而不是把卡片撑出面板、挤压标题行。
  boxSizing: "border-box",
  minWidth: 0,
  maxWidth: "100%"
};
var row = {
  display: "flex",
  flexDirection: "column",
  gap: "6px",
  marginBottom: "14px"
};
var labelText = {
  color: "var(--dsw-alias-label-primary)",
  fontSize: "13px",
  fontWeight: 600
};
var hintText = {
  color: "var(--dsw-alias-label-secondary)",
  fontSize: "12px",
  lineHeight: 1.5
};
var inputBase = {
  boxSizing: "border-box",
  width: "100%",
  padding: "8px 10px",
  fontSize: "13px",
  color: "var(--dsw-alias-label-primary)",
  background: "var(--dsw-alias-bg-layer-1)",
  border: "1px solid var(--dsw-alias-border-l3)",
  borderRadius: "var(--dsw-radius-sm, 6px)",
  outline: "none"
};
var monoInput = Object.assign({}, inputBase, {
  fontFamily: "var(--dsw-font-mono)"
});
var monoInputFlex = Object.assign({}, monoInput, {
  flex: "1 1 auto",
  minWidth: 0,
  width: "auto"
});
var buttonBase = {
  padding: "8px 14px",
  fontSize: "13px",
  cursor: "pointer",
  color: "var(--dsw-alias-label-primary)",
  background: "var(--dsw-alias-bg-layer-3)",
  border: "1px solid var(--dsw-alias-border-l4)",
  borderRadius: "var(--dsw-radius-sm, 6px)",
  // 绝不让「选择目录」折成两行，也绝不让 flexbox 压缩按钮本身。
  whiteSpace: "nowrap",
  flexShrink: 0,
  lineHeight: 1.4,
  minWidth: "92px"
};
var primaryButton = Object.assign({}, buttonBase, {
  color: "var(--dsw-alias-bg-layer-1)",
  background: "var(--dsw-alias-state-business-primary)",
  border: "1px solid var(--dsw-alias-state-business-primary)"
});
var toggleRow = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "12px",
  padding: "8px 0",
  borderBottom: "1px solid var(--dsw-alias-border-l2)"
};
var warnBox = {
  border: "1px solid var(--dsw-alias-state-error-primary)",
  borderRadius: "var(--dsw-radius-sm, 6px)",
  padding: "10px 12px",
  color: "var(--dsw-alias-label-primary)",
  fontSize: "12px",
  lineHeight: 1.6,
  // git config --global credential.helper manager 这类 shell 片段没有足够长的空格可折，
  // 所以允许在任意位置断行。
  overflowWrap: "anywhere",
  wordBreak: "break-word"
};
var infoBox = {
  border: "1px solid var(--dsw-alias-border-l3)",
  borderRadius: "var(--dsw-radius-sm, 6px)",
  padding: "10px 12px",
  color: "var(--dsw-alias-label-secondary)",
  fontSize: "12px",
  lineHeight: 1.6,
  overflowWrap: "anywhere",
  wordBreak: "break-word"
};
var migrationBox = {
  border: "1px solid var(--dsw-alias-state-business-primary)",
  borderRadius: "var(--dsw-radius-sm, 6px)",
  padding: "10px 12px",
  color: "var(--dsw-alias-label-primary)",
  fontSize: "12px",
  lineHeight: 1.6
};
var badge = {
  color: "var(--dsw-alias-state-business-primary)",
  fontSize: "12px",
  marginLeft: "auto"
};
var stickyFooter = Object.assign({}, box, {
  position: "sticky",
  bottom: 0,
  zIndex: 3,
  marginBottom: 0,
  paddingTop: "14px",
  borderTop: "1px solid var(--dsw-alias-border-l3)"
});
var actionRow = {
  display: "flex",
  alignItems: "center",
  gap: "10px",
  flexWrap: "wrap"
};
var conflictList = {
  display: "flex",
  flexDirection: "column",
  gap: "8px"
};
var conflictRow = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "12px",
  flexWrap: "wrap",
  padding: "8px 10px",
  background: "var(--dsw-alias-bg-layer-2)",
  border: "1px solid var(--dsw-alias-border-l3)",
  borderRadius: "var(--dsw-radius-sm, 6px)"
};
var conflictPath = {
  fontFamily: "var(--dsw-font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace)",
  fontSize: "12px",
  color: "var(--dsw-alias-label-primary)",
  overflowWrap: "anywhere",
  wordBreak: "break-word",
  minWidth: 0,
  flex: "1 1 220px"
};
var conflictDiff = {
  marginTop: "8px",
  // 冲突行是 flex 换行布局：差异必须独占一行，否则它会挤在路径和按钮中间。
  flex: "1 1 100%",
  maxHeight: "220px",
  overflow: "auto",
  background: "var(--dsw-alias-bg-layer-1, rgba(0, 0, 0, 0.06))",
  border: "1px solid var(--dsw-alias-border-l3)",
  borderRadius: "var(--dsw-radius-sm, 6px)",
  fontFamily: "var(--dsw-font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace)",
  fontSize: "12px",
  lineHeight: 1.5,
  padding: "8px 10px"
};
var conflictDiffHunk = {
  display: "flex",
  flexDirection: "column",
  marginBottom: "6px"
};
var conflictDiffLine = {
  display: "flex",
  gap: "8px",
  whiteSpace: "pre"
};
var conflictDiffMark = {
  flex: "0 0 12px",
  color: "var(--dsw-alias-label-secondary)",
  userSelect: "none"
};
var conflictDiffText = {
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
  minWidth: 0
};
var conflictDiffAdded = {
  color: "var(--dsw-alias-state-success-primary, #2f9e44)"
};
var conflictDiffRemoved = {
  color: "var(--dsw-alias-state-error-primary, #c92a2a)"
};
var snapshotRow = {
  display: "flex",
  alignItems: "center",
  gap: "12px",
  padding: "6px 0",
  borderBottom: "1px solid var(--dsw-alias-border-l2)"
};
var snapshotWhen = {
  fontSize: "13px",
  color: "var(--dsw-alias-label-primary)",
  whiteSpace: "nowrap"
};
var snapshotMeta = {
  fontSize: "12px",
  color: "var(--dsw-alias-label-secondary)",
  whiteSpace: "nowrap"
};
var snapshotSpacer = { flex: "1 1 auto" };
var snapshotList = {
  display: "flex",
  flexDirection: "column",
  gap: "0"
};
var sectionTitle = {
  margin: "0 0 6px",
  fontSize: "13px",
  fontWeight: 600,
  color: "var(--dsw-alias-label-primary)"
};
var envRow = {
  display: "flex",
  alignItems: "baseline",
  gap: "10px",
  fontSize: "12px",
  lineHeight: 1.6,
  marginBottom: "4px"
};
var envKey = {
  color: "var(--dsw-alias-label-secondary)",
  flexShrink: 0,
  minWidth: "72px"
};
var envValue = {
  color: "var(--dsw-alias-label-primary)",
  fontFamily: "var(--dsw-font-mono)",
  // 长绝对路径要折在卡片里，而不是把卡片撑宽。
  minWidth: 0,
  overflowWrap: "anywhere",
  wordBreak: "break-word"
};
var divider = {
  height: "1px",
  background: "var(--dsw-alias-border-l2)",
  margin: "14px 0"
};
var badgeOk = {
  color: "var(--dsw-alias-state-success-primary, var(--dsw-alias-state-business-primary))",
  fontSize: "12px",
  marginLeft: "auto"
};
var badgeError = {
  color: "var(--dsw-alias-state-error-primary)",
  fontSize: "12px",
  marginLeft: "auto"
};
var noteBox = (isError) => ({
  marginTop: "10px",
  padding: "8px 12px",
  borderRadius: "var(--dsw-radius-sm, 6px)",
  fontSize: "12px",
  lineHeight: 1.6,
  color: "var(--dsw-alias-label-primary)",
  background: isError ? "var(--dsw-alias-state-error-bg, rgba(214, 51, 51, 0.12))" : "var(--dsw-alias-bg-layer-3)",
  border: "1px solid " + (isError ? "var(--dsw-alias-state-error-primary)" : "var(--dsw-alias-border-l3)"),
  // Host 的长消息（stage、code 与详情挤在一行）必须折在面板里，
  // 而不是撑宽面板、挤压标题行。
  overflowWrap: "anywhere",
  wordBreak: "break-word"
});
var inlineRow = {
  display: "flex",
  alignItems: "center",
  gap: "10px",
  width: "100%"
};
var modalMask = {
  position: "fixed",
  inset: 0,
  zIndex: 2400,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "24px",
  background: "rgba(6, 8, 12, 0.55)",
  pointerEvents: "auto"
};
var modalCard = {
  width: "min(640px, 100%)",
  maxHeight: "82vh",
  overflow: "auto",
  padding: "22px 24px 18px",
  borderRadius: "14px",
  border: "1px solid var(--dsw-alias-border-secondary, rgba(255,255,255,0.14))",
  background: "var(--dsw-alias-bg-elevated, var(--dsw-alias-bg-layer-3))",
  color: "var(--dsw-alias-label-primary)",
  boxShadow: "0 24px 64px rgba(0,0,0,0.45)",
  lineHeight: 1.6,
  fontSize: "14px"
};
var modalTitle = {
  margin: "0 0 8px",
  fontSize: "15px",
  fontWeight: 600,
  color: "var(--dsw-alias-label-primary)"
};
var modalFooter = {
  display: "flex",
  alignItems: "center",
  gap: "10px",
  marginTop: "18px"
};

// src/client/components/modals/frame.js
var import_react2 = require("react");
var renderModal = (node) => {
  try {
    const dom = require("react-dom");
    if (dom && typeof dom.createPortal === "function" && typeof document !== "undefined" && document.body) {
      return dom.createPortal(node, document.body);
    }
  } catch {
  }
  return node;
};
function ModalFrame({
  title,
  hint,
  children,
  footer,
  dismissable,
  onDismiss,
  t
}) {
  (0, import_react2.useEffect)(() => {
    if (!dismissable) return void 0;
    const onKey = (event) => {
      if (event.key === "Escape") onDismiss();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [dismissable, onDismiss]);
  return renderModal(
    h(
      "div",
      {
        style: modalMask,
        role: "dialog",
        "aria-modal": "true",
        "aria-label": title,
        onMouseDown: dismissable ? (event) => {
          if (event.target === event.currentTarget) onDismiss();
        } : void 0
      },
      h(
        "div",
        { style: modalCard },
        h("div", { style: modalTitle }, title),
        hint === "" ? null : h("p", { style: { ...hintText, margin: "0 0 14px" } }, hint),
        children,
        h("div", { style: modalFooter }, footer)
      )
    )
  );
}

// src/client/components/modals/confirm-action.js
var KINDS = {
  backup: ["confirmBackupTitle", "confirmBackupHint", "confirmBackupBody", "confirmBackupOk"],
  restore: ["confirmRestoreTitle", "confirmRestoreHint", "confirmRestoreBody", "confirmRestoreOk"],
  snapshot: ["confirmSnapshotTitle", "confirmSnapshotHint", "confirmSnapshotBody", "confirmSnapshotOk"]
};
function ConfirmActionModal({ action, t, busy, onConfirm, onCancel }) {
  const keys = action === null ? void 0 : KINDS[action.kind];
  if (keys === void 0) return null;
  const [titleKey, hintKey, bodyKey, okKey] = keys;
  return h(ModalFrame, {
    t,
    title: t(titleKey),
    hint: t(hintKey),
    dismissable: !busy,
    onDismiss: onCancel,
    children: h(
      "div",
      { style: infoBox },
      h(
        "div",
        { style: { ...hintText, margin: 0 } },
        t(bodyKey)
      )
    ),
    footer: [
      h(
        "button",
        {
          key: "confirm",
          type: "button",
          style: primaryButton,
          disabled: busy,
          onClick: onConfirm
        },
        busy ? t("syncing") : t(okKey)
      ),
      h(
        "button",
        {
          key: "cancel",
          type: "button",
          style: buttonBase,
          disabled: busy,
          onClick: onCancel
        },
        t("confirmCancel")
      )
    ]
  });
}

// src/client/components/modals/restore-preview.js
function RestorePreviewModal({ plan, t, syncing, onConfirm, onCancel }) {
  return h(ModalFrame, {
    t,
    title: t("previewTitle"),
    hint: t("previewHint"),
    dismissable: !syncing,
    onDismiss: onCancel,
    children: h(
      "div",
      null,
      plan.writes.length > 0 ? h(
        "div",
        { style: { marginBottom: "12px" } },
        h(
          "div",
          {
            style: { ...hintText, margin: "0 0 6px", fontWeight: 600 }
          },
          t("previewWrites") + t("labelSep") + String(plan.writes.length)
        ),
        h(
          "div",
          { style: conflictList },
          plan.writes.map(
            (item) => h(
              "div",
              { key: "preview:" + item.path, style: conflictRow },
              h(
                "code",
                { style: conflictPath, title: item.path },
                item.path
              ),
              item.plugin !== "" ? h("span", { style: badge }, item.plugin) : null
            )
          )
        )
      ) : h(
        "p",
        { style: { ...hintText, margin: "0 0 12px" } },
        t("previewNoWrites")
      ),
      Array.isArray(plan.orphans) && plan.orphans.length > 0 ? h(
        "div",
        { style: { marginBottom: "12px" } },
        h(
          "div",
          {
            style: { ...hintText, margin: "0 0 6px", fontWeight: 600 }
          },
          t("previewOrphans") + t("labelSep") + String(plan.orphans.length)
        ),
        h(
          "p",
          { style: { ...hintText, margin: "0 0 6px" } },
          t("previewOrphansHint")
        ),
        h(
          "div",
          { style: conflictList },
          plan.orphans.map(
            (path) => h(
              "div",
              { key: "orphan:" + path, style: conflictRow },
              h("code", { style: conflictPath, title: path }, path)
            )
          )
        )
      ) : null,
      plan.installs.length > 0 ? h(
        "div",
        { style: { marginBottom: "12px" } },
        h(
          "div",
          {
            style: { ...hintText, margin: "0 0 6px", fontWeight: 600 }
          },
          t("previewInstalls")
        ),
        h(
          "div",
          null,
          plan.installs.map(
            (name) => h(
              "p",
              {
                key: "install:" + name,
                style: { ...hintText, margin: "0 0 6px" }
              },
              name
            )
          )
        )
      ) : null,
      plan.connections && plan.connections.count > 0 ? h(
        "div",
        { style: { marginBottom: "12px" } },
        h(
          "div",
          {
            style: { ...hintText, margin: "0 0 6px", fontWeight: 600 }
          },
          t("previewConnections") + t("labelSep") + String(plan.connections.count)
        ),
        plan.connections.withheld.length > 0 ? h(
          "div",
          null,
          h(
            "p",
            { style: { ...hintText, margin: "0 0 6px" } },
            t("previewConnectionsWithheldHint")
          ),
          plan.connections.withheld.map(
            (item) => h(
              "p",
              {
                key: "withheld:" + item.key,
                style: { ...hintText, margin: "0 0 6px" }
              },
              item.key + t("labelSep") + item.keys.join(", ")
            )
          )
        ) : null
      ) : null,
      plan.conflicts.length > 0 ? h(
        "p",
        { style: { ...hintText, margin: "0 0 12px", fontWeight: 600 } },
        t("previewHasConflicts")
      ) : null
    ),
    footer: [
      h(
        "button",
        {
          key: "confirm",
          type: "button",
          style: primaryButton,
          disabled: syncing,
          onClick: onConfirm
        },
        syncing ? t("syncing") : t("previewConfirm")
      ),
      h(
        "button",
        {
          key: "cancel",
          type: "button",
          style: buttonBase,
          disabled: syncing,
          onClick: onCancel
        },
        t("previewCancel")
      )
    ]
  });
}

// src/client/components/modals/divergence.js
function DivergenceModal({ divergence, t, busy, onResolve, onCancel }) {
  return h(ModalFrame, {
    t,
    title: t("divergenceTitle"),
    hint: t("divergenceHint"),
    dismissable: !busy,
    onDismiss: onCancel,
    children: h(
      "div",
      null,
      h(
        "div",
        { style: { ...hintText, margin: "0 0 10px" } },
        t("divergenceBody")
      ),
      divergence && divergence.remoteHead ? h(
        "div",
        { style: { ...hintText, margin: "0 0 12px" } },
        t("divergenceRemoteHead") + " " + String(divergence.remoteHead).slice(0, 12)
      ) : null,
      h(
        "div",
        { style: { ...hintText, margin: "0 0 6px", fontWeight: 600 } },
        t("divergenceLocalTitle")
      ),
      h(
        "div",
        { style: { ...hintText, margin: "0 0 12px" } },
        t("divergenceLocalBody")
      ),
      h(
        "div",
        { style: { ...hintText, margin: "0 0 6px", fontWeight: 600 } },
        t("divergenceCloudTitle")
      ),
      h(
        "div",
        { style: { ...hintText, margin: 0 } },
        t("divergenceCloudBody")
      )
    ),
    footer: [
      h(
        "button",
        {
          key: "local",
          type: "button",
          style: primaryButton,
          disabled: busy,
          onClick: () => onResolve("local")
        },
        busy ? t("syncing") : t("divergenceLocalAction")
      ),
      h(
        "button",
        {
          key: "cloud",
          type: "button",
          style: buttonBase,
          disabled: busy,
          onClick: () => onResolve("cloud")
        },
        t("divergenceCloudAction")
      ),
      h(
        "button",
        {
          key: "cancel",
          type: "button",
          style: buttonBase,
          disabled: busy,
          onClick: onCancel
        },
        t("divergenceCancel")
      )
    ]
  });
}

// src/client/data/format.js
var DEFAULT_MAX_SNAPSHOTS = 10;
var DEFAULT_ACTIVITY_LIMIT = 50;
var DEFAULT_MAX_TOTAL_MEGABYTES = 4;
var MIN_MAX_TOTAL_MEGABYTES = 1;
var MAX_MAX_TOTAL_MEGABYTES = 32;
var asText = (v) => typeof v === "string" ? v : "";
var redactText = (v) => asText(v).replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[REDACTED PRIVATE KEY]").replace(/\/\/[^\/@\s]+@/g, "//***@").replace(/(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]+/gi, "$1 ***").replace(/(token|password|secret|api[_-]?key|private[_-]?key|authorization)=[^\s&]+/gi, "$1=***").replace(/("(?:token|password|secret|api[_-]?key|private[_-]?key|authorization)"\s*:\s*)"(?:[^"\\]|\\.)*"/gi, '$1"***"').replace(/\b(token|password|secret|api[_-]?key|private[_-]?key|authorization|x-api-key)\b(\s*:\s*)(?!\/\/)[^\s,;"'}\]]+/gi, "$1$2***").slice(0, 500);
var asConflictPolicy = (v) => {
  const text = asText(v);
  if (text === "user") return "prompt";
  return text === "prompt" ? "prompt" : "local";
};
var formatStamp = (id) => {
  const text = asText(id);
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})(?:-(\d{3}))?Z$/.exec(
    text
  );
  if (!match) return text;
  const [, y, mo, d, hh, mi, ss, ms] = match;
  const date = new Date(
    Date.UTC(
      Number(y),
      Number(mo) - 1,
      Number(d),
      Number(hh),
      Number(mi),
      Number(ss),
      ms ? Number(ms) : 0
    )
  );
  if (Number.isNaN(date.getTime())) return text;
  const pad = (n) => String(n).padStart(2, "0");
  return date.getFullYear() + "/" + (date.getMonth() + 1) + "/" + date.getDate() + " " + pad(date.getHours()) + ":" + pad(date.getMinutes()) + ":" + pad(date.getSeconds());
};
var asInterval = (v) => AUTO_BACKUP_VALUES.indexOf(v) >= 0 ? v : 0;
var asCount = (v, fallback) => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n)) return fallback;
  return Math.min(100, Math.max(5, Math.trunc(n)));
};
var asMegabytes = (v, fallback = DEFAULT_MAX_TOTAL_MEGABYTES) => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n)) return fallback;
  return Math.min(MAX_MAX_TOTAL_MEGABYTES, Math.max(MIN_MAX_TOTAL_MEGABYTES, Math.trunc(n)));
};
var describeProgress = (progress, t) => {
  const total = typeof progress.total === "number" ? progress.total : 0;
  const done = typeof progress.done === "number" ? progress.done : 0;
  const current = asText(progress.current);
  const counts = () => total <= 0 ? "" : " " + t("progressCounts").replace("{done}", String(done)).replace("{total}", String(total));
  if (progress.phase === "fetching") return t("progressFetching");
  if (progress.phase === "installing") {
    if (total <= 0) return t("progressInstallingUnknown");
    return (current === "" ? t("progressInstalling") : t("progressInstallingNamed").replace("{name}", current)) + " " + t("progressCounts").replace("{done}", String(done)).replace("{total}", String(total));
  }
  if (progress.phase === "applying") {
    if (total <= 0) return t("progressApplying");
    return t("progressApplying") + counts();
  }
  if (progress.phase === "snapshot-reading")
    return t("progressReadingSnapshot");
  if (progress.phase === "enabling") {
    if (total <= 0) return t("progressEnabling");
    return t("progressEnablingNamed").replace(
      "{name}",
      current === "" ? t("progressEnabling") : current
    ) + " " + t("progressCounts").replace("{done}", String(done)).replace("{total}", String(total));
  }
  if (progress.phase === "settling")
    return t("progressSettling").replace("{s}", String(Math.max(0, done)));
  if (progress.phase === "writing") {
    if (total <= 0) return t("progressWriting");
    return t("progressWriting") + counts();
  }
  if (typeof progress.phase === "string" && progress.phase !== "done")
    return t("progressWorking");
  return "";
};
var HOST_ERROR_HINTS = [
  ["[setup] NOT_CONFIGURED", "errSetup"],
  ["[git] CREDENTIAL_HELPER_MISSING", "errCredentialHelper"],
  ["[git] INVALID_REPO", "errInvalidRepo"],
  ["[git] EXECUTABLE_NOT_FOUND", "errGitMissing"],
  ["[git] GIT_TIMEOUT", "errGitTimeout"],
  ["[state] WORKSPACE_FORBIDDEN", "errWorkspaceForbidden"],
  ["[state] INVALID_WORKSPACE", "errInvalidWorkspace"],
  ["[restore] REMOTE_EMPTY", "errRemoteEmpty"],
  ["[resolve] UNRESOLVED_CONFLICT", "errConflict"],
  ["[restore] APPLY_FAILED", "errApplyFailed"],
  ["[backup] HEAD_CHANGED", "errHeadChanged"],
  // 采集侧的额度是硬闸：超了就整次失败，一个字节都没写。这条必须给用户
  // 可执行的下一步（调大上限或删文件），否则他只看到一串字节数。
  // 采集层报 [data]，跨类别汇总超限则由 manifest 校验报 [manifest]，两处同一句文案。
  ["[data] TOO_LARGE", "errDataTooLarge"],
  ["[manifest] TOO_LARGE", "errDataTooLarge"],
  // 兜底：备份已经在历史分叉处停下来问用户了，所以这一条只会在用户明确选了
  // "用本机覆盖"之后远端又被动过时出现。前缀 GIT_FAILED 覆盖了太多情况
  // （超时、权限、网络），所以它必须额外带一个 `contains` 才匹配。
  ["[git] GIT_FAILED", "errNonFastForward", "non-fast-forward"]
];
function explainHostError(message, t) {
  const text = redactText(message);
  for (const [needle, key, contains] of HOST_ERROR_HINTS) {
    if (text.indexOf(needle) !== 0) continue;
    if (typeof contains === "string" && text.indexOf(contains) === -1) continue;
    const rest = text.slice(needle.length).replace(/^:\s*/, "").trim();
    return rest === "" ? t(key) : t(key) + " \u2014 " + rest;
  }
  return text;
}
var INSTALL_REASON_RULES = [
  ["unsupported install spec:", "reasonNotFixedVersion"],
  ["installed by the DSH installation; nothing to install", "reasonBundled"],
  ["this Host cannot install packages", "reasonCannotInstall"],
  ["install refused", "reasonInstallRefused"],
  ["install reported failure", "reasonInstallRefused"],
  ["plugin is not installed on this machine", "reasonNotInstalledHere"],
  ["enabling timed out", "reasonEnableTimeout"],
  ["install spec is missing", "reasonUnknownSource"]
];
function explainInstallReason(reason, t, { detail = true } = {}) {
  const text = redactText(reason);
  if (text === "") return "";
  for (const [prefix, key] of INSTALL_REASON_RULES) {
    if (text.indexOf(prefix) !== 0) continue;
    if (!detail) return t(key);
    const rest = text.slice(prefix.length).replace(/^:\\s*/, "").trim();
    return rest === "" ? t(key) : t(key) + " \u2014 " + rest;
  }
  return text;
}
var STATUS_LABELS = {
  "backed-up": "syncBackedUp",
  "no-changes": "syncNoChanges",
  // 定时恢复发现远端 HEAD 与本机记录一致：没有新东西可恢复，什么都没跑。
  // 与 no-changes 分开说，是因为它根本没做规划，不是"算完发现没差异"。
  "up-to-date": "syncUpToDate",
  "needs-choice": "syncNeedsChoice",
  "needs-divergence-choice": "divergenceNeeded",
  restored: "syncRestored",
  joined: "syncJoined",
  "adopted-local": "syncAdoptedLocal",
  "adopted-cloud": "syncAdoptedCloud",
  "rolled-back": "syncRolledBack",
  snapshotted: "syncSnapshotted",
  "restored-snapshot": "syncSnapshotRestored",
  // 回滚跑完了，但本机设置本来就和快照一致。报"已回滚"会让用户以为改动
  // 发生过了，实际上一个字都没写。
  "snapshot-unchanged": "syncSnapshotUnchanged",
  // 快照里的插件本机没装，配置排队等它装上。与"本来就一致"必须分开：前者
  // 用户装完插件重启才生效，后者什么都不用做。
  "snapshot-queued": "syncSnapshotQueued",
  // 只装包的恢复：没有任何文件变化，但确实下载了东西，所以不算「无变化」。
  installed: "syncInstalledPackages",
  // 用户主动丢掉一条排队设置。它不是失败，也不是"应用了"——队列里少了一条而已。
  "pending-discarded": "syncPendingDiscarded",
  // 关掉冲突弹窗 = 放弃这次恢复。Host 记了一条失败历史，状态回到空闲。
  "restore-cancelled": "restoreCancelled",
  // 打开日志目录只是把文件夹交给系统文件管理器，不改变同步状态。
  "logs-opened": "logsOpened"
};
function statusLabel(code, t) {
  const key = STATUS_LABELS[code];
  return key ? t(key) : "";
}
function draftFrom(snap) {
  const value = snap && snap.value && typeof snap.value === "object" ? snap.value : {};
  const rawFeatures = value.features && typeof value.features === "object" ? value.features : {};
  const features = {};
  for (const key of Object.keys(DEFAULT_FEATURES)) {
    features[key] = typeof rawFeatures[key] === "boolean" ? rawFeatures[key] : DEFAULT_FEATURES[key];
  }
  return {
    workspacePath: asText(value.workspacePath),
    repo: asText(value.repo),
    branch: asText(value.branch) || "main",
    enabledStateConflictPolicy: asConflictPolicy(value.enabledStateConflictPolicy),
    autoBackupInterval: asInterval(value.autoBackupInterval),
    autoRestoreInterval: asInterval(value.autoRestoreInterval),
    gitExecutable: asText(value.gitExecutable),
    maxSnapshots: asCount(value.maxSnapshots, DEFAULT_MAX_SNAPSHOTS),
    activityLimit: asCount(value.activityLimit, DEFAULT_ACTIVITY_LIMIT),
    maxTotalMegabytes: asMegabytes(value.maxTotalMegabytes),
    pluginDataPaths: asText(value.pluginDataPaths),
    // 默认开启：老配置里没有这个字段，缺省就是 true。
    errorLogEnabled: value.errorLogEnabled !== false,
    features
  };
}
function currentFieldsFrom(snap) {
  const value = snap && snap.value && typeof snap.value === "object" ? snap.value : {};
  return {
    workspacePath: asText(value.workspacePath),
    repo: asText(value.repo),
    branch: asText(value.branch) || "main",
    enabledStateConflictPolicy: asConflictPolicy(value.enabledStateConflictPolicy),
    autoBackupInterval: asInterval(value.autoBackupInterval),
    autoRestoreInterval: asInterval(value.autoRestoreInterval),
    gitExecutable: asText(value.gitExecutable),
    maxSnapshots: asCount(value.maxSnapshots, DEFAULT_MAX_SNAPSHOTS),
    activityLimit: asCount(value.activityLimit, DEFAULT_ACTIVITY_LIMIT),
    maxTotalMegabytes: asMegabytes(value.maxTotalMegabytes),
    pluginDataPaths: asText(value.pluginDataPaths),
    errorLogEnabled: value.errorLogEnabled !== false
  };
}

// src/client/components/modals/snapshot-rollback.js
function SnapshotRollbackModal({ snapshot, t, busy, onConfirm, onCancel }) {
  return h(ModalFrame, {
    t,
    title: t("snapshotConfirmTitle"),
    hint: t("snapshotConfirmHint"),
    dismissable: !busy,
    onDismiss: onCancel,
    children: h(
      "div",
      { style: infoBox },
      h(
        "div",
        { style: { ...hintText, margin: "0 0 6px", fontWeight: 600 } },
        t("snapshotConfirmBody")
      ),
      h(
        "div",
        { style: { ...hintText, margin: "0 0 6px" } },
        formatStamp(snapshot.id)
      ),
      h(
        "div",
        // 把规模摆在确认按钮旁边：文件数是"这次会动多少东西"的唯一线索，
        // 而它恰好是误点之后最想反悔时才会去找的数字。
        { style: { ...hintText, margin: 0 } },
        t("snapshotConfirmFiles").replace("{n}", String(snapshot.files)) + (snapshot.revision === null ? "" : " \xB7 r" + snapshot.revision)
      )
    ),
    footer: [
      h(
        "button",
        {
          key: "confirm",
          type: "button",
          style: primaryButton,
          disabled: busy,
          onClick: onConfirm
        },
        busy ? t("syncing") : t("snapshotConfirmOk")
      ),
      h(
        "button",
        {
          key: "cancel",
          type: "button",
          style: buttonBase,
          disabled: busy,
          onClick: onCancel
        },
        t("snapshotConfirmCancel")
      )
    ]
  });
}

// src/client/components/modals/commit-restore.js
function CommitRestoreModal({ commit, t, busy, onConfirm, onCancel }) {
  return h(ModalFrame, {
    t,
    title: t("commitRestoreTitle"),
    hint: t("commitRestoreHint"),
    dismissable: !busy,
    onDismiss: onCancel,
    children: h(
      "div",
      { style: infoBox },
      h(
        "div",
        { style: { ...hintText, margin: "0 0 6px", fontWeight: 600 } },
        t("commitRestoreBody")
      ),
      h(
        "div",
        { style: { ...hintText, margin: "0 0 6px" } },
        (commit.at === "" ? commit.sha.slice(0, 7) : new Date(commit.at).toLocaleString()) + " \xB7 " + commit.sha.slice(0, 7)
      ),
      h(
        "div",
        { style: { ...hintText, margin: "0 0 6px" } },
        (commit.kind === null ? t("historyUnlabeled") : t(commit.kind === "backup" ? "historyBackup" : "historyRestore")) + (commit.revision === null ? "" : " \xB7 r" + commit.revision)
      ),
      h(
        "div",
        { style: { ...hintText, margin: 0 } },
        t("commitRestoreScope")
      )
    ),
    footer: [
      h(
        "button",
        {
          key: "confirm",
          type: "button",
          style: primaryButton,
          disabled: busy,
          onClick: onConfirm
        },
        busy ? t("syncing") : t("commitRestoreOk")
      ),
      h(
        "button",
        {
          key: "cancel",
          type: "button",
          style: buttonBase,
          disabled: busy,
          onClick: onCancel
        },
        t("commitRestoreCancel")
      )
    ]
  });
}

// src/client/components/modals/interrupted-restore.js
function InterruptedRestoreModal({ ids, t, busy, onRollback, onDismiss }) {
  return h(ModalFrame, {
    t,
    title: t("restoreInterruptedTitle"),
    hint: t("restoreInterruptedHint"),
    dismissable: !busy,
    onDismiss,
    children: h(
      "div",
      null,
      ids.map(
        (id) => h(
          "p",
          {
            key: "interrupted:" + id,
            style: { ...hintText, margin: "0 0 6px" }
          },
          id
        )
      )
    ),
    footer: [
      h(
        "button",
        {
          key: "rollback",
          type: "button",
          style: primaryButton,
          disabled: busy,
          onClick: () => onRollback(ids[0])
        },
        busy ? t("syncing") : t("rollbackAction")
      ),
      h(
        "button",
        {
          key: "later",
          type: "button",
          style: buttonBase,
          disabled: busy,
          onClick: onDismiss
        },
        t("previewCancel")
      )
    ]
  });
}

// src/client/components/modals/restore-progress.js
var import_react3 = require("react");
function RestoreProgressModal({ t, line, rollback }) {
  const [elapsed, setElapsed] = (0, import_react3.useState)(0);
  (0, import_react3.useEffect)(() => {
    const startedAt = Date.now();
    setElapsed(0);
    const timer = setInterval(() => {
      setElapsed(Math.floor((Date.now() - startedAt) / 1e3));
    }, 1e3);
    return () => clearInterval(timer);
  }, []);
  const stamp = elapsed < 60 ? t("restoreElapsedSeconds").replace("{s}", String(elapsed)) : t("restoreElapsedMinutes").replace("{m}", String(Math.floor(elapsed / 60))).replace("{s}", String(elapsed % 60));
  return h(ModalFrame, {
    t,
    title: rollback ? t("restoreRollbackTitle") : t("restoreRunningTitle"),
    hint: rollback ? t("restoreRollbackHint") : t("restoreRunningHint"),
    dismissable: false,
    onDismiss: () => {
    },
    children: h(
      "div",
      { style: infoBox, role: "status", "aria-live": "polite" },
      h(
        "div",
        { style: { ...hintText, margin: 0, fontWeight: 600 } },
        line === "" ? t("syncing") : line
      ),
      h(
        "div",
        { style: { ...hintText, margin: "6px 0 0" } },
        t("restoreElapsedLabel").replace("{time}", stamp)
      )
    ),
    footer: []
  });
}

// src/client/components/tabs/accounting.js
function count(report) {
  return report.configs + report.enabled + (report.cleared ?? 0) + report.removed.length + report.failures.length;
}
function AccountingBox({ report, t }) {
  if (report === null || report === void 0) return null;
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
      t("accountingUnchanged").replace("{n}", String(report.unchanged))
    );
  }
  if (report.removed.length > 0) {
    lines.push(
      t("accountingRemoved").replace("{n}", String(report.removed.length))
    );
  }
  return h(
    "div",
    { style: infoBox, role: "status" },
    h("div", { style: sectionTitle }, t("accountingTitle")),
    lines.map(
      (line) => h("p", { key: line, style: { ...hintText, margin: "0 0 6px" } }, line)
    ),
    // 卸掉的包必须点名：它们是快照之后才装上去的，用户得知道少了什么。
    report.removed.length > 0 ? h(
      "p",
      { style: { ...hintText, margin: "0 0 6px" } },
      report.removed.join(t("labelSep"))
    ) : null,
    report.failures.length > 0 ? h(
      "div",
      { style: { marginTop: "6px" } },
      h("div", { style: sectionTitle }, t("accountingFailuresTitle")),
      report.failures.map(
        (item) => h(
          "p",
          { key: "f:" + item, style: { ...hintText, margin: "0 0 6px" } },
          item
        )
      )
    ) : null
  );
}

// src/client/components/tabs/restart-hint.js
function RestartHint({ show, hintKey, t }) {
  if (!show) return null;
  return h(
    "div",
    { style: infoBox, role: "status" },
    h("div", { style: sectionTitle }, t("reloadTitle")),
    h(
      "p",
      { style: { ...hintText, margin: "0 0 8px" } },
      t(hintKey === void 0 ? "reloadHint" : hintKey)
    )
  );
}

// src/client/components/tabs/skipped.js
function SkippedBox({ title, items, hint, t }) {
  if (!Array.isArray(items) || items.length === 0) return null;
  return h(
    "div",
    { style: infoBox, role: "status" },
    h("div", { style: sectionTitle }, title),
    items.map(
      (item) => h(
        "p",
        {
          key: title + ":" + item.name,
          style: { ...hintText, margin: "0 0 6px" }
        },
        item.name + t("labelSep") + item.reason
      )
    ),
    hint ? h("div", { style: { marginTop: "6px" } }, hint) : null
  );
}

// src/client/components/modals/action-result.js
function installReportNode(installs, t) {
  if (!installs) return null;
  const empty = installs.installed.length === 0 && installs.failed.length === 0 && installs.skipped.length === 0 && installs.pendingBuilds.length === 0 && installs.drift.length === 0;
  return h(
    "div",
    null,
    h("div", { style: sectionTitle }, t("installTitle")),
    empty ? h("p", { style: { ...hintText, margin: "0" } }, t("installNone")) : h(
      "div",
      null,
      installs.installed.length > 0 ? h(
        "p",
        { style: { ...hintText, margin: "0 0 8px" } },
        t("installInstalled") + t("labelSep") + installs.installed.join(t("listSep"))
      ) : null,
      installs.failed.map(
        (item) => h(
          "p",
          {
            key: "failed:" + item.name,
            style: { ...hintText, margin: "0 0 8px" }
          },
          t("installFailed") + t("labelSep") + item.name + " \u2014 " + explainInstallReason(item.reason, t)
        )
      ),
      installs.skipped.map(
        (item) => h(
          "p",
          {
            key: "skipped:" + item.name,
            style: { ...hintText, margin: "0 0 8px" }
          },
          t("installSkipped") + t("labelSep") + item.name + " \u2014 " + explainInstallReason(item.reason, t, { detail: false })
        )
      ),
      installs.skipped.length > 0 ? h(
        "div",
        { style: infoBox, role: "status" },
        h("div", null, t("installSkippedHint"))
      ) : null,
      installs.drift.length > 0 ? h(
        "div",
        { style: infoBox, role: "status" },
        h(
          "div",
          null,
          t("installDrift") + t("labelSep") + installs.drift.map(
            (item) => item.name + " " + item.local + " \u2192 " + item.remote
          ).join(t("listSep"))
        ),
        h(
          "div",
          { style: { marginTop: "6px" } },
          t("installDriftHint")
        )
      ) : null,
      installs.pendingBuilds.length > 0 ? h(
        "div",
        { style: infoBox, role: "status" },
        h(
          "div",
          null,
          t("installPending") + t("labelSep") + installs.pendingBuilds.join(t("listSep"))
        ),
        h(
          "div",
          { style: { marginTop: "6px" } },
          t("installPendingHint")
        )
      ) : null
    )
  );
}
function syncGapsNode(syncGaps, t) {
  if (!Array.isArray(syncGaps) || syncGaps.length === 0) return null;
  return h(
    "div",
    { style: infoBox, role: "status" },
    h("div", { style: sectionTitle }, t("syncGapsTitle")),
    syncGaps.map(
      (gap) => h(
        "p",
        {
          key: "gap:" + gap.name,
          style: { ...hintText, margin: "0 0 6px" }
        },
        gap.name + t("labelSep") + t("syncGapsKeys") + " " + (gap.keys.length > 0 ? gap.keys.join(t("listSep")) : "\u2014")
      )
    ),
    h("div", { style: { marginTop: "6px" } }, t("syncGapsHint"))
  );
}
function ActionResultModal({ result, panel, t, onClose }) {
  const {
    installs,
    orphansRestored,
    settingsSkipped,
    syncGaps,
    enableSkipped,
    rollbackReport,
    settingsRestartRequired,
    connectionsReport,
    restartNeeded,
    syncing
  } = panel;
  const connectionsLine = () => {
    if (!connectionsReport || !(connectionsReport.applied > 0)) return null;
    const applied = t("connectionsApplied").replace(
      "{n}",
      String(connectionsReport.applied)
    );
    const skipped = typeof connectionsReport.skipped === "number" && connectionsReport.skipped > 0 ? t("connectionsSkipped").replace(
      "{n}",
      String(connectionsReport.skipped)
    ) : "";
    return applied + skipped;
  };
  const hasDetails = installs !== null || settingsSkipped !== null || syncGaps !== null || enableSkipped !== null || rollbackReport !== null || connectionsLine() !== null || typeof orphansRestored === "number" && orphansRestored > 0 || restartNeeded === true || settingsRestartRequired === true;
  return h(ModalFrame, {
    t,
    title: t("resultTitle"),
    hint: result.summary || "",
    dismissable: !syncing,
    onDismiss: onClose,
    children: h(
      "div",
      null,
      hasDetails ? h(
        "div",
        null,
        h(AccountingBox, { report: rollbackReport, t }),
        installReportNode(installs, t),
        typeof orphansRestored === "number" && orphansRestored > 0 ? h(
          "div",
          { style: infoBox, role: "status" },
          t("orphansRestored").replace("{n}", String(orphansRestored))
        ) : null,
        h(SkippedBox, {
          t,
          title: t("settingsSkippedTitle"),
          items: settingsSkipped,
          hint: t(
            settingsRestartRequired ? "settingsSkippedRestartHint" : "settingsSkippedHint"
          )
        }),
        syncGapsNode(syncGaps, t),
        h(SkippedBox, {
          t,
          title: t("enableSkippedTitle"),
          items: enableSkipped,
          hint: t("enableSkippedHint")
        }),
        connectionsLine() !== null ? h("div", { style: infoBox, role: "status" }, connectionsLine()) : null,
        // 刚写完文件、运行中的插件还是旧的。新装的包要等重启才加载那一条
        // 由上面的 SkippedBox 用 settingsSkippedRestartHint 说，不在这里重复。
        h(RestartHint, { t, show: restartNeeded === true })
      ) : null
    ),
    footer: [
      h(
        "button",
        {
          key: "close",
          type: "button",
          style: buttonBase,
          disabled: syncing,
          onClick: onClose
        },
        t("modalClose")
      )
    ]
  });
}

// src/client/components/modals/conflicts.js
var CONFLICT_PAGE_SIZE = 5;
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
      t("conflictDiffSummary").replace("{added}", String(detail.added)).replace("{removed}", String(detail.removed))
    ),
    detail.hunks.map(
      (hunk, hunkIndex) => h(
        "div",
        { key: `hunk-${hunkIndex}`, style: conflictDiffHunk },
        hunk.lines.map(
          (line, lineIndex) => h(
            "div",
            { key: `line-${lineIndex}`, style: conflictDiffLine },
            h("span", { style: conflictDiffMark }, line.op),
            h(
              "span",
              {
                style: line.op === "+" ? { ...conflictDiffText, ...conflictDiffAdded } : line.op === "-" ? { ...conflictDiffText, ...conflictDiffRemoved } : conflictDiffText
              },
              line.text
            )
          )
        )
      )
    ),
    detail.truncated ? h(
      "div",
      { style: { ...hintText, marginTop: "6px" } },
      t("conflictDiffTruncated")
    ) : null
  );
}
function ConflictModal({ panel, t, onClose }) {
  const {
    conflicts,
    conflictDetails,
    choices,
    chooseSide,
    fillEveryConflict,
    applyChoices,
    syncing
  } = panel;
  const [page, setPage] = useState(0);
  const detailByPath = /* @__PURE__ */ new Map();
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
            onClick: () => fillEveryConflict("cloud")
          },
          t("conflictAllCloud")
        ),
        h(
          "button",
          {
            type: "button",
            style: buttonBase,
            disabled: syncing,
            onClick: () => fillEveryConflict("local")
          },
          t("conflictAllLocal")
        )
      ),
      h(
        "div",
        { style: conflictList },
        visible.map(
          (path) => h(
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
                  style: choices[path] === "cloud" ? primaryButton : buttonBase,
                  disabled: syncing,
                  onClick: () => chooseSide(path, "cloud")
                },
                t("conflictUseCloud")
              ),
              h(
                "button",
                {
                  type: "button",
                  style: choices[path] === "local" ? primaryButton : buttonBase,
                  disabled: syncing,
                  onClick: () => chooseSide(path, "local")
                },
                t("conflictUseLocal")
              )
            )
          )
        )
      ),
      pages > 1 ? h(
        "div",
        { style: { ...actionRow, marginTop: "12px", justifyContent: "space-between" } },
        h(
          "button",
          {
            type: "button",
            style: buttonBase,
            disabled: syncing || current === 0,
            onClick: () => setPage((p) => Math.max(0, p - 1))
          },
          t("conflictPrev")
        ),
        h(
          "span",
          { style: hintText },
          t("conflictPage").replace("{page}", String(current + 1)).replace("{pages}", String(pages)).replace("{total}", String(list.length))
        ),
        h(
          "button",
          {
            type: "button",
            style: buttonBase,
            disabled: syncing || current === pages - 1,
            onClick: () => setPage((p) => Math.min(pages - 1, p + 1))
          },
          t("conflictNext")
        )
      ) : null
    ),
    footer: h(
      "button",
      {
        type: "button",
        style: primaryButton,
        disabled: syncing,
        onClick: applyChoices
      },
      syncing ? t("applyingChoices") : t("conflictApply")
    )
  });
}

// src/client/data/use-panel.js
var import_react4 = require("react");
function usePanel({
  form,
  pickDirectory,
  getHome,
  readSyncResult,
  readSyncState,
  readSyncProgress,
  readCredentialState,
  readGitEnvironment,
  readOpenLogsState,
  readCommits,
  t
}) {
  const [snap, setSnap] = (0, import_react4.useState)(() => form.getSnapshot());
  const [drafts, setDrafts] = (0, import_react4.useState)(() => draftFrom(form.getSnapshot()));
  const [note, setNote] = (0, import_react4.useState)("");
  const [noteKind, setNoteKind] = (0, import_react4.useState)("info");
  const announce = (text, kind) => {
    setNote(text);
    setNoteKind(kind || "info");
  };
  const [defaultPath, setDefaultPath] = (0, import_react4.useState)("");
  const [migrating, setMigrating] = (0, import_react4.useState)(false);
  const [pendingPath, setPendingPath] = (0, import_react4.useState)(null);
  const [saving, setSaving] = (0, import_react4.useState)(false);
  const [syncing, setSyncing] = (0, import_react4.useState)(false);
  const [credential, setCredential] = (0, import_react4.useState)(null);
  const [gitEnv, setGitEnv] = (0, import_react4.useState)(null);
  const [syncState, setSyncState] = (0, import_react4.useState)(null);
  const [commits, setCommits] = (0, import_react4.useState)(null);
  const [commitConfirm, setCommitConfirm] = (0, import_react4.useState)(null);
  const [conflicts, setConflicts] = (0, import_react4.useState)(null);
  const [conflictDetails, setConflictDetails] = (0, import_react4.useState)(null);
  const conflictsRef = (0, import_react4.useRef)(null);
  conflictsRef.current = conflicts;
  const autoConflictKeyRef = (0, import_react4.useRef)(null);
  const [installs, setInstalls] = (0, import_react4.useState)(null);
  const [orphansRestored, setOrphansRestored] = (0, import_react4.useState)(null);
  const [settingsSkipped, setSettingsSkipped] = (0, import_react4.useState)(null);
  const [syncGaps, setSyncGaps] = (0, import_react4.useState)(null);
  const [enableSkipped, setEnableSkipped] = (0, import_react4.useState)(null);
  const [rollbackReport, setRollbackReport] = (0, import_react4.useState)(null);
  const [settingsRestartRequired, setSettingsRestartRequired] = (0, import_react4.useState)(false);
  const [connectionsReport, setConnectionsReport] = (0, import_react4.useState)(null);
  const [progress, setProgress] = (0, import_react4.useState)(null);
  const [preview, setPreview] = (0, import_react4.useState)(null);
  const [divergence, setDivergence] = (0, import_react4.useState)(null);
  const [snapshotConfirm, setSnapshotConfirm] = (0, import_react4.useState)(null);
  const [actionConfirm, setActionConfirm] = (0, import_react4.useState)(null);
  const [restartNeeded, setRestartNeeded] = (0, import_react4.useState)(false);
  const [runningAction, setRunningAction] = (0, import_react4.useState)(null);
  const [resultDialog, setResultDialog] = (0, import_react4.useState)(null);
  const [interruptedDismissed, setInterruptedDismissed] = (0, import_react4.useState)(false);
  const [tab, setTab] = (0, import_react4.useState)("home");
  const interrupted = syncState && Array.isArray(syncState.pending) && syncState.pending.length > 0 ? syncState.pending : null;
  const hostAction = syncState && syncState.action ? syncState.action : null;
  const RESTORE_ACTIONS = ["restore", "restore-snapshot"];
  const restoreRunning = RESTORE_ACTIONS.includes(runningAction) || hostAction !== null && hostAction.running === true && RESTORE_ACTIONS.includes(hostAction.id);
  const restoreDialogIsRollback = runningAction === "restore-snapshot" || runningAction === null && hostAction !== null && hostAction.id === "restore-snapshot";
  const restoreDialogOpen = restoreRunning && (syncing || hostAction !== null && hostAction.running === true);
  (0, import_react4.useEffect)(() => {
    if (interrupted === null && interruptedDismissed)
      setInterruptedDismissed(false);
  }, [interrupted, interruptedDismissed]);
  const [choices, setChoices] = (0, import_react4.useState)({});
  const settleTimer = (0, import_react4.useRef)(null);
  const syncTimer = (0, import_react4.useRef)(null);
  const syncPollTimer = (0, import_react4.useRef)(null);
  (0, import_react4.useEffect)(
    () => form.subscribe(() => setSnap(form.getSnapshot())),
    [form]
  );
  (0, import_react4.useEffect)(() => {
    let alive = true;
    if (!readCredentialState) return void 0;
    Promise.resolve(readCredentialState()).then(
      (state) => {
        if (!alive || state === null || state === void 0) return;
        setCredential(state);
      },
      () => {
      }
    );
    return () => {
      alive = false;
    };
  }, [readCredentialState, snap.revision]);
  (0, import_react4.useEffect)(() => {
    let alive = true;
    if (!readSyncState) return void 0;
    const read = () => {
      Promise.resolve(readSyncState()).then(
        (state) => {
          if (!alive || state === null || state === void 0) return;
          setSyncState(state);
          const incoming = state.autoConflicts;
          if (incoming === void 0 || incoming === null) return;
          if (Array.isArray(incoming.conflicts) === false || incoming.conflicts.length === 0) return;
          if (conflictsRef.current !== null) return;
          const key = `${incoming.revision ?? "?"}:${incoming.conflicts.join("\0")}`;
          if (autoConflictKeyRef.current === key) return;
          autoConflictKeyRef.current = key;
          setConflicts(incoming.conflicts);
          setConflictDetails(Array.isArray(incoming.conflictDetails) ? incoming.conflictDetails : null);
          setChoices({});
        },
        () => {
        }
      );
    };
    read();
    const timer = setInterval(read, 2500);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [readSyncState, snap.revision]);
  (0, import_react4.useEffect)(() => {
    let alive = true;
    if (!readGitEnvironment) return void 0;
    Promise.resolve(readGitEnvironment()).then(
      (state) => {
        if (!alive || state === null || state === void 0) return;
        setGitEnv(state);
      },
      () => {
      }
    );
    return () => {
      alive = false;
    };
  }, [readGitEnvironment, snap.revision]);
  (0, import_react4.useEffect)(() => {
    let alive = true;
    if (!readCommits) return void 0;
    const read = () => {
      Promise.resolve(readCommits()).then(
        (list) => {
          if (!alive || list === null || list === void 0) return;
          setCommits(list);
        },
        () => {
        }
      );
    };
    read();
    const timer = setInterval(read, 15e3);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [readCommits, snap.revision]);
  (0, import_react4.useEffect)(() => {
    let alive = true;
    Promise.resolve(getHome()).then(
      (home) => {
        if (!alive || typeof home !== "string" || home === "") return;
        const joiner = home.includes("\\") ? "\\" : "/";
        setDefaultPath(home + joiner + ".dsh-settings-sync");
      },
      () => {
      }
    );
    return () => {
      alive = false;
    };
  }, [getHome]);
  const dirtyRef = (0, import_react4.useRef)(false);
  (0, import_react4.useEffect)(() => {
    if (saving || pendingPath !== null || dirtyRef.current) return;
    setDrafts(draftFrom(snap));
  }, [snap.revision, snap.status]);
  (0, import_react4.useEffect)(() => {
    if (!migrating || pendingPath === null) return;
    const value2 = snap && snap.value && typeof snap.value === "object" ? snap.value : {};
    if (snap.status === "ready" && asText(value2.workspacePath) === pendingPath) {
      if (settleTimer.current !== null) return;
      settleTimer.current = setTimeout(() => {
        setMigrating(false);
        setPendingPath(null);
        announce(t("saved"), "ok");
        settleTimer.current = null;
      }, MIGRATION_SETTLE_MS);
    }
  }, [snap, migrating, pendingPath, t]);
  (0, import_react4.useEffect)(() => {
    if (!migrating) return;
    const timer = setTimeout(() => {
      setMigrating(false);
      setPendingPath(null);
      announce(t("migrationTimeout"), "error");
    }, MIGRATION_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [migrating, t]);
  (0, import_react4.useEffect)(
    () => () => {
      if (settleTimer.current !== null) clearTimeout(settleTimer.current);
    },
    []
  );
  const [backgroundProgress, setBackgroundProgress] = (0, import_react4.useState)(null);
  (0, import_react4.useEffect)(() => {
    let alive = true;
    if (!readSyncProgress) return void 0;
    const tick = async () => {
      const beat = await readSyncProgress().catch(() => null);
      if (!alive) return;
      const fresh = beat && typeof beat.at === "number" && Date.now() - beat.at <= STALL_AFTER_MS;
      const line = fresh ? describeProgress(beat, t) : "";
      setBackgroundProgress(line === "" ? null : line);
    };
    void tick();
    const timer = setInterval(tick, 2e3);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [readSyncProgress, t, snap.revision]);
  const handledNonces = (0, import_react4.useRef)(/* @__PURE__ */ new Set());
  const adoptedNonce = hostAction !== null && hostAction.running === true && !syncing && typeof hostAction.nonce === "number" && !handledNonces.current.has(hostAction.nonce) ? hostAction.nonce : null;
  (0, import_react4.useEffect)(() => {
    if (adoptedNonce === null || !readSyncResult) return void 0;
    let alive = true;
    const tick = async () => {
      const result = await readSyncResult().catch(() => null);
      if (!alive || result === null || result === void 0) return;
      if (result.nonce !== adoptedNonce) return;
      alive = false;
      handledNonces.current.add(adoptedNonce);
      const explained = result.ok ? statusLabel(asText(result.message), t) || t("syncOk") : explainHostError(result.message, t);
      announce(explained, result.ok ? "ok" : "error");
    };
    void tick();
    const timer = setInterval(tick, 1e3);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [adoptedNonce, readSyncResult, t]);
  const value = snap && snap.value && typeof snap.value === "object" ? snap.value : {};
  const currentFields = currentFieldsFrom(snap);
  const writable = snap.writable !== false;
  const ready = snap.status === "ready";
  const locked = !writable || !ready || migrating || saving || syncing || preview !== null || snapshotConfirm !== null || actionConfirm !== null || divergence !== null || commitConfirm !== null || hostAction !== null && hostAction.running === true;
  const dirty = FIELD_KEYS.some((key) => drafts[key] !== currentFields[key]) || Object.keys(DEFAULT_FEATURES).some(
    (key) => drafts.features[key] !== (typeof (value.features || {})[key] === "boolean" ? value.features[key] : DEFAULT_FEATURES[key])
  );
  const neverSynced = syncState !== null && syncState.hasBaseline !== null && syncState.lastSyncAt === null;
  dirtyRef.current = dirty;
  const setDraft = (field, val) => setDrafts((d) => Object.assign({}, d, { [field]: val }));
  const setFeature = (key, checked) => setDrafts(
    (d) => Object.assign({}, d, {
      features: Object.assign({}, d.features, { [key]: checked })
    })
  );
  const pick = (0, import_react4.useCallback)(async () => {
    if (locked) return;
    try {
      const result = await pickDirectory();
      if (result && result.ok && typeof result.value === "string" && result.value !== "") {
        setDraft("workspacePath", result.value);
      } else if (result && result.ok && result.value === null) {
      } else {
        announce(t("pickFailed"), "error");
      }
    } catch {
      announce(t("pickFailed"), "error");
    }
  }, [locked, pickDirectory, t]);
  const save = (0, import_react4.useCallback)(async () => {
    if (locked || !dirty) {
      if (!dirty) announce(t("noChanges"), "info");
      return;
    }
    const ops = [];
    for (const key of FIELD_KEYS) {
      if (drafts[key] !== currentFields[key])
        ops.push({ op: "set", path: [key], value: drafts[key] });
    }
    for (const key of Object.keys(DEFAULT_FEATURES)) {
      const current = typeof (value.features || {})[key] === "boolean" ? value.features[key] : DEFAULT_FEATURES[key];
      if (drafts.features[key] !== current) {
        ops.push({
          op: "set",
          path: ["features", key],
          value: drafts.features[key]
        });
      }
    }
    if (ops.length === 0) return;
    const pathChanged = drafts.workspacePath !== currentFields.workspacePath;
    if (pathChanged) {
      setPendingPath(drafts.workspacePath);
      setMigrating(true);
    }
    setSaving(true);
    announce("", "info");
    try {
      const ok = await form.mutate(ops);
      if (!ok) {
        announce(t("saveFailed"), "error");
        setPendingPath(null);
        setMigrating(false);
      } else if (!pathChanged) {
        announce(t("saved"), "ok");
      }
    } catch (error) {
      const detail = error && typeof error.message === "string" ? error.message : String(error);
      const explained = explainHostError(detail, t);
      announce(
        explained === detail ? t("saveFailed") + " \u2014 " + detail : explained,
        "error"
      );
      setPendingPath(null);
      setMigrating(false);
    } finally {
      setSaving(false);
    }
  }, [locked, dirty, drafts, currentFields, value.features, form, t]);
  const runAction = (0, import_react4.useCallback)(
    async (id, arg, startedKey, options) => {
      const fromCard = options !== void 0 && (options.fromPreview === true || options.fromSnapshotConfirm === true || options.fromActionConfirm === true || options.fromDivergence === true || options.fromCommitConfirm === true || options.fromConflict === true);
      const blocked = fromCard ? !writable || !ready || migrating || saving || syncing || dirty : locked || dirty;
      if (blocked) return null;
      if (id !== "resolve-paths" && id !== "cancel-restore") {
        setConflicts(null);
        setConflictDetails(null);
        setChoices({});
      }
      setResultDialog(null);
      setInstalls(null);
      setOrphansRestored(null);
      setSettingsSkipped(null);
      setSyncGaps(null);
      setEnableSkipped(null);
      setRollbackReport(null);
      setRestartNeeded(false);
      setSettingsRestartRequired(false);
      setConnectionsReport(null);
      setProgress(null);
      setPreview(null);
      setDivergence(null);
      setCommitConfirm(null);
      setActionConfirm(null);
      const nonce = Date.now();
      setSyncing(true);
      setRunningAction(id);
      announce(t(startedKey), "info");
      let settle;
      const outcome = new Promise((resolve) => {
        settle = resolve;
      });
      try {
        const ok = await form.set(
          "actionRequest",
          JSON.stringify({ nonce, id, arg: arg || "" })
        );
        if (!ok) {
          setSyncing(false);
          setRunningAction(null);
          announce(t("syncFailed"), "error");
          settle(null);
          return outcome;
        }
      } catch {
        setSyncing(false);
        setRunningAction(null);
        announce(t("syncFailed"), "error");
        settle(null);
        return outcome;
      }
      if (syncPollTimer.current !== null)
        clearInterval(syncPollTimer.current);
      if (syncTimer.current !== null) clearTimeout(syncTimer.current);
      let lastBeat = Date.now();
      let ended = false;
      const finish = () => {
        if (ended) return false;
        ended = true;
        if (syncPollTimer.current !== null)
          clearInterval(syncPollTimer.current);
        syncPollTimer.current = null;
        if (syncTimer.current !== null) clearInterval(syncTimer.current);
        syncTimer.current = null;
        setProgress(null);
        setSyncing(false);
        setRunningAction(null);
        if (readSyncState) {
          Promise.resolve(readSyncState()).then(
            (state) => {
              if (state !== null && state !== void 0)
                setSyncState(state);
            },
            () => {
            }
          );
        }
        return true;
      };
      syncTimer.current = setInterval(() => {
        if (Date.now() - lastBeat <= STALL_AFTER_MS) return;
        if (!finish()) return;
        announce(t("syncNoResult"), "error");
        settle(null);
      }, 1e3);
      let pollTicks = 0;
      syncPollTimer.current = setInterval(async () => {
        pollTicks += 1;
        if (readSyncProgress && pollTicks % 3 === 1) {
          const beat = await readSyncProgress().catch(() => null);
          if (beat && beat.nonce === nonce) {
            lastBeat = Date.now();
            const line = describeProgress(beat, t);
            setProgress(line === "" ? null : line);
          }
        }
        const result = readSyncResult ? await readSyncResult() : null;
        if (result && result.nonce === nonce) {
          if (!finish()) return;
          if (result.preview) {
            setPreview(result.preview);
            announce(t("previewReady"), "info");
            settle(result);
            return;
          }
          if (result.divergence) {
            setDivergence(result.divergence);
            announce(t("divergenceNeeded"), "info");
            settle(result);
            return;
          }
          if (result.installs) setInstalls(result.installs);
          if (typeof result.orphansRestored === "number" && result.orphansRestored > 0)
            setOrphansRestored(result.orphansRestored);
          if (result.connections && result.connections.applied > 0)
            setConnectionsReport(result.connections);
          if (Array.isArray(result.settingsSkipped) && result.settingsSkipped.length > 0) {
            setSettingsSkipped(result.settingsSkipped);
            setSettingsRestartRequired(result.restartRequired === true);
          }
          if (Array.isArray(result.syncGaps) && result.syncGaps.length > 0) {
            setSyncGaps(result.syncGaps);
          }
          if (Array.isArray(result.enableSkipped) && result.enableSkipped.length > 0) {
            setEnableSkipped(result.enableSkipped);
          }
          if (typeof result.configs === "number" || typeof result.enabled === "number" || typeof result.cleared === "number" || Array.isArray(result.removed) || Array.isArray(result.failures)) {
            setRollbackReport({
              configs: typeof result.configs === "number" ? result.configs : 0,
              enabled: typeof result.enabled === "number" ? result.enabled : 0,
              unchanged: typeof result.unchanged === "number" ? result.unchanged : 0,
              // 快照里没有、本机配过的插件配置被收回默认的份数。它和 configs 是
              // 两种改动，账目上要各占一行。
              cleared: typeof result.cleared === "number" ? result.cleared : 0,
              removed: Array.isArray(result.removed) ? result.removed : [],
              failures: Array.isArray(result.failures) ? result.failures : []
            });
          }
          if (result.ok && (id === "restore" || id === "restore-snapshot") && !(Array.isArray(result.conflicts) && result.conflicts.length > 0) && result.message !== "no-changes" && result.message !== "snapshot-unchanged") {
            setRestartNeeded(true);
          }
          let summary = "";
          if (result.ok) {
            const code = asText(result.message);
            if (id === "cancel-restore") {
              summary = statusLabel(code, t) || t("restoreCancelled");
              announce(summary, "error");
            } else if (Array.isArray(result.conflicts) && result.conflicts.length > 0) {
              summary = t("conflictNeeded");
              announce(summary, "info");
            } else {
              summary = statusLabel(code, t) || t("syncOk");
              announce(summary, "ok");
            }
          } else {
            const explained = explainHostError(result.message, t);
            summary = explained === asText(result.message) ? t("syncError") + " \u2014 " + explained : explained;
            announce(summary, "error");
          }
          const hasReport = result.installs !== void 0 || Array.isArray(result.settingsSkipped) && result.settingsSkipped.length > 0 || Array.isArray(result.syncGaps) && result.syncGaps.length > 0 || Array.isArray(result.enableSkipped) && result.enableSkipped.length > 0 || result.connections && result.connections.applied > 0 || result.restartRequired === true || typeof result.configs === "number" || typeof result.enabled === "number" || Array.isArray(result.removed) || Array.isArray(result.failures) || result.ok && (id === "restore" || id === "restore-snapshot") && result.message !== "no-changes" && result.message !== "snapshot-unchanged";
          const isFlowAction = id === "backup" || id === "restore" || id === "restore-snapshot" || id === "restore-commit" || id === "rollback" || id === "resolve-paths";
          if (hasReport && isFlowAction && !(Array.isArray(result.conflicts) && result.conflicts.length > 0)) {
            setResultDialog({ id, summary });
          }
          settle(result);
        }
      }, 500);
      return outcome;
    },
    [
      locked,
      writable,
      ready,
      migrating,
      saving,
      syncing,
      dirty,
      form,
      t,
      readSyncResult,
      readSyncState,
      readSyncProgress
    ]
  );
  const requestBackup = (0, import_react4.useCallback)(() => setActionConfirm({ kind: "backup" }), []);
  const requestSnapshot = (0, import_react4.useCallback)(() => setActionConfirm({ kind: "snapshot" }), []);
  const cancelActionConfirm = (0, import_react4.useCallback)(() => {
    if (actionConfirm === null) return;
    setActionConfirm(null);
    announce(t("confirmCancelled"), "info");
  }, [actionConfirm, t]);
  const discardPending = (0, import_react4.useCallback)(
    (id) => runAction("discard-pending", id, "discardPendingStarted"),
    [runAction]
  );
  const requestSnapshotRollback = (0, import_react4.useCallback)((item) => {
    setSnapshotConfirm({
      id: item.id,
      files: typeof item.files === "number" ? item.files : 0,
      revision: item.revision === null || item.revision === void 0 ? null : item.revision
    });
  }, []);
  const cancelSnapshotRollback = (0, import_react4.useCallback)(() => {
    if (snapshotConfirm === null) return;
    setSnapshotConfirm(null);
    announce(t("snapshotConfirmCancel"), "info");
  }, [snapshotConfirm, t]);
  const confirmSnapshotRollback = (0, import_react4.useCallback)(async () => {
    if (snapshotConfirm === null) return;
    const id = snapshotConfirm.id;
    setSnapshotConfirm(null);
    await runAction("restore-snapshot", id, "snapshotRollbackStarted", {
      fromSnapshotConfirm: true
    });
  }, [snapshotConfirm, runAction]);
  const joinLocal = (0, import_react4.useCallback)(
    () => runAction("join-local", "", "joinStarted"),
    [runAction]
  );
  const joinCloud = (0, import_react4.useCallback)(
    () => runAction("join-cloud", "", "joinStarted"),
    [runAction]
  );
  const restoreNowAndCollect = (0, import_react4.useCallback)(
    async (options) => {
      const result = await runAction(
        "restore",
        "",
        "restoreStarted",
        options
      );
      if (result && Array.isArray(result.conflicts) && result.conflicts.length > 0) {
        setConflicts(result.conflicts);
        setConflictDetails(
          Array.isArray(result.conflictDetails) ? result.conflictDetails : null
        );
        setChoices({});
      }
      return result;
    },
    [runAction]
  );
  const closeConflictDialog = (0, import_react4.useCallback)(async () => {
    await runAction("cancel-restore", "", "cancelRestoreStarted", {
      fromConflict: true
    });
    setConflicts(null);
    setConflictDetails(null);
    setChoices({});
  }, [runAction]);
  const chooseSide = (0, import_react4.useCallback)((path, side) => {
    setChoices((previous) => Object.assign({}, previous, { [path]: side }));
  }, []);
  const fillEveryConflict = (0, import_react4.useCallback)(
    (side) => {
      setChoices(() => {
        const next = {};
        for (const path of conflicts || []) next[path] = side;
        return next;
      });
    },
    [conflicts]
  );
  const applyChoices = (0, import_react4.useCallback)(async () => {
    const paths = conflicts || [];
    const missing = paths.filter((path) => !choices[path]);
    if (missing.length > 0) {
      announce(t("conflictIncomplete"), "error");
      return;
    }
    const result = await runAction(
      "resolve-paths",
      JSON.stringify(choices),
      "resolveStarted"
    );
    if (!result || !result.ok) return;
    if (Array.isArray(result.conflicts) && result.conflicts.length > 0) {
      setConflicts(result.conflicts);
      setConflictDetails(
        Array.isArray(result.conflictDetails) ? result.conflictDetails : null
      );
      return;
    }
    setConflicts(null);
    setConflictDetails(null);
    setChoices({});
  }, [conflicts, choices, runAction, t]);
  const requestRestorePreview = (0, import_react4.useCallback)(async () => {
    setPreview(null);
    const result = await runAction("preview", "", "previewStarted", {
      fromPreview: true,
      // 此刻 `locked` 仍是上一步 render 算出的 true（确认卡片本身在里面），
      // 不放开这一道闸，确认按钮按下去就是空操作。
      fromActionConfirm: true
    });
    if (!result || !result.ok) return;
    if (result.preview) setPreview(result.preview);
  }, [runAction]);
  const requestRestore = (0, import_react4.useCallback)(() => setActionConfirm({ kind: "restore" }), []);
  const confirmAction = (0, import_react4.useCallback)(async () => {
    if (actionConfirm === null) return;
    const kind = actionConfirm.kind;
    setActionConfirm(null);
    if (kind === "restore") {
      await requestRestorePreview();
      return;
    }
    await runAction(
      kind === "snapshot" ? "snapshot" : "backup",
      "",
      kind === "snapshot" ? "snapshotStarted" : "syncStarted",
      { fromActionConfirm: true }
    );
  }, [actionConfirm, requestRestorePreview, runAction]);
  const confirmRestore = (0, import_react4.useCallback)(async () => {
    if (!preview) return;
    await restoreNowAndCollect({ fromPreview: true });
  }, [preview, restoreNowAndCollect]);
  const cancelPreview = (0, import_react4.useCallback)(() => {
    setPreview(null);
    announce(t("previewCancelled"), "info");
  }, [t]);
  const resolveDivergence = (0, import_react4.useCallback)(
    (side) => runAction("resolve-divergence", side, "divergenceResolving", {
      fromDivergence: true
    }),
    [runAction]
  );
  const cancelDivergence = (0, import_react4.useCallback)(() => {
    setDivergence(null);
    announce(t("divergenceCancelled"), "info");
  }, [t]);
  const requestCommitRestore = (0, import_react4.useCallback)((commit) => {
    if (commit === null || typeof commit !== "object") return;
    if (typeof commit.sha !== "string" || !/^[0-9a-f]{4,64}$/i.test(commit.sha)) return;
    setCommitConfirm({
      sha: commit.sha.toLowerCase(),
      at: typeof commit.at === "string" ? commit.at : "",
      kind: commit.kind === "backup" || commit.kind === "restore" ? commit.kind : null,
      revision: typeof commit.revision === "number" && Number.isInteger(commit.revision) ? commit.revision : null
    });
  }, []);
  const cancelCommitRestore = (0, import_react4.useCallback)(() => {
    if (commitConfirm === null) return;
    setCommitConfirm(null);
    announce(t("commitRestoreCancelled"), "info");
  }, [commitConfirm, t]);
  const confirmCommitRestore = (0, import_react4.useCallback)(async () => {
    if (commitConfirm === null) return;
    const sha = commitConfirm.sha;
    setCommitConfirm(null);
    await runAction("restore-commit", sha, "commitRestoreStarted", {
      fromCommitConfirm: true
    });
  }, [commitConfirm, runAction]);
  const rollback = (0, import_react4.useCallback)(
    (id) => runAction("rollback", id, "rollbackStarted"),
    [runAction]
  );
  const rollbackAll = (0, import_react4.useCallback)(
    async (ids) => {
      for (const id of ids) {
        const result = await rollback(id);
        if (result === null || result.ok !== true) return;
      }
    },
    [rollback]
  );
  const needsBaseline = syncState !== null && syncState.hasBaseline === false && !syncState.remoteEmpty;
  const probeAliveRef = (0, import_react4.useRef)(true);
  const probeTimerRef = (0, import_react4.useRef)(null);
  const probeEnvironment = (0, import_react4.useCallback)(async (silent = false) => {
    const nonce = Date.now();
    if (!silent) announce(t("envChecking"), "info");
    try {
      const ok = await form.set("gitProbeTrigger", nonce);
      if (!probeAliveRef.current) return;
      if (!ok) {
        if (!silent) announce(t("credentialUnknown"), "error");
        return;
      }
    } catch {
      if (probeAliveRef.current && !silent) announce(t("credentialUnknown"), "error");
      return;
    }
    if (!readGitEnvironment && !readCredentialState) return;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await new Promise((resolve) => {
        probeTimerRef.current = setTimeout(resolve, 300);
      });
      probeTimerRef.current = null;
      if (!probeAliveRef.current) return;
      let envState;
      let credState;
      try {
        envState = readGitEnvironment ? await readGitEnvironment() : null;
        credState = readCredentialState ? await readCredentialState() : null;
      } catch {
        continue;
      }
      if (!probeAliveRef.current) return;
      if (envState !== null && envState !== void 0) setGitEnv(envState);
      if (credState !== null && credState !== void 0)
        setCredential(credState);
      if (envState !== null && envState !== void 0 || credState !== null && credState !== void 0) {
        if (!silent) announce("", "info");
        return;
      }
    }
    if (!silent && probeAliveRef.current) announce(t("credentialUnknown"), "error");
  }, [form, t, readGitEnvironment, readCredentialState]);
  const recheckEnvironment = (0, import_react4.useCallback)(
    () => probeEnvironment(false),
    [probeEnvironment]
  );
  const probedRef = (0, import_react4.useRef)(false);
  const selectTab = (0, import_react4.useCallback)((id) => {
    setTab(id);
    if (id === "settings" && !probedRef.current) {
      probedRef.current = true;
      void probeEnvironment(true);
    }
  }, [probeEnvironment]);
  const openLogs = (0, import_react4.useCallback)(async () => {
    const nonce = Date.now();
    announce(t("openingLogs"), "info");
    try {
      const ok = await form.set("openLogsTrigger", nonce);
      if (!probeAliveRef.current) return;
      if (!ok) {
        announce(t("logsOpenFailed"), "error");
        return;
      }
    } catch {
      if (probeAliveRef.current) announce(t("logsOpenFailed"), "error");
      return;
    }
    if (!readOpenLogsState) return;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await new Promise((resolve) => {
        probeTimerRef.current = setTimeout(resolve, 300);
      });
      probeTimerRef.current = null;
      if (!probeAliveRef.current) return;
      let state;
      try {
        state = await readOpenLogsState();
      } catch {
        continue;
      }
      if (!probeAliveRef.current) return;
      if (state === null || state === void 0) continue;
      if (state.at < nonce) continue;
      announce(state.ok ? t("logsOpened") : t("logsOpenFailed"), state.ok ? "info" : "error");
      return;
    }
    if (probeAliveRef.current) announce(t("logsOpenFailed"), "error");
  }, [form, t, readOpenLogsState]);
  (0, import_react4.useEffect)(
    () => {
      probeAliveRef.current = true;
      return () => {
        probeAliveRef.current = false;
        if (probeTimerRef.current !== null) clearTimeout(probeTimerRef.current);
        if (syncTimer.current !== null) clearInterval(syncTimer.current);
        if (syncPollTimer.current !== null)
          clearInterval(syncPollTimer.current);
      };
    },
    []
  );
  const statusNote = migrating ? t("migrationInProgress") : syncing ? progress || t("syncing") : note;
  const statusKind = migrating || syncing ? "info" : noteKind;
  return {
    actionConfirm,
    applyChoices,
    backgroundProgress,
    cancelActionConfirm,
    cancelCommitRestore,
    cancelDivergence,
    cancelPreview,
    choices,
    chooseSide,
    commitConfirm,
    commits,
    confirmAction,
    confirmCommitRestore,
    confirmRestore,
    conflictDetails,
    conflicts,
    connectionsReport,
    credential,
    defaultPath,
    dirty,
    discardPending,
    divergence,
    drafts,
    fillEveryConflict,
    gitEnv,
    installs,
    orphansRestored,
    interrupted,
    interruptedDismissed,
    joinCloud,
    joinLocal,
    locked,
    migrating,
    needsBaseline,
    neverSynced,
    openLogs,
    pick,
    preview,
    progress,
    recheckEnvironment,
    restartNeeded,
    requestBackup,
    requestCommitRestore,
    requestRestore,
    requestSnapshot,
    resolveDivergence,
    resultDialog,
    closeResultDialog: () => setResultDialog(null),
    closeConflictDialog,
    restoreDialogIsRollback,
    restoreDialogOpen,
    selectTab,
    rollback,
    rollbackAll,
    cancelSnapshotRollback,
    confirmSnapshotRollback,
    requestSnapshotRollback,
    snapshotConfirm,
    save,
    saving,
    setDraft,
    setFeature,
    setInterruptedDismissed,
    setTab,
    settingsRestartRequired,
    settingsSkipped,
    syncGaps,
    enableSkipped,
    rollbackReport,
    snap,
    statusKind,
    statusNote,
    syncState,
    syncing,
    t,
    tab,
    value,
    writable
  };
}

// src/client/components/tabs/actions.js
function ActionsBar({ panel }) {
  const { backgroundProgress, dirty, locked, save, saving, statusKind, statusNote, syncing, t, tab } = panel;
  const showsSave = tab === "settings" || dirty;
  const showsStatus = Boolean(statusNote);
  const showsBackground = !syncing && Boolean(backgroundProgress);
  if (!showsSave && !showsStatus && !showsBackground) return null;
  return h(
    "div",
    { style: stickyFooter },
    showsSave ? h(
      "div",
      { style: actionRow },
      h(
        "button",
        {
          type: "button",
          style: primaryButton,
          disabled: locked || !dirty,
          onClick: save
        },
        saving ? t("saving") : t("save")
      ),
      dirty ? h("span", { style: badge }, t("dirty")) : null
    ) : null,
    showsStatus ? h(
      "div",
      { style: noteBox(statusKind === "error"), role: "status" },
      statusNote
    ) : null,
    // 面板关闭后 Host 仍在工作。要说明这一点，并复用同一进度行，
    // 而不是在一个活着的恢复之上显示一个空闲面板。
    showsBackground ? h(
      "div",
      { style: infoBox, role: "status" },
      t("backgroundRunning") + " " + backgroundProgress
    ) : null
  );
}

// src/client/components/tabs/home.js
var KIND_KEYS = {
  backup: "activityBackup",
  restore: "activityRestore",
  snapshot: "activitySnapshot",
  rollback: "activityRollback"
};
function HomeTab({ panel }) {
  const { syncState, t } = panel;
  const history = syncState && Array.isArray(syncState.history) ? syncState.history : null;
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
        t("activityHint")
      ),
      history === null ? null : history.length === 0 ? h(
        "p",
        { style: { ...hintText, margin: "0" } },
        t("activityEmpty")
      ) : h(
        "div",
        { style: snapshotList },
        history.map((item) => {
          const ok = item.ok !== false;
          const kindKey = KIND_KEYS[item.kind];
          const kindLabel = typeof kindKey === "string" ? t(kindKey) : String(item.kind);
          const detail = typeof item.error === "string" && item.error !== "" ? item.error : null;
          return h(
            "div",
            {
              key: item.id,
              style: snapshotRow,
              ...detail === null ? {} : { title: detail }
            },
            h(
              "span",
              { style: snapshotWhen },
              new Date(item.at).toLocaleString()
            ),
            h(
              "span",
              { style: snapshotMeta },
              kindLabel + (item.revision === null ? "" : " \xB7 " + t("snapshotRevision") + " " + item.revision)
            ),
            h(
              "span",
              { style: ok ? badgeOk : badgeError },
              ok ? t("activityOk") : t("activityFailed")
            )
          );
        })
      )
    )
  );
}

// src/client/components/tabs/remote.js
var PENDING_FLUSH_TTL_MS = 10 * 60 * 1e3;
function RemoteTab({ panel }) {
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
    t
  } = panel;
  const commitList = commits && Array.isArray(commits.commits) ? commits.commits : null;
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
            onClick: requestBackup
          },
          syncing ? t("syncing") : t("syncNow")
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
            onClick: requestRestore
          },
          syncing ? t("syncing") : t("restoreNow")
        )
      ),
      // 一行提示服务两个相反的方向：两个按钮各自带 tooltip，这里只说方向与顺序。
      h(
        "p",
        { style: { ...hintText, margin: "8px 0 0" } },
        t("actionsHint")
      )
    ),
    // 远端历史：渲染仓库的 git 提交记录，最新的在前。
    // 这份列表由 Host 从 `git log` 取回并已截断，客户端不做业务判断。
    // 每行末尾的回退按钮只把那一版恢复到本机，不动远端、也不重写任何历史。
    historyVisible ? h(
      "div",
      { style: box },
      h("div", { style: sectionTitle }, t("historyTitle")),
      h(
        "p",
        { style: { ...hintText, margin: "0 0 12px" } },
        t("historyHint")
      ),
      commits.unsupported === true ? h(
        "p",
        { style: { ...hintText, margin: "0" } },
        t("historyUnsupported")
      ) : commitList === null || commitList.length === 0 ? h(
        "p",
        { style: { ...hintText, margin: "0" } },
        t("historyEmpty")
      ) : h(
        "div",
        { style: snapshotList },
        commitList.map(
          (item) => h(
            "div",
            {
              key: item.sha,
              style: snapshotRow,
              title: item.subject
            },
            h(
              "span",
              { style: snapshotWhen },
              item.at === "" ? item.sha.slice(0, 7) : new Date(item.at).toLocaleString()
            ),
            h(
              "span",
              {
                // marginLeft:auto 把「类型 + 版本 + sha」推到行尾，与时间左右端对齐。
                style: { ...snapshotMeta, marginLeft: "auto" }
              },
              (item.kind === null ? t("historyUnlabeled") : t(
                item.kind === "backup" ? "historyBackup" : "historyRestore"
              )) + (item.revision === null ? "" : " \xB7 " + t("snapshotRevision") + " " + item.revision) + " \xB7 " + item.sha.slice(0, 7)
            ),
            h(
              "button",
              {
                type: "button",
                style: buttonBase,
                disabled: locked || dirty || syncing,
                title: t("commitRestoreHint"),
                onClick: () => requestCommitRestore(item)
              },
              t("commitRestore")
            )
          )
        )
      ),
      commits.error ? h(
        "p",
        { style: { ...hintText, margin: "8px 0 0" } },
        t("historyUnreadable")
      ) : null
    ) : null,
    // 基线的分叉：本机已有一份自动记下的基线，远端却有别的历史。这不是"首次"，
    // 而是一次需要人决定的合并，所以只在远端确实有内容时出现。
    // 远端为空时不再提示——那时推送本机基线就是唯一正确的动作，直接做即可。
    syncState && syncState.hasBaseline === false && !syncState.remoteEmpty ? h(
      "div",
      { style: box },
      h("div", { style: sectionTitle }, t("joinTitle")),
      h(
        "p",
        { style: { ...hintText, margin: "0 0 12px" } },
        syncState.remoteEmpty ? t("joinEmptyHint") : t("joinChoiceHint")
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
            onClick: joinLocal
          },
          syncing ? t("syncing") : t("joinLocal")
        ),
        h(
          "button",
          {
            type: "button",
            style: buttonBase,
            disabled: locked || dirty || syncing,
            title: dirty ? t("dirty") : t("joinCloudHint"),
            onClick: joinCloud
          },
          syncing ? t("syncing") : t("joinCloud")
        )
      )
    ) : null,
    // 排队等插件的设置。这是活的连接状态，不是某次恢复的报告：插件装上、
    // 重载一次，宿主那边的队列自己就排空了，这块提示随即消失。
    // 以前这里显示的是一句启动时生成的英文句子，插件装好之后它仍然挂在那里，
    // 只有重启应用才肯消失——用户看到的正是"一直显示这个"。
    syncState && Array.isArray(syncState.pendingSettings) && syncState.pendingSettings.length > 0 ? h(
      "div",
      { style: infoBox, role: "status" },
      h(
        "div",
        { style: sectionTitle },
        // 数字必须来自队列长度，而不是某个缓存下来的字符串。
        t("pendingQueueTitle").replace(
          "{n}",
          String(syncState.pendingSettings.length)
        )
      ),
      syncState.pendingSettings.map(
        (item) => h(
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
              margin: "0 0 6px"
            }
          },
          h(
            "p",
            { style: { ...hintText, margin: 0, flex: "1" } },
            // 理由按机器可读的码本地化：队列里的原文是几天前那一代代码写下的
            // 英文，直接贴到中文面板上会变成"已装好却说我未安装"的观感。
            // 码认不出来时才退回原文，空着就只显示 id。
            item.code === "not-installed" ? item.id + t("labelSep") + t("pendingReasonNotInstalled") : item.code === "restart" ? item.id + t("labelSep") + t("pendingReasonRestart") : item.reason === null ? item.id : item.id + t("labelSep") + item.reason
          ),
          h(
            "button",
            {
              type: "button",
              style: buttonBase,
              disabled: locked || syncing,
              title: t("pendingDiscardHint"),
              onClick: () => discardPending(item.id)
            },
            t("pendingDiscard")
          )
        )
      ),
      h("div", { style: { marginTop: "6px" } }, t("pendingQueueHint"))
    ) : null,
    // 上一次启动的回写补写成功了 N 条。只在真有补写时出现；它是一次性的事实，
    // 与上面那个"还欠着几条"的队列不是同一件事。
    syncState && syncState.pendingFlush !== null && typeof syncState.pendingFlush === "object" && typeof syncState.pendingFlush.at === "number" && Date.now() - syncState.pendingFlush.at < PENDING_FLUSH_TTL_MS ? h(
      "div",
      { style: infoBox, role: "status" },
      h("div", { style: sectionTitle }, t("pendingFlushedTitle")),
      h(
        "div",
        null,
        t("pendingFlushedHint").replace(
          "{n}",
          String(syncState.pendingFlush.applied)
        )
      )
    ) : null,
    // 中断的恢复：Host 报告仍标记为 started 的 journal id。
    // 回滚列表与按钮都在 InterruptedRestoreModal 里——那个模态框在没有别的动作时
    // 自动弹出，关掉之后仍可从这里重新打开，所以这条提示只留一个入口。
    syncState && Array.isArray(syncState.pending) && syncState.pending.length > 0 ? h(
      "div",
      { style: box },
      h("div", { style: sectionTitle }, t("rollbackTitle")),
      h(
        "p",
        { style: { ...hintText, margin: "0 0 12px" } },
        t("rollbackHint")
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
          onClick: () => setInterruptedDismissed(false)
        },
        t("rollbackReopen")
      )
    ) : null
  );
}

// src/client/components/controls.js
function TextField({
  label,
  hint,
  placeholder,
  value,
  mono,
  disabled,
  onChange
}) {
  return h(
    "div",
    { style: row },
    h("span", { style: labelText }, label),
    h("input", {
      style: mono ? monoInput : inputBase,
      value,
      placeholder: placeholder || "",
      disabled: !!disabled,
      spellCheck: false,
      onChange: (e) => onChange(e.target.value)
    }),
    hint ? h("span", { style: hintText }, hint) : null
  );
}
function Toggle({ label, checked, disabled, onChange }) {
  return h(
    "label",
    { style: toggleRow },
    h("span", { style: labelText }, label),
    h("input", {
      type: "checkbox",
      checked: !!checked,
      disabled: !!disabled,
      onChange: (e) => onChange(e.target.checked)
    })
  );
}

// src/client/components/tabs/settings.js
function SettingsTab({ panel }) {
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
            onChange: (e) => setDraft("workspacePath", e.target.value)
          }),
          h(
            "button",
            {
              type: "button",
              style: buttonBase,
              disabled: locked,
              onClick: pick
            },
            t("chooseDirectory")
          )
        ),
        h("span", { style: hintText }, t("workspacePathHint")),
        h(
          "span",
          { style: hintText },
          t("defaultLocation") + "\uFF1A" + (defaultPath || t("defaultLocationFallback")) + "\u3002" + t("defaultLocationHint")
        )
      )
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
        t("remoteConnectionHint")
      ),
      TextField({
        label: t("repository"),
        hint: t("repositoryHint"),
        value: drafts.repo,
        mono: true,
        disabled: locked,
        onChange: (v) => setDraft("repo", v)
      }),
      TextField({
        label: t("branch"),
        hint: t("branchHint"),
        value: drafts.branch,
        mono: true,
        disabled: locked,
        onChange: (v) => setDraft("branch", v)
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
            onChange: (e) => setDraft(
              "autoBackupInterval",
              asInterval(Number(e.target.value))
            )
          },
          AUTO_BACKUP_OPTIONS.map(
            ([value, labelKey]) => h(
              "option",
              { key: String(value), value },
              t(labelKey)
            )
          )
        ),
        h("span", { style: hintText }, t("autoBackupHint")),
        // 本机还没和仓库同步过任何一次时，定时备份不会运行（首次同步的方向必须
        // 由人拍板一次）。这个状态不提示的话，用户看到的就是"定时备份开着却一直
        // 没跑"，而错误日志里只有一轮接一轮的静默跳过。
        neverSynced && drafts.autoBackupInterval !== 0 ? h(
          "span",
          { style: { ...hintText, color: "var(--warning, #b8860b)" }, role: "status" },
          t("autoBackupBlockedHint")
        ) : null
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
            onChange: (e) => setDraft(
              "autoRestoreInterval",
              asInterval(Number(e.target.value))
            )
          },
          AUTO_BACKUP_OPTIONS.map(
            ([value, labelKey]) => h(
              "option",
              { key: String(value), value },
              t(labelKey)
            )
          )
        ),
        h("span", { style: hintText }, t("autoRestoreHint"))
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
          onChange: (e) => setDraft("maxSnapshots", e.target.value)
        }),
        h("span", { style: hintText }, t("maxSnapshotsHint"))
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
          onChange: (e) => setDraft("activityLimit", e.target.value)
        }),
        h("span", { style: hintText }, t("activityLimitHint"))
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
          onChange: (e) => setDraft("maxTotalMegabytes", e.target.value)
        }),
        h("span", { style: hintText }, t("maxTotalMegabytesHint"))
      )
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
            onChange: (e) => setDraft("enabledStateConflictPolicy", e.target.value)
          },
          h("option", { value: "local" }, t("policyLocal")),
          h("option", { value: "prompt" }, t("policyUser"))
        ),
        h("span", { style: hintText }, t("policyHint"))
      ),
      // 策略只在定时恢复真正跑起来时才有机会生效：间隔为 0 时明确说出来，
      // 否则用户会以为"本机优先"已经生效，而实际上整条定时线都没启动。
      drafts.autoRestoreInterval === 0 ? h(
        "p",
        { style: { ...hintText, margin: "0 0 10px", color: "var(--warning, #b8860b)" } },
        t("policyInactiveHint")
      ) : null,
      h(
        "div",
        { style: { ...labelText, marginBottom: "4px" } },
        t("features")
      ),
      h(
        "p",
        { style: { ...hintText, margin: "0 0 8px" } },
        t("featuresHint")
      ),
      FEATURE_LIST.map(
        ([key, labelKey, hintKey]) => h(
          "div",
          { key, style: { marginBottom: "2px" } },
          h(Toggle, {
            key,
            label: t(labelKey),
            checked: drafts.features[key] !== false,
            disabled: locked,
            onChange: (checked) => setFeature(key, checked)
          }),
          h("span", { style: { ...hintText, marginLeft: "26px" } }, t(hintKey))
        )
      )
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
        onChange: (e) => setDraft("pluginDataPaths", e.target.value)
      })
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
          onChange: (checked) => setDraft("errorLogEnabled", checked)
        }),
        h(
          "button",
          {
            type: "button",
            style: buttonBase,
            // 打开日志不经过动作通道，所以它既不锁面板也不该被"正在同步"挡住：
            // 用户正盯着一条失败记录，此时最需要的恰恰是把日志打开。
            disabled: locked,
            onClick: () => openLogs()
          },
          t("openLogs")
        )
      ),
      h("p", { style: { ...hintText, margin: "8px 0 0" } }, t("errorLogHint"))
    ),
    // 环境：真正跑的是哪个 git，以及那个 git 有没有凭据助手。两者都是 Host 发布的只读探测。
    h(
      "div",
      { style: box },
      h("div", { style: sectionTitle }, t("environment")),
      h(
        "p",
        { style: { ...hintText, margin: "0 0 12px" } },
        t("environmentIntro")
      ),
      TextField({
        label: t("gitExecutable"),
        hint: t("gitExecutableHint"),
        placeholder: t("gitDetected"),
        value: drafts.gitExecutable,
        mono: true,
        disabled: locked,
        onChange: (v) => setDraft("gitExecutable", v)
      }),
      h(
        "div",
        { style: envRow },
        h("span", { style: envKey }, t("gitResolved")),
        h(
          "span",
          { style: envValue },
          gitEnv && gitEnv.resolvedExecutable ? gitEnv.resolvedExecutable : t("gitUnknown")
        )
      ),
      h(
        "div",
        { style: envRow },
        h("span", { style: envKey }, t("gitVersion")),
        h(
          "span",
          { style: envValue },
          gitEnv && gitEnv.version ? gitEnv.version : t("gitUnknown")
        )
      ),
      gitEnv && gitEnv.error ? h("div", { style: warnBox, role: "status" }, gitEnv.error) : null,
      h("div", { style: divider }),
      h(
        "div",
        { style: { ...inlineRow, marginBottom: "6px" } },
        h("span", { style: labelText }, t("credential")),
        credential && credential.ready === true ? h("span", { style: badgeOk }, t("credentialOk")) : null
      ),
      credential && credential.ready === true ? h(
        "div",
        { style: infoBox, role: "status" },
        t("credentialDetected") + (credential.helpers.length > 0 ? " " + credential.helpers.join(", ") : "")
      ) : null,
      credential && credential.ready === false ? h(
        "div",
        { style: warnBox, role: "status" },
        t("credentialMissing") + " " + t("credentialHint")
      ) : null,
      credential && credential.ready === null ? h(
        "div",
        { style: infoBox, role: "status" },
        t("credentialUnknown")
      ) : null,
      !credential ? h(
        "div",
        { style: infoBox, role: "status" },
        t("credentialUnknown")
      ) : null,
      h(
        "div",
        { style: { ...actionRow, marginTop: "14px" } },
        h(
          "button",
          {
            type: "button",
            style: buttonBase,
            disabled: syncing,
            onClick: recheckEnvironment
          },
          t("envCheck")
        )
      )
    )
  );
}

// src/client/components/tabs/snapshot.js
function SnapshotTab({ panel }) {
  const {
    dirty,
    locked,
    needsBaseline,
    requestSnapshot,
    requestSnapshotRollback,
    syncState,
    syncing,
    t,
    tab
  } = panel;
  return h(
    "div",
    null,
    // 本地快照：与仓库那条线完全无关的一条退路。仓库没配、凭据助手没装、
    // 甚至从没联网，它都照样能用——所以它不跟着 needsBaseline 隐藏。
    // 列表为空时仍然渲染：卡片要能解释「为什么是空的」并给出唯一能做的动作。
    syncState && syncState.hasBaseline !== null ? h(
      "div",
      { style: box },
      h(
        "div",
        { style: actionRow },
        h("div", { style: sectionTitle }, t("snapshotTitle")),
        h("span", { style: snapshotSpacer }),
        h(
          "button",
          {
            type: "button",
            style: primaryButton,
            // 与备份同一把锁：快照读的就是此刻的插件配置，
            // 有未保存修改时留下的是「用户还没决定要什么」的那一版。
            disabled: locked || dirty || syncing,
            title: dirty ? t("dirty") : t("snapshotTake"),
            // 快照本身不破坏任何东西，但它会把「此刻」钉成一份退路，
            // 而按钮和回滚按钮在同一屏上——误点到这张卡片比误点回滚便宜得多。
            onClick: requestSnapshot
          },
          syncing ? t("syncing") : t("snapshotTake")
        )
      ),
      h(
        "p",
        { style: { ...hintText, margin: "8px 0 12px" } },
        t("snapshotHint")
      ),
      syncState.snapshots.length === 0 ? h(
        "p",
        { style: { ...hintText, margin: "0" } },
        t("snapshotEmpty")
      ) : h(
        "div",
        { style: snapshotList },
        syncState.snapshots.map(
          (item) => h(
            "div",
            { key: item.id, style: snapshotRow },
            // 时间在前：回滚时人先按"哪一份"定位，再确认规模。
            // id 放进 title，需要精确对应目录名时悬停即可看到。
            h(
              "span",
              { style: snapshotWhen, title: item.id },
              formatStamp(item.id)
            ),
            h(
              "span",
              { style: snapshotMeta },
              item.generatedAt === null ? t("snapshotBroken") : item.files + " " + t("snapshotFiles") + (item.revision === null ? "" : " \xB7 r" + item.revision)
            ),
            h("span", { style: snapshotSpacer }),
            h(
              "button",
              {
                type: "button",
                style: buttonBase,
                disabled: locked || dirty || syncing || item.generatedAt === null,
                title: dirty ? t("dirty") : t("snapshotRestoreHint"),
                // 只登记「要回滚到哪一份」，真正的动作在确认卡片里发生。
                onClick: () => requestSnapshotRollback(item)
              },
              syncing ? t("snapshotRestoring") : t("snapshotRestore")
            )
          )
        )
      )
    ) : null,
    tab === "snapshot" && !(syncState && syncState.hasBaseline !== null) ? h(
      "div",
      { style: box },
      h("p", { style: hintText }, t("unavailable"))
    ) : null
  );
}

// src/client/components/section.js
var TABS = [
  ["home", "tabHome"],
  ["remote", "tabRemote"],
  ["snapshot", "tabSnapshot"],
  ["settings", "tabSettings"]
];
function SettingsSection(props) {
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
    writable
  } = panel;
  return h(
    "div",
    null,
    h(
      "div",
      { style: tabBar, role: "tablist" },
      TABS.map(
        ([id, labelKey]) => h(
          "button",
          {
            key: id,
            type: "button",
            role: "tab",
            "aria-selected": tab === id,
            style: tabButton(tab === id),
            onClick: () => selectTab(id)
          },
          t(labelKey)
        )
      )
    ),
    // 这些与标签页无关：配置不可写、正在搬家、配置读不出来，
    // 无论用户停在哪一页，面板此刻都不可用或正在变化，必须始终可见。
    !writable ? h("div", { style: warnBox }, t("notWritable")) : null,
    migrating ? h("div", { style: migrationBox }, t("migrationInProgress")) : null,
    snap.status === "loading" ? h("p", { style: hintText }, t("loading")) : null,
    snap.status === "unavailable" ? h("p", { style: hintText }, t("unavailable")) : null,
    tab === "home" ? h(HomeTab, { panel }) : null,
    tab === "remote" ? h(RemoteTab, { panel }) : null,
    tab === "snapshot" ? h(SnapshotTab, { panel }) : null,
    tab === "settings" ? h(SettingsTab, { panel }) : null,
    h(ActionsBar, { panel }),
    // 「立即备份 / 恢复 / 快照」的确认。挡在最前面：它是这三个入口的第一道门，
    // 后面的恢复计划、冲突、进度都只在它点头之后才可能出现。
    // 三个按钮长在标题行上、外观一致，点下去的后果却各不相同且都不可撤销。
    actionConfirm ? h(ConfirmActionModal, {
      action: actionConfirm,
      t,
      busy: syncing,
      onConfirm: confirmAction,
      onCancel: cancelActionConfirm
    }) : null,
    // 恢复计划，作为真正的模态框。经 portal 渲染进 document.body 而不是内联：
    // 一个只是长出卡片的设置页不构成确认，因为发起它的按钮还在视野里，页面也还在滚。
    // 遮罩固定并覆盖应用，唯一出路是底部的两个按钮。
    // 打开期间面板被锁（见 `locked`）——计划描述的是某一个仓库 revision，不能挺过编辑。
    preview ? h(RestorePreviewModal, {
      plan: preview,
      t,
      syncing,
      onConfirm: confirmRestore,
      onCancel: cancelPreview
    }) : null,
    // 回滚快照前的确认。与上面的恢复计划同一个理由：快照列表里按钮挨着按钮，
    // 而回滚整份覆盖本机配置、不经过仓库，误点一次没有任何远端副本可以对照。
    // 它和恢复计划互斥——`locked` 让两者不可能同时出现。
    snapshotConfirm ? h(SnapshotRollbackModal, {
      snapshot: snapshotConfirm,
      t,
      busy: syncing,
      onConfirm: confirmSnapshotRollback,
      onCancel: cancelSnapshotRollback
    }) : null,
    // 回退到某个提交之前的确认。与快照回滚同一个理由：整份覆盖本机、不经过仓库。
    // 它说的是一件快照回滚不会说的事——远端不动，别的机器不受影响。
    commitConfirm ? h(CommitRestoreModal, {
      commit: commitConfirm,
      t,
      busy: syncing,
      onConfirm: confirmCommitRestore,
      onCancel: cancelCommitRestore
    }) : null,
    // 历史分叉的裁决。备份在写入前停下，什么都没推、什么都没改；
    // 两条路都不可逆（覆盖仓库 / 丢掉本机那份），所以必须由用户点名一边。
    divergence ? h(DivergenceModal, {
      divergence,
      t,
      busy: syncing,
      onResolve: resolveDivergence,
      onCancel: cancelDivergence
    }) : null,
    // 真正在跑的恢复/回滚。它不可关闭，因为面板关闭时 Host 不会停；
    // 模态框直说这一点，而不是给一个不会起作用的控件。
    restoreDialogOpen ? h(RestoreProgressModal, {
      t,
      rollback: restoreDialogIsRollback,
      line: progress !== null ? progress : backgroundProgress !== null ? backgroundProgress : ""
    }) : null,
    // 只在没有别的事情时显示：叠在运行中动作上、或压在待决冲突上的模态框
    // 会和那块屏幕抢同一块视线，而冲突是必须先处理的那个。
    !interruptedDismissed && !syncing && !restoreDialogOpen && !(conflicts && conflicts.length > 0) && interrupted !== null ? h(InterruptedRestoreModal, {
      ids: interrupted,
      t,
      busy: syncing,
      onRollback: () => {
        void rollbackAll(interrupted);
      },
      onDismiss: () => setInterruptedDismissed(true)
    }) : null,
    // 冲突选择：恢复停在半路时自动弹出，选完边之前不可关闭。
    // 它不属于任何标签页——从哪个页发起的恢复，就该在哪里看到待决的决定。
    conflicts && conflicts.length > 0 && !restoreDialogOpen ? h(ConflictModal, {
      panel,
      t,
      onClose: closeConflictDialog
    }) : null,
    // 动作结果：恢复/回滚/备份真正做完、且确实有账目可看时自动弹出。
    // 同样跨标签页——报告跟着动作走，不跟着用户当时停在哪一页走。
    resultDialog && !conflicts && !restoreDialogOpen ? h(ActionResultModal, {
      result: resultDialog,
      panel,
      t,
      onClose: closeResultDialog
    }) : null
  );
}

// src/client/index.js
var SECTION_ID = "settings-sync";
var GITHUB_PATH = "M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12";
function SectionIcon(props) {
  const size = typeof props?.size === "number" ? props.size : 16;
  return h(
    "svg",
    {
      xmlns: "http://www.w3.org/2000/svg",
      viewBox: "0 0 24 24",
      width: size,
      height: size,
      fill: "currentColor",
      "aria-hidden": "true",
      focusable: "false",
      style: { display: "block", opacity: props?.active === false ? 0.75 : 1 }
    },
    h("path", { d: GITHUB_PATH })
  );
}
var inject = [
  "slots",
  "locale",
  "configForms",
  "remote",
  "remote.settings",
  "remote.directoryPicker"
];
function apply(ctx) {
  ctx.effect(
    () => ctx.locale.register(NS, messages),
    "settings-sync: locale"
  );
  const readers = createReaders(ctx);
  return ctx.slots.inject("settings.section", () => {
    const disposeSection = ctx.slots.register(
      {
        name: "settings.section",
        id: SECTION_ID,
        order: 30,
        label: () => ctx.locale.bind(NS)("nav"),
        locale: NS,
        inject: () => ({ ...readers })
      },
      SettingsSection
    );
    let disposeIcon;
    try {
      disposeIcon = ctx.slots.inject(
        "settings.section.icon",
        () => ctx.slots.register(
          {
            name: "settings.section.icon",
            id: SECTION_ID,
            locale: NS
          },
          SectionIcon
        )
      );
    } catch (error) {
      try {
        console.error("[settings-sync] settings nav icon registration failed:", error);
      } catch (ignored) {
      }
    }
    return () => {
      if (typeof disposeIcon === "function") disposeIcon();
      if (typeof disposeSection === "function") disposeSection();
    };
  });
}
    return module.exports;
  },
});
