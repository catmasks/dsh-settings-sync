/**
 * 全插件共用的常量与阈值。
 *
 * 不 import 任何东西、不做任何 I/O，因此每一层都可以安全引用它。
 */

/** profile patch 里的条目 id，也是配置面板用来识别本插件那一行的键。 */
export const PLUGIN_ID = "settings-sync";
/**
 * 面板运行时通道名 → `panel_channel` 表的键。
 *
 * 这些是 Host 与面板之间的活数据（状态、进度、结果、诊断、提交历史），
 * 不是用户配置：只落在插件私有存储域里，由同源 HTTP 通道读写，
 * 绝不写进 profile 的 patch 文件。键用 snake_case 以兼容存储后端的文件名约束。
 */
export const PANEL_CHANNELS = Object.freeze({
    syncState: 'sync_state',
    syncResult: 'sync_result',
    syncProgress: 'sync_progress',
    credentialState: 'credential_state',
    gitEnvironment: 'git_environment',
    commits: 'commits',
    openLogsState: 'open_logs_state',
});
/**
 * 旧版本曾写进配置文件的运行时字段。启动迁移时从 profile override 中删除，
 * 配置里从此只留下用户可编辑的配置项。
 */
export const LEGACY_CONFIG_CHANNELS = Object.freeze([
    ...Object.keys(PANEL_CHANNELS),
    'actionRequest',
    'gitProbeTrigger',
    'openLogsTrigger',
]);
/** 面板↔Host 的同源 HTTP 通道前缀。客户端常量需与之对齐。 */
export const PANEL_API_PREFIX = '/api/settings-sync';
/** 面板 POST 请求体的硬上限（字节）。 */
export const PANEL_API_MAX_BODY_BYTES = 64 * 1024;
/** 存储域名，落盘为 `storages/dsh_settings_sync.json`。 */
export const DOMAIN_NAME = "dsh_settings_sync";
/** 状态记录的 schema 版本。 */
export const SCHEMA_VERSION = 1;
/** 存储域版本；新增表不需要升版本，改动已有表结构才需要。 */
export const DOMAIN_VERSION = 0;
/**
 * 插件清单单独计版本。
 *
 * 它是独立文件、形状也独立，改 manifest 的 schema 不该顺带让它失效——反之亦然，
 * 否则恢复会因为一个不相干的原因被挡下。
 */
export const INVENTORY_SCHEMA_VERSION = 1;
/** 新建仓库时使用的分支名。 */
export const DEFAULT_BRANCH = "main";
/**
 * 工作目录下的两个子目录。
 *
 * 一个根目录装两条完全独立的路线：`remote` 是 git 工作区（有 `.git`、会被推送），
 * `local` 是纯本地历史（快照，永不联网）。分开的理由不是好看：快照放在 git 工作区
 * 里面，就必须靠 `.git/` 来躲开 `git status` 和 `git add`，那是借用别人的私有目录；
 * 而且一旦用户把工作区指到别处、或直接删掉 `.git` 重来，历史会跟着一起没。分成两个
 * 同级目录后，本地历史的存活与远端仓库彻底无关。
 */
export const REMOTE_DIR = "remote";
export const LOCAL_DIR = "local";
/** 空 hooks 目录（相对**远端**子目录）：用 `core.hooksPath` 指到这里，避免执行工作区里的钩子。 */
export const NO_HOOKS_DIR = ".settings-sync/no-hooks";
/**
 * 本地快照目录（相对**本地**子目录）。
 *
 * 它和远端工作区没有任何关系：不需要仓库地址、不需要凭据助手、不会被 `git add`
 * 带上，也不会因为远端仓库被重建而消失。整个工作目录搬家时它跟着一起搬。
 */
export const SNAPSHOT_DIR = "snapshots";
/**
 * 错误日志目录（相对**本地**子目录）。
 *
 * 放在 `local` 而不是 `remote`：日志是本机排查用的东西，进 git 会被推到远端，
 * 既污染仓库又可能把别的机器的现场混进来。`local` 本来就不参与推送。
 */
export const LOG_DIR = "logs";
/** 错误日志文件名。滚动后的旧文件是同名加 `.1`、`.2`。 */
export const ERROR_LOG_FILE = "settings-sync.log";
/** 单个日志文件的上限（5 MB）。超出就滚动，最旧的被丢弃。 */
export const MAX_ERROR_LOG_BYTES = 5 * 1024 * 1024;
/**
 * 滚动保留的文件份数（含当前正在写的这份）。
 *
 * 3 份 × 5 MB = 最多 15 MB。只留当前文件的话，刚滚动完就看不到上一次失败的
 * 现场；留太多又回到"日志悄悄占满磁盘"。3 份够看清"最近发生了什么"。
 */
