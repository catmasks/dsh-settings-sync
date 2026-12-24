// 面板与 Host 共享的常量。
//
// 凡是 Host 侧也有一份的（功能开关、定时档位），这里必须与 src/host/core/constants.js
// 保持一致；写错不会报错，只会让面板显示一个 Host 根本不认识的档位。

export const NS = "settings.settingsSync";
// 与 src/host/core/constants.js 的 PANEL_API_PREFIX 一一对应。
export const PANEL_API_PREFIX = "/api/settings-sync";
export const MIGRATION_TIMEOUT_MS = 30000;
export const MIGRATION_SETTLE_MS = 1200;
// 面板容忍心跳静止多久才判定动作已死。Host 每 PROGRESS_HEARTBEAT_MS（5 秒）重发一次，
// 即使某个包安装卡住也照发，所以真实恢复永远够不到这个上限；只有停止发布的 Host 才会。
// 留出数个周期，好让一次缓慢的 describe() 不会被误判为崩溃。
export const STALL_AFTER_MS = 45000;
export const FIELD_KEYS = [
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
  "errorLogEnabled",
];
// 分钟 -> 选项文案，0 表示关闭该线。备份与恢复两个选择器共用同一份列表，
// 两者都与 Host 的间隔常量保持一致。2 分钟用于调试/验收。
export const AUTO_BACKUP_OPTIONS = [
  [0, "autoBackupOff"],
  [2, "autoBackup2m"],
  [60, "autoBackup1h"],
  [180, "autoBackup3h"],
  [360, "autoBackup6h"],
  [720, "autoBackup12h"],
  [1440, "autoBackup24h"],
];
export const AUTO_BACKUP_VALUES = AUTO_BACKUP_OPTIONS.map(([value]) => value);
// 与 src/host/core/constants.js 的 FEATURE_IDS 一一对应：勾选哪一类，仓库里就有什么。
// 九类全部默认开启——都是用户想搬到另一台机器的偏好/工具，凭据在离开本机前已剥掉。
export const DEFAULT_FEATURES = {
  settings: true,
  plugins: true,
  mcp: true,
  prompts: true,
  skills: true,
  agentPresets: true,
  agentInstructions: true,
  ui: true,
  pluginData: true,
};
// 每项 = [配置键, 标题文案键, 说明文案键]。顺序与参考插件的分区一致。
export const FEATURE_LIST = [
  ["settings", "featureSettings", "featureSettingsHint"],
  ["plugins", "featurePlugins", "featurePluginsHint"],
  ["mcp", "featureMcp", "featureMcpHint"],
  ["prompts", "featurePrompts", "featurePromptsHint"],
  ["skills", "featureSkills", "featureSkillsHint"],
  ["agentPresets", "featureAgentPresets", "featureAgentPresetsHint"],
  ["agentInstructions", "featureAgentInstructions", "featureAgentInstructionsHint"],
  ["ui", "featureUi", "featureUiHint"],
  ["pluginData", "featurePluginData", "featurePluginDataHint"],
];