export const ERROR_LOG_KEEP = 3;
/** 本地快照默认保留份数。可在面板上改，这是默认值。对齐参考插件祖先副本的默认保留数（10）。 */
export const DEFAULT_MAX_SNAPSHOTS = 10;
/** 远端历史默认保留条数（推送 + 恢复）。可在面板上改，这是默认值。 */
export const DEFAULT_REMOTE_HISTORY_LIMIT = 20;
/**
 * 首页「最近活动」默认展示条数。可在设置页改，这是默认值。
 *
 * 活动流把推送、恢复、快照三类事件按时间排在一起，一次操作可能连着一个快照，
 * 用户想回溯的时间跨度也更长，所以上限比单纯的远端历史更宽。
 */
export const DEFAULT_ACTIVITY_LIMIT = 50;
/**
 * 等宿主 Loader 稳定（reload 完成）的上限。
 *
 * 恢复在启用/停用插件、装包之后要等宿主 reload 完再写配置，否则手里的 entry
 * 会被换掉。正常 reload 是毫秒级；60 秒只是防止某个插件卡在启动里把恢复挂死
 * ——超时后照常往下写，写配置自己还有一次针对 reload 的重试兜底。
 */
export const SETTLE_TIMEOUT_MS = 60000;
/**
 * 等宿主稳定期间，多少毫秒上报一次「仍在等」。
 *
 * 这一步原本完全沉默，最长能静默一分钟。面板的心跳只管"进程还活着"，不管
 * "卡在哪一步"，所以用户看到的是"正在回滚"永远不动。定时上报把这个等待变成
 * 可观测的进度，也让"卡住"与"在等"在屏幕上区分得开。
 */
export const SETTLE_TICK_MS = 2000;
/**
 * 排队设置补写的去抖窗口。
 *
 * 一次插件安装会连着发好几个事件（安装落盘、reload、config-reload），每个都触发一次补写
 * 就是同一件事做三遍。200ms 足够把一串合并成一次，又短到用户点完「安装」几乎立刻就看到
 * 设置落进去——这条路径存在的意义正是"不用等重启"。
 */
export const PENDING_FLUSH_DELAY_MS = 200;
/**
 * 单个插件启用/停用的上限。
 *
 * 宿主的 `setBundleEnabled()` 没有任何超时：某个插件的 fiber 若卡在启动里，
 * 这个 Promise 可能永远不 settle，整个回滚就永久挂住——而心跳还在跳，面板
 * 既不会报错也不会解锁，看起来就是"一直正在回滚"。超时后跳过该项、记进
 * 跳过清单继续走，一次卡死的启用不该让整次回滚白费。
 */
export const ENABLE_TIMEOUT_MS = 30000;
/** 旧版本留下的提交信息。只用来识别历史提交，不再写入。 */
export const COMMIT_MESSAGE = "settings-sync: update sync data";
/**
 * 提交信息的前缀。
 *
 * 远端页直接读 git 提交记录，所以每次提交必须在 message 里写清"这是什么、第几版"：
 * 只靠时间戳无法区分备份与恢复，也无法知道哪一次对应 manifest 的哪个 revision。
 */
export const COMMIT_PREFIX = "settings-sync: ";
/**
 * 生成一次同步的提交信息。
 *
 * 形如 `settings-sync: backup r12`。`kind` 只可能是 backup/restore 两种——快照是纯本地
 * 操作，从不产生提交。`revision` 就是这次提交写进 manifest 的版本号，回退时据此定位。
 */
export function commitMessageFor(kind, revision) {
    const label = kind === "restore" ? "restore" : "backup";
    const number = Number.isInteger(revision) && revision >= 0 ? revision : 0;
    return `${COMMIT_PREFIX}${label} r${number}`;
}
/**
 * 可在面板上勾选的数据类别。
 *
 * 这是用户真正关心的粒度："我到底把什么搬到了另一台机器"。过去这里放的是
 * join/backup/restore 这些**动作**开关——关掉它们只会让按钮消失，既不改变备份
 * 内容，也不影响恢复，对用户毫无价值。现在换成九类数据，每一类都直接
 * 决定仓库里有没有对应的内容。
 *
 * 九类全部默认开启：它们都是用户想搬走的偏好/工具，且都不含凭据（凭据在离开
 * 本机前就被剥掉）。这不是"全都打开所以开关没用"——关掉任何一类，备份就真的
 * 不再包含它。
 */
export const FEATURE_IDS = Object.freeze([
  // 其他插件的显式配置（settings.yaml 的各个 namespace）。
  "settings",
  // 已装插件清单与 patch 行；恢复时据此把缺的包装上。
  "plugins",
  // MCP 服务器地址、命令、参数、env 键；凭据已过滤。
  "mcp",
  // System Prompt / Plan Mode 提示词。
  "prompts",
  // ~/.dsh/skills 下的技能文件。
  "skills",
  // ~/.dsh/.agent-presets 下的 Agent 预设。
  "agentPresets",
  // ~/.dsh/AGENTS.md 全局指令。
  "agentInstructions",
  // UI 类 namespace（localStorage 不迁移，只记迁移说明）。
  "ui",
  // 插件私有配置文件（如 dsh-pet 的 main-config.jsonc）：不在 settings 的
  // override 行里，只能按用户配置白名单从 DSH_HOME/<插件>/ 下读。
  "pluginData",
]);
/** 九类数据全部默认开启。 */
export const DEFAULT_FEATURE_FLAGS = Object.freeze(
  Object.fromEntries(FEATURE_IDS.map((id) => [id, true])),
);
/**
 * 参与"是否有东西可同步"判断的同步层。
 *
 * 取值就是 manifest 条目里的 kind，也正好是九类数据类别。二者刻意共用一套 id：
 * "勾选了这一类"和"manifest 里有没有这一层"必须是同一件事，不能各写一张表然后
 * 慢慢漂移。
 */
export const SYNC_LAYER_IDS = FEATURE_IDS;
/**
 * 自动恢复遇到冲突时的处理方式。
 *
 * `local` = 本机优先（默认）：冲突项保留本机，其余照常恢复；`prompt` = 弹窗裁决：
 * 有冲突就跳过这次自动恢复，留给面板上的人工选择。手动恢复**永远**弹窗裁决，
 * 不受这个设置影响——用户既然亲自点了恢复，就该看到冲突再决定。
 */
export const POLICIES = Object.freeze(["local", "prompt"]);
/**
 * 自动备份间隔（分钟），0 表示关闭该方向。
 *
 * 面板与 Host 调度器共用这一份清单，保证两边提供的选项不会漂移。
 */
export const AUTO_BACKUP_INTERVALS = Object.freeze([
  // 2 分钟只用于调试/验收：装完改完能立刻看到一轮定时任务跑起来。
  0, 2, 60, 180, 360, 720, 1440,
]);
/** 自动恢复间隔（分钟）；单独一份清单，便于以后只调一个方向。 */
export const AUTO_RESTORE_INTERVALS = Object.freeze([
  0, 2, 60, 180, 360, 720, 1440,
]);
/**
 * 其他插件设置的存放前缀，一个 profile 条目一个文件。
 *
 * 条目 id 同时写进文件名和文件内容：为路径做清洗是有损的，恢复时必须靠内容
 * 才能确定这份设置属于谁。本插件自己那一行永不写入这里——仓库、工作区、分支
 * 都是本机专属，同步过去只会和正在被恢复的机器打架。
 */
export const FOREIGN_SETTINGS_PREFIX = "settings/plugins/";
/** 被剔除的键名清单，写进仓库是为了让"跳过了一个 token"可见，而不是看起来什么都没备份。 */
export const EXCLUDED_SETTINGS_PATH = "settings/excluded.json";
/**
 * MCP 连接定义，整个集合一个文件。
 *
 * 一条连接只有作为完整记录（传输方式 + 目标 + 参数）才有意义，按字段拆开会让
 * 部分恢复产出一条根本起不来的连接。凭据在写入前已移除，见
 * src/host/mcp/mcp-connections.js。
 */
export const MCP_CONNECTIONS_PATH = "mcp/connections.json";
/** 提示词：System Prompt / Plan Mode 段落。 */
export const PROMPTS_PATH = "prompts/prompts.json";
/** UI 偏好：只记 namespace 的迁移说明，localStorage 不迁移。 */
export const UI_NAMESPACE_PATH = "ui/namespaces.json";
/** Agent 全局指令：~/.dsh/AGENTS.md 的镜像。 */
export const AGENT_INSTRUCTIONS_PATH = "agent-instructions/AGENTS.md";
/**
 * 插件私有配置文件在仓库里的目录前缀。
 *
 * 相对 DSH_HOME 的白名单路径（如 `dsh-pet/main-config.jsonc`）会被映射到
 * `plugin-data/<路径>`。恢复时按同一映射写回 DSH_HOME。
 */
export const PLUGIN_DATA_PREFIX = "plugin-data/";
/**
 * 默认同步的插件私有配置文件白名单（相对 DSH_HOME，正斜杠）。
 *
 * 只列"确实存在、且是用户偏好而非秘密"的文件。dsh-pet 的
 * `main-config.jsonc` 就是典型：宠物外观、语音、物理参数等全在这里，
 * 却不属于 settings 服务的 override 行，之前一直同步不到。
 * token 等敏感键在写入仓库前会被剥掉。
 */
export const DEFAULT_PLUGIN_DATA_PATHS = Object.freeze([
  "dsh-pet/main-config.jsonc",
]);
/** 连接器保存记录的存储域。 */
export const MCP_DOMAIN_NAME = "mcp_connector";
/** 连接器保存记录的表名。 */
export const MCP_CONNECTIONS_TABLE = "connections";
/**
 * 永不搬运的整行插件配置，即使它属于别的插件。
 *
 * 静默跳过：这些不是用户选过又丢了偏好，而是复制过去本身就错的运行状态，
 * 没什么可告知的。
 */
export const NON_SYNCED_ROWS = Object.freeze([
  // 首次运行向导的进度。新机器若继承 `step: "done"`，没看过引导的人永远看不到它。
  "ui-settings-account",
  // 内置会话日志的开关。日志本身在配置之外、从不参与同步，能传过去的只有
  // "我在另一台机器上关过日志"，不值得为此每台机器存一个文件。
  "session-log-deepseek",
]);
/**
 * 任意深度都要剥掉的叶子键，出站入站都剥。
 *
 * 这些是观测结果和身份信息，不是偏好：上游每次连接都会刷新的模型目录（在参考
 * profile 上占设置负载的 74%），以及当前登录者的账号 id。两个方向都静默丢弃
 * ——缓存不是用户设置的东西，没什么好告知的。
 *
 * `__jsExpr` 故意不在这里：它可执行，所以属于"拒绝"而不是"丢弃"，带它的负载
 * 会被整份拒收。
 */
export const NON_SYNCED_KEYS = Object.freeze([
  "lastCatalog",
  "accounts",
  "memberAccountIds",
  "accountId",
  "pat",
]);
/** 控制文件：只用来校验和作为哈希依据，永不写回 DSH 配置。 */
export const MANIFEST_PATH = "manifest.json";
/**
 * 记录下来的包集合。
 *
 * 与其他同步文件不同，恢复时它不会被写进本地工作区：它描述该装什么，
 * 不属于本机状态。
 */
export const INVENTORY_PATH = "inventory.json";
/**
 * 旧版每机器快照前缀。
 *
 * 由"设置层还携带本插件自身配置"的旧版本写入，保留常量只是为了让恢复知道跳过
 * 这些文件，而不是把它们写进工作区。
 */
export const LEGACY_MACHINE_PREFIX = "settings/machines/";
/**
 * 旧版共享文件，只装过启用状态冲突策略。
 *
 * 恢复时仍能识别，避免已有的仓库被无声废弃，但不再写入——它装的那个键现在
 * 属于本机。
 */
export const LEGACY_SHARED_PATH = "settings/shared.json";
/** 单条 git 命令的超时。 */
export const GIT_TIMEOUT_MS = 60_000;
/** 单条 git 命令 stdout/stderr 的采集上限。 */
export const MAX_STDIO_BYTES = 256 * 1024;
/** 单个同步文件的大小上限。 */
export const MAX_FILE_BYTES = 512 * 1024;
/**
 * 一次同步所有文件的总大小上限的**绝对天花板**。
 *
 * 这不是用户看到的那条线：真正的额度由设置页的「同步数据总量上限」
 * （`maxTotalMegabytes`，默认 4 MB）决定，采集与备份按它来收。这里留的是
 * 校验器自己不能越过的硬顶——它必须不小于面板允许的最大值，否则用户把额度
 * 调大之后，自己刚写的 manifest 反而过不了校验。
 *
 * 为什么不干脆去掉：远端仓库是不可信输入，一个声称有几百 GB 条目的 manifest
 * 会让恢复去逐个下载校验。硬顶是那道最后的闸。
 */
export const MAX_TOTAL_BYTES = 32 * 1024 * 1024;
/**
 * 一次性拷贝整个工作区（旧快照搬迁、工作区迁移）的安全上限。
 *
 * 与 `MAX_TOTAL_BYTES` 分开：那几个是"同步数据有多少"，这个是"一次文件系统
 * 拷贝最多搬多少"。用户把同步额度调到 32 MB 不该顺带允许一次 32 MB 的目录搬运。
 */
export const MAX_COPY_BYTES = 4 * 1024 * 1024;
/** 设置页「同步数据总量上限」的默认值（MB）。 */
export const DEFAULT_MAX_TOTAL_MEGABYTES = 4;
/** 设置页「同步数据总量上限」允许的最小值（MB）。 */
export const MIN_MAX_TOTAL_MEGABYTES = 1;
/** 设置页「同步数据总量上限」允许的最大值（MB），必须与 `MAX_TOTAL_BYTES` 对齐。 */
export const MAX_MAX_TOTAL_MEGABYTES = 32;
/** rollback 表保留的最近记录数。 */
export const MAX_ROLLBACK_ENTRIES = 20;
/** journal 表保留的最近记录数。 */
export const MAX_JOURNAL_ENTRIES = 20;
/** 待写入设置表的条数上限，防止反复恢复从未安装的插件把存储撑大。 */
export const MAX_PENDING_SETTINGS_ENTRIES = 50;
/**
 * 动作执行期间 Host 重发进度的间隔。
 *
 * 安装一个包可能卡住好几分钟而不产生新进展，而面板是靠这个心跳有没有动来
 * 判断"还在干活"，所以它必须持续跳动。
 */
export const PROGRESS_HEARTBEAT_MS = 5_000;
/**
 * 落盘的「正在进行的动作」多久算新鲜。
 *
 * 装包触发的宿主 reload 会把本插件整个重建，发起动作的那个实例连同它的心跳定时器
 * 一起消失；新实例只能靠磁盘上这条记录的 `beatAt` 判断前任是否还在干活。取值明显
 * 大于 `PROGRESS_HEARTBEAT_MS`，是因为 reload 期间本来就收不到心跳，而一次 reload
 * 可能需要几十秒；又不能大得让一次崩掉的动作永久锁住面板。
 */
export const ACTIVE_ACTION_TTL_MS = 120_000;
/** 单个字符串值的长度上限。 */
export const MAX_TEXT_LENGTH = 16 * 1024;
/**
 * 冲突差异负载的总量兜底（字节）。
 *
 * 每条冲突都附**完整**差异，不做条数截断、也不做行数截断——用户要看清两边到底
 * 差在哪，才能决定保留哪一边。这里只在所有差异正文累计超过阈值时，才停止给后续
 * 冲突附正文（路径永远回传，并标明因过大未展示），防止一份异常大的文件把 volatile
 * 配置字段撑爆、拖死面板。4 MB 远大于正常场景（几十份插件配置），正常用户碰不到。
 */
export const MAX_CONFLICT_PAYLOAD_BYTES = 4 * 1024 * 1024;
/** 单个数组的元素上限。 */
export const MAX_ARRAY_LENGTH = 1000;
/** 单个对象的键数上限。 */
export const MAX_OBJECT_KEYS = 500;
/** 配置对象的嵌套深度上限。 */
export const MAX_DEPTH = 20;
/** 同步路径的长度上限。 */
export const MAX_PATH_LENGTH = 200;
/** 仓库 URL 的长度上限。 */
export const MAX_REPO_LENGTH = 500;
/** 记录的包数量上限，防止被手改或恶意的清单把恢复变成无休止的安装循环。 */
export const MAX_INVENTORY_ENTRIES = 200;
/**
 * 完整 git URL：`https://host/path.git`、`ssh://git@host/path.git`，
 * 或 scp 风格的 `git@host:path.git`。不允许控制字符、空白，也不允许 git 用户
 * 之外的内嵌凭据。
 */
export const REPO_URL_RE =
  /^(?:https?:\/\/[A-Za-z0-9.-]+(?::\d+)?\/[^\s]+|ssh:\/\/git@[A-Za-z0-9.-]+(?::\d+)?\/[^\s]+|git@[A-Za-z0-9.-]+:[^\s]+)$/;
/** 机器 id 只允许小写十六进制与连字符（UUID 的形状）。 */
export const MACHINE_ID_RE = /^[0-9a-f-]+$/;
/** 同步路径允许出现的字符。 */
export const SAFE_PATH_RE = /^[A-Za-z0-9_./-]+$/;
/**
 * 指向密钥库或密钥文件的路径，在任何内容被读取之前就整份拒绝。
 *
 * 字段级过滤在这里没用：一个 .pem 文件本身就是密钥，每一个字节都是；名为
 * `vault` 的目录按定义就是放凭据的地方。这是黑名单的"整文件"那一半，"值"那一半
 * （被粘进配置的 PEM 块）在 manifest.js 里。
 */
export const SECRET_PATH_RE =
  /(?:^|\/)(?:vault|secrets?|credentials?)(?:\/|$)|\.(?:pem|key|p12|pfx|keystore|jks)$/i;
/** 键名命中即视为敏感，永不落盘。 */
export const DENYLIST_KEY_RE =
  /token|secret|password|api[_-]?key|private[_-]?key|authorization|credential/i;
/**
 * 私钥 PEM 块的起始标记。字段过滤只按"键名"拦，挡不住被粘进某个无害字段值里的
 * 整块私钥；任何文本/值里出现这个标记就整条拒绝，兑现 SECRET_PATH_RE 注释里
 * "值的那一半在 manifest.js"的承诺。
 */
export const PRIVATE_KEY_BLOCK_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/;
/** 值形如绝对路径、UNC 或家目录路径时，视为本机专属，不同步。 */
export const PATH_VALUE_RE = /^(?:[A-Za-z]:[\\/]|\\\\|[\\/~])/;
/** 允许执行的 git 子命令白名单。 */
export const GIT_SUBCOMMANDS = Object.freeze([
  "init",
  "remote",
  "fetch",
  "show",
  "add",
  "commit",
  "push",
  "rev-parse",
  "status",
  "ls-remote",
  "config",
  // 历史接续：每台机器的工作区仓库都是各自 init 的，首个提交是无父的根提交，
  // 与远端没有共同祖先，直接 push 会被 git 以 non-fast-forward 拒绝。
  // 这两个子命令用来先判定、再把本地新提交接到远端历史之上。
  // 仍然不含 pull / merge / rebase / checkout：这里只做"把指针挪到远端 HEAD"，
  // 绝不把远端内容合并进工作区，也不碰工作区里的文件。
  "merge-base",
  "reset",
  // 全量覆盖时把仓库里已经不该存在的路径从索引里摘掉。只允许 `--cached`：
  // 它动的是索引，不碰工作区，本机文件一个都不会丢。
  "rm",
  // 只读：列出索引里真正被跟踪的路径。差集必须拿它算，不能拿 manifest 算——
  // 历史遗留的孤儿文件（旧版本写过、后来 manifest 不再列）只能靠索引看见。
  "ls-files",
  // 只读：列出某次提交里实际存在的文件。manifest 之外的"孤儿"文件（旧版本写过、
  // 后来清单不再列，典型如整个 skills/ 目录）只能靠它看见，恢复时据此补登记。
  "ls-tree",
  // 只读：远端页的历史直接来自提交记录，配了仓库地址就能看，不依赖本机同步过。
  // 只取列表与提交信息，不读文件内容（内容走 `show <sha>:<path>`，已在白名单里）。
  "log",
]);
/**
 * 没有配置 git credential helper 时显示的提示。
 *
 * 只做只读检查：插件从不代为配置 helper（名字各平台不同），也从不接触凭据值。
 */
export const CREDENTIAL_HELPER_HINT =
  "未配置 git credential helper，无法访问私有仓库。请执行一次 git config --global credential.helper <helper>；插件不会代为配置，也不接触凭据值。";

/**
 * 九类数据在仓库里的目录/文件前缀，和 FEATURE_IDS 一一对应。
 *
 * 放在文件末尾，确保引用到的 INVENTORY_PATH / MCP_CONNECTIONS_PATH 等都已声明。
 */
export const DATA_PATHS = Object.freeze({
  settings: FOREIGN_SETTINGS_PREFIX,
  // 插件清单与启用状态共用 `plugins/` 前缀：一个是"装了什么"，一个是"开没开"，
  // 恢复时要一起处理，勾选一处把两样都带上。
  plugins: "plugins/",
  mcp: MCP_CONNECTIONS_PATH,
  prompts: PROMPTS_PATH,
  skills: "skills/",
  agentPresets: "agent-presets/",
  agentInstructions: AGENT_INSTRUCTIONS_PATH,
  ui: UI_NAMESPACE_PATH,
  pluginData: PLUGIN_DATA_PREFIX,
});
