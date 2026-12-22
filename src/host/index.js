/**
 * Bundle 入口：声明 Config，把注入的服务接到纯端口上，并挂载 settings-sync 的功能集。
 * 所有重 I/O 都惰性初始化，好让没配置过的插件仍能加载、功能开关仍可用。
 * 不直接写 profile 文件，不调 pnpm，不处理凭据。
 */
import s from '@deepseek-ai/schemastery';
import { promises as nodeFs } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
// 把 node:fs/promises 适配成状态层需要的窄 StateFs 接口。
// 每个方法原样转发参数，让 promise 拒绝与 Node 自己的路径校验与直接用 node:fs 时完全一致。
const fs = {
    mkdir: (path, options) => nodeFs.mkdir(path, options),
    readFile: (path, encoding) => nodeFs.readFile(path, encoding),
    writeFile: (path, data, encoding) => nodeFs.writeFile(path, data, encoding),
    // 错误日志是追加写：每次只多一行，不需要读回整个文件。
    appendFile: (path, data, encoding) => nodeFs.appendFile(path, data, encoding),
    // 原子写要用它把临时文件改名覆盖目标：断电时要么旧内容要么新内容，不会半截。
    rename: (from, to) => nodeFs.rename(from, to),
    // 可选的落盘加固。没有这两个也只是少了 fsync，原子性仍由 rename 保证。
    open: (path, flags) => nodeFs.open(path, flags),
    fsync: (handle) => handle.sync(),
    unlink: (path) => nodeFs.unlink(path),
    // 本地快照历史需要枚举与清理目录，所以这两个也要转发。
    readdir: (path, options) => nodeFs.readdir(path, options),
    rm: (path, options) => nodeFs.rm(path, options),
    // 旧布局搬迁要判断"目标是否已存在"，并且只搬普通文件。
    stat: (path) => nodeFs.stat(path),
    access: (path) => nodeFs.access(path),
};
import { ACTIVE_ACTION_TTL_MS, DEFAULT_ACTIVITY_LIMIT, DEFAULT_BRANCH, DEFAULT_MAX_SNAPSHOTS, DEFAULT_MAX_TOTAL_MEGABYTES, DEFAULT_PLUGIN_DATA_PATHS, FEATURE_IDS, LOCAL_DIR, LOG_DIR, MAX_MAX_TOTAL_MEGABYTES, MIN_MAX_TOTAL_MEGABYTES, PENDING_FLUSH_DELAY_MS, POLICIES, PROGRESS_HEARTBEAT_MS, SETTLE_TICK_MS, SETTLE_TIMEOUT_MS, } from './core/constants.js';
import { createAutoBackup, createAutoRestore, normalizeAutoSchedules } from './sync/auto-backup.js';
import { fail, isSyncError, redactError } from './core/errors.js';
import { readFeatureFlags } from './core/feature-registry.js';
import { parseActionRequest, resolveAction } from './panel/actions.js';
import { createGitTransport } from './sync/git-transport.js';
import { createLocalState } from './sync/local-state.js';
import { createDshWriter } from './dsh/dsh-writer.js';
import { createDataCollectors } from './dsh/data-categories.js';
import { createOrchestrator } from './sync/orchestrator.js';
import { readMcpConnections, writeMcpConnections } from './mcp/mcp-store.js';
import { sanitizeCommits, sanitizeConflictDetails, sanitizeInstallReport, sanitizePreview, sanitizeSkippedSettings, sanitizeSyncGaps, sanitizeSnapshots } from './panel/install-report.js';
import { defaultWorkspacePath, resolveDshHome } from './core/setup-check.js';
import { createDetachedScope } from './core/async-scope.js';
import { buildCredentialFailureState, buildCredentialState } from './panel/credential-state.js';
import { retryAsync } from './core/retry.js';
import { createDomainSpec } from './core/store-spec.js';
import { createDshVersionReader, readPluginVersion } from './core/app-version.js';
import { createErrorLog } from './core/error-log.js';
import { createLogOpener } from './core/open-logs.js';
import { createPublishGuard } from './core/publish-guard.js';
import { createRunGate } from './core/run-gate.js';
export const name = 'settings-sync';
export const inject = ['configEditor', 'pluginManager', 'storageDomain', 'subprocess'];
export const Config = s.object({
    // 所有字段都是 volatile：设置 UI 通过 dsh-settings 的 configForms 写入，它只接受
    // volatile 路径，也只把 volatile 字段投影进快照（dsh-settings 里的 isVolatilePath /
    // volatileForm）。非 volatile 字段在面板里既看不见也写不了。
    // Host 监听 loader/volatile-update，在这些字段变化时重建 orchestrator 并重排定时备份，
    // 效果等同于一次 fiber 重载，但不需要真的重载。
    workspacePath: s.string().default('').volatile(),
    repo: s.string().default('').volatile(),
    branch: s.string().default(DEFAULT_BRANCH).volatile(),
    // 定时备份间隔（分钟），0 表示关闭。只认 AUTO_BACKUP_INTERVALS 里的值（未知值等于关闭）。
    // volatile 是为了让 UI 能写；loader/volatile-update 监听器会在变化时重启调度器。
    autoBackupInterval: s.number().default(0).volatile(),
    // 定时恢复间隔（分钟），0 表示关闭。与备份间隔分开，因为两个方向都可能需要无人值守。
    // 两个都可以是 0：此时插件只在用户点按钮时动作。
    autoRestoreInterval: s.number().default(0).volatile(),
    // 本地快照最多保留几份（默认 10）。只有自动推送与手动快照会占这个名额。
    maxSnapshots: s.number().default(DEFAULT_MAX_SNAPSHOTS).volatile(),
    // 首页「最近活动」最多保留/展示几条（默认 50）。它同时是历史的保留上限与展示上限：
    // 两个数字分开会让"保留了 50 条但只显示 20 条"变成一件没法解释的事。
    activityLimit: s.number().default(DEFAULT_ACTIVITY_LIMIT).volatile(),
    // 一次同步最多收多少 MB 数据（默认 4）。它是硬上限：采集时一旦会超过就整次
    // 备份失败，不会"收满就停"——半个备份比没有备份更危险，用户要到另一台机器
    // 恢复之后才会发现技能不全，而那时原始数据可能已经被覆盖了。manifest 按同一
    // 数字二次校验总量。单位取 MB 而不是字节：面板上是人填的数字，字节太长且易错。
    // volatile 是为了面板可写；loader/volatile-update 会重建端口与编排器。
    maxTotalMegabytes: s.number().default(DEFAULT_MAX_TOTAL_MEGABYTES).volatile(),
    // 所有面板动作的唯一请求通道。面板在这里写一个 JSON 字符串 {nonce,id,arg}，Host 监听
    // 该路径，用动作白名单校验 `id`，执行它，并用同一个 nonce 把结果发布到 syncResult。
    // 只用一个字段（而不是每个动作一个），一次点击就是一次原子写入，新增动作也不必加字段。
    actionRequest: s.string().default('').volatile(),
    // 只给 UI 的读取通道：描述当前基线与任何被中断的同步，面板据此提供 join/回滚，
    // 无需命令层。
    syncState: s.string().default('').volatile(),
    // 只给 UI 的反馈通道：立即备份结算后，Host 在这里写 JSON 字符串 {nonce,ok,message,at}。
    // 面板轮询 settings.describe() 读回（自定义的 Host->Client 事件无法转发）。
    // volatile 是为了经 configForms 可读可写，并且不会混进同步数据。
    syncResult: s.string().default('').volatile(),
    // 只给 UI 的进度通道。恢复要经由 Host 自己的安装器逐个安装缺失的包，在全新机器上
    // 常常要几分钟——远超面板能事先定下的任何期限。因此动作运行期间 Host 在这里发布心跳
    // （{nonce, phase, total, done, current, at}），面板把"心跳还在动"当作"还在干活"，
    // 而不是去量总耗时。
    syncProgress: s.string().default('').volatile(),
    // 只给 UI 的诊断：JSON {ready,helpers,checkedAt}，说明本机 git 有没有 credential.helper。
    // 与 syncResult 一样是只读通道。`ready: null` 表示探测本身失败（未知，不是"缺失"）。
    credentialState: s.string().default('').volatile(),
    // 可选的 git 可执行文件绝对路径。留空表示从 PATH 自动探测，这也是本机其它 git 客户端
    // 的做法。volatile 是为了面板能设置它，并由 loader/volatile-update 监听器重建 git。
    gitExecutable: s.string().default('').volatile(),
    // 给面板"重新检测"按钮用的 volatile 触发器：写入一个新 nonce，Host 就会重新探测 git
    // 并重新发布 gitEnvironment。
    gitProbeTrigger: s.number().default(0).volatile(),
    // 只给 UI 的诊断：JSON {configuredExecutable,resolvedExecutable,version,error}，
    // 由 Host 发布，面板像读 syncResult 一样经 settings.describe() 读回。
    gitEnvironment: s.string().default('').volatile(),
    // 只给 UI 的历史通道：仓库里的提交记录（JSON 数组），最新的在前。
    // 与 syncState.history 不同，它来自 git 而不是本机的活动表，所以只要配了
    // 仓库地址就能看——包括别的机器推上去的版本，以及本机从未同步过的版本。
    commits: s.string().default('').volatile(),
    // 自动恢复遇到冲突时的处理方式：local = 本机优先（默认），prompt = 弹窗裁决。
    // 手动恢复永远弹窗裁决，不受这个字段影响。
    // volatile：这些字段通过 configEditor.edit() 原地生效。
    enabledStateConflictPolicy: s.string().default('local').volatile(),
    // 插件私有配置白名单：一行一条相对 DSH_HOME 的路径，默认覆盖 dsh-pet。
    // 留空表示用内置默认值。volatile：面板可增删；只有这里列出的文件会被读取与写回。
    pluginDataPaths: s.string().default('').volatile(),
    // 错误日志开关（默认开启）。记录动作、时间、失败原因、DSH 版本与插件版本，
    // 单文件上限 5 MB，超出滚动成 `.1`。关掉之后不再写新日志，已有日志保留。
    // 不放进 CONNECTION_PATHS：它不影响连接，改它不该重建 orchestrator 或重启调度器。
    errorLogEnabled: s.boolean().default(true).volatile(),
    // 给面板"打开日志"按钮用的 volatile 触发器：写入一个新 nonce，Host 就打开日志目录。
    // 它刻意不走 actionRequest 动作通道：那个通道会锁住整个面板、发心跳、写活动记录，
    // 对一个纯 spawn 的瞬时操作来说全是噪声，面板还会显示"正在同步"。
    openLogsTrigger: s.number().default(0).volatile(),
    // 只给 UI 的结果通道：JSON {ok, message?, at}，说明上一次"打开日志"成没成。
    // 与 syncResult 一样是只读的，面板轮询读回后给一句提示。
    openLogsState: s.string().default('').volatile(),
    features: s.object({
        // 面板上勾选的九类数据。键名与 FEATURE_IDS / manifest 的 kind 完全一致：
        // "勾选了这一类"和"manifest 里有没有这一层"必须是同一件事。
        // 全部默认开启：它们都是用户想搬到另一台机器的偏好/工具，凭据在离开本机前已剥掉。
        settings: s.boolean().default(true).volatile(),
        plugins: s.boolean().default(true).volatile(),
        mcp: s.boolean().default(true).volatile(),
        prompts: s.boolean().default(true).volatile(),
        skills: s.boolean().default(true).volatile(),
        agentPresets: s.boolean().default(true).volatile(),
        agentInstructions: s.boolean().default(true).volatile(),
        ui: s.boolean().default(true).volatile(),
        pluginData: s.boolean().default(true).volatile(),
    }),
});
function slotValue(slot, fallback) {
    const value = typeof slot?.get === 'function'
        ? slot.get()
        : slot;
    // `null` 与 `undefined` 同等对待：被清空的可选字段必须回落到默认值，而不是送给一个
    // 只拒绝 '' 的校验器。
    return value === undefined || value === null ? fallback : value;
}
/**
 * 把排队原因归类成面板能本地化的码。
 *
 * 队列里的 `reason` 是一句英文，而且往往是几天前那一代代码写下的。直接把它贴到
 * 中文面板上，用户看到的是"plugin is not installed on this machine"，而机器上
 * 那个插件明明已经装好——这正是"明明装了还说我未写入"的观感来源。归类之后面板
 * 说自己的语言，原文只作为补充。
 *
 * @param {unknown} reason 队列里记录的原因。
 * @returns {string} 稳定的原因码。
 */
function pendingReasonCode(reason) {
    if (typeof reason !== 'string' || reason === '')
        return 'unknown';
    if (reason.includes('not installed'))
        return 'not-installed';
    if (reason.includes('restart'))
        return 'restart';
    return 'unknown';
}
/**
 * 等宿主把 Loader 的挂起工作做完。
 *
 * 恢复的两段式依赖它：启用/停用插件与装包都会让宿主 reload，而宿主的
 * `configEditor.edit()` 要求传入的 entry 属于当前这一代——reload 一发生，手里
 * 的 entry 就作废，下一次写配置直接抛 `Configuration entry is no longer
 * available`（裸 Error，没有 code）。等 Loader 稳定后再写，就完全不存在
 * 跨代持有 entry 的问题，不必靠重试。
 *
 * `loader.await()` 会等 `getTasks()`（所有 entry 的 import 任务与 fiber 惯性）
 * 排空，正是 reload 完成的判定点。它只在等别的 fiber，不依赖我们自己的完成，
 * 所以从这里调用不会自我死锁。
 *
 * 超时是必须的：某个插件若卡在启动里，`await()` 会一直等下去，恢复看起来就
 * 永远停在"应用中"。宁可放行让写配置走它自己的重试，也不能让恢复挂死。
 *
 * @param {object} ctx 插件上下文。
 * @returns {(onTick?: (elapsedMs: number) => void) => Promise<void>} 等待函数。可选的
 *   `onTick` 在等待期间每隔 `SETTLE_TICK_MS` 被调一次，参数是已经等了多少毫秒；
 *   调用方用它把这段静默变成面板上可见的进度。
 */
function createSettleHost(ctx) {
    return async function settleHost(onTick = undefined) {
        const loader = ctx.get('loader');
        if (typeof loader?.await !== 'function')
            return;
        const startedAt = Date.now();
        let timer;
        let tick;
        const timeout = new Promise((resolve) => {
            timer = setTimeout(resolve, SETTLE_TIMEOUT_MS);
        });
        // 与超时定时器分开：超时是一次性的判定，心跳是持续的进度。
        if (typeof onTick === 'function') {
            onTick(0);
            tick = setInterval(() => onTick(Date.now() - startedAt), SETTLE_TICK_MS);
            tick.unref?.();
        }
        try {
            await Promise.race([loader.await(), timeout]);
        }
        catch {
            // 有插件启动失败时 `await()` 会抛。那不是恢复的错误：宿主已经把失败
            // 记进诊断，我们只需要继续，让能写的配置写进去。
        }
        finally {
            clearTimeout(timer);
            if (tick !== undefined)
                clearInterval(tick);
        }
    };
}
function forbiddenRoots(ctx) {
    const roots = ['DSH_HOME', 'DSH_PROFILE_DIR', 'DSH_INSTALL_DIR']
        .map((key) => process.env[key])
        .filter((value) => typeof value === 'string' && value.length > 0);
    const profileContext = ctx.get('profileContext');
    const dir = profileContext?.dir;
    if (typeof dir === 'string' && dir.length > 0)
        roots.push(dir);
    return roots;
}
export async function apply(ctx, config) {
    const configEditor = ctx.get('configEditor');
    const writer = createDshWriter({
        configEditor,
        pluginManager: ctx.get('pluginManager'),
    });
    // 五类文件形态的数据：采集端口挂在 writer 上（collectFiles 从 writer 取方法），
    // 写回端口单独存起来传给 orchestrator。
    //
    // homeDir 必须是 DSH 的数据目录（`~/.dsh`），不是操作系统的主目录：
    // 技能在 `<DSH_HOME>/skills`、全局指令在 `<DSH_HOME>/AGENTS.md`、Agent 预设在
    // `<DSH_HOME>/.agent-presets`。用 `os.homedir()` 会把这些路径全部指向不存在的
    // 地方，于是五层数据永远是空的——曾经就是这样丢掉了用户 105 个技能文件。
    // 面板给的 MB 数换算成字节，并夹到 [1, 32] MB。硬顶 MAX_TOTAL_BYTES 与
    // MAX_MAX_TOTAL_MEGABYTES 对齐，所以这里不必再和字节上限取 min。
    // 必须先于 dataPorts 定义：采集端口会惰性取它，写侧的 manifest 校验也用它。
    const getMaxTotalBytes = () => {
        const value = Number(slotValue(config.maxTotalMegabytes, DEFAULT_MAX_TOTAL_MEGABYTES));
        const mb = Number.isFinite(value)
            ? Math.min(MAX_MAX_TOTAL_MEGABYTES, Math.max(MIN_MAX_TOTAL_MEGABYTES, Math.trunc(value)))
            : DEFAULT_MAX_TOTAL_MEGABYTES;
        return mb * 1024 * 1024;
    };
    // 白名单为空时回落到内置默认路径；按行拆分、去空、去注释（`#` 开头）。
    const configuredPluginDataPaths = String(slotValue(config.pluginDataPaths, '') ?? '')
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== '' && !line.startsWith('#'));
    const dataPorts = createDataCollectors({
        fs,
        homeDir: resolveDshHome(),
        settings: ctx.get('settings'),
        patchPath: join(process.env.DSH_PROFILE_DIR ?? '', 'cordis.patch.yml'),
        // 上面已经是字节数，不要再换算一次。
        getMaxTotalBytes,
        pluginDataPaths: configuredPluginDataPaths.length > 0
            ? configuredPluginDataPaths
            : DEFAULT_PLUGIN_DATA_PATHS,
    });
    Object.assign(writer, dataPorts);
    const flags = () => readFeatureFlags(config);
    const getPolicy = () => {
        const policy = slotValue(config.enabledStateConflictPolicy, 'local');
        if (!POLICIES.some((allowed) => allowed === policy)) {
            fail('config', 'INVALID_POLICY', `enabledStateConflictPolicy must be one of ${POLICIES.join(', ')}`);
        }
        return policy;
    };
    // 错误日志：面板只显示"最近一次"失败，关掉 DSH 再打开就没了，无人值守的定时
    // 失败更是连看一眼的机会都没有。这里把失败落成一份有界、脱敏的本地文件。
    //
    // 目录跟着配置走而不是缓存：用户可能随时改 workspacePath，而日志必须写在
    // 当前工作区里（旧的留在旧目录，不搬——它是历史，不是状态）。
    const dshVersion = createDshVersionReader();
    const pluginVersion = readPluginVersion();
    const errorLog = createErrorLog({
        fs,
        getDir: () => join(slotValue(config.workspacePath, '') || defaultWorkspacePath(homedir()), LOCAL_DIR, LOG_DIR),
        // 默认开启：没有这个字段（老配置）也算开。
        isEnabled: () => slotValue(config.errorLogEnabled, true) !== false,
        getDshVersion: () => dshVersion(),
        getPluginVersion: () => pluginVersion,
    });
    // 「打开日志」：面板在浏览器里，打不开本地文件，所以这件事只能 Host 做。
    // 不用注入的 subprocess 服务：它按受管子进程管理，进程树挂在宿主 job 上，
    // 调用一结束文件管理器就被收掉——用户只会看到"已打开"而屏幕上没有窗口。
    const openLogs = createLogOpener({
        getDir: errorLog.dir,
        fs,
    });
    // 统一的失败落点：既进活动历史（面板可见），也进日志文件（可回溯）。
    // 两者各自吞掉自己的异常——历史写不进去不该让日志也丢，反之亦然。
    // 挂在编排器上而不是逐个调用点改：动作通道的 catch、两条定时线的 onError、
    // cancelRestore 全都已经走 recordFailure，一处包装就覆盖全部入口。
    function attachErrorLog(instance) {
        const base = instance.recordFailure.bind(instance);
        instance.recordFailure = async (kind, message) => {
            void errorLog.record(kind, message);
            return base(kind, message);
        };
        return instance;
    }
    let domain;
    let domainPromise;
    let orchestratorPromise;
    // 最近一次 initialize() 建出的本地状态句柄。动作的"正在跑"记录必须落在磁盘上，
    // 而 domain 每个 fiber 只能打开一次，所以句柄在这里留一份给动作分发用。
    let activeState;
    ctx.effect(() => async () => {
        // 接管看门狗必须跟着本实例一起停。它读的是磁盘上的心跳，而 reload 之后
        // 磁盘还在、本实例已经不再代表任何东西；留着它只会让一个已死的 fiber
        // 继续往 volatile 里写进度。
        if (adoptedWatchdog !== undefined) {
            clearInterval(adoptedWatchdog);
            adoptedWatchdog = undefined;
        }
        activeState = undefined;
        if (domain !== undefined)
            await domain.close();
    }, 'settings-sync:domain');
    // 域按名字预留，且每个 fiber 只能打开一次，所以保留一个句柄，并在 volatile 连接设置
    // 变化时在它之上重建 orchestrator。
    function getDomain() {
        domainPromise ??= ctx.get('storageDomain').open(createDomainSpec()).then((handle) => {
            domain = handle;
            return handle;
        });
        return domainPromise;
    }
    async function initialize() {
        const repo = slotValue(config.repo, '');
        // 空的仓库地址在这里**不**被拒绝。这个对象暴露的每个需要远端的能力都会自己拒绝
        // （transport 在每次触碰远端的调用里校验 URL），而只读诊断——跑的是哪个 git、有没有配
        // 凭据助手、本机基线是什么——必须在字段填好之前就能回答。
        // 正是当初在这里整体失败，才让"仓库框是空的"变成环境卡片上的一条错误。
        // 面板把 ~/.dsh-settings-sync 显示为默认位置，所以空字段必须解析到它，而不是让同步失败。
        const workspacePath = slotValue(config.workspacePath, '') || defaultWorkspacePath(homedir());
        const activeDomain = await getDomain();
        const state = createLocalState({
            domain: activeDomain,
            workspacePath,
            forbiddenRoots: forbiddenRoots(ctx),
            fs,
        });
        activeState = state;
        const transport = createGitTransport({
            subprocess: ctx.get('subprocess'),
            // git 只认识远端子目录：本地快照目录必须是它完全看不见的地方。
            workspacePath: state.remoteWorkspace,
            repo,
            branch: slotValue(config.branch, DEFAULT_BRANCH),
            gitExecutable: slotValue(config.gitExecutable, ''),
        });
        return attachErrorLog(createOrchestrator({
            transport,
            state,
            writer,
            flags,
            getPolicy,
            onProgress: publishProgress,
            // MCP 连接器的存储单元。直接读写 JSON 后端的文件，因为该域每个进程只能打开一次，
            // 而连接器已经持有它。
            mcp: {
                read: () => readMcpConnections({ homeDir: resolveDshHome(), fs }),
                write: (records) => writeMcpConnections({ homeDir: resolveDshHome(), fs, records }),
            },
            dataPorts,
            settleHost: createSettleHost(ctx),
            // 保留份数最少 5 份、最多 100 份：作为最后防线，即便配置被直接写坏，
            // 也不会把 0 或 1 传进去，把刚建立的退路立刻裁掉。
            getMaxSnapshots: () => {
                const value = Number(slotValue(config.maxSnapshots, DEFAULT_MAX_SNAPSHOTS));
                return Number.isInteger(value) && value >= 5 && value <= 100 ? value : DEFAULT_MAX_SNAPSHOTS;
            },
            getHistoryLimit: () => {
                const value = Number(slotValue(config.activityLimit, DEFAULT_ACTIVITY_LIMIT));
                return Number.isInteger(value) && value >= 5 && value <= 100 ? value : DEFAULT_ACTIVITY_LIMIT;
            },
            getMaxTotalBytes,
        }));
    }
    function orchestrator() {
        orchestratorPromise ??= initialize().catch((error) => {
            orchestratorPromise = undefined;
            throw error;
        });
        return orchestratorPromise;
    }
    const lazy = {};
    for (const method of ['status', 'join', 'backup', 'restore', 'cancelRestore', 'preview', 'resolve', 'rollbackPending', 'listPending', 'ensureLocalBaseline', 'snapshot', 'listSnapshots', 'restoreSnapshot', 'listHistory', 'listCommits', 'recordFailure', 'discardPendingSetting']) {
        lazy[method] = (...args) => orchestrator().then((instance) => instance[method](...args));
    }
    // 「打开日志」不走编排器，也不走动作通道：它不需要状态、不需要网络，只是一个子进程。
    // 动作通道会为此锁住整个面板、发心跳、写活动记录，用户会看到"正在同步"——
    // 而这里做的事跟同步毫无关系。改用 volatile 触发器（同 gitProbeTrigger），
    // 面板写一个 nonce，Host 打开日志并发布结果，全程不进入同步态。
    async function runOpenLogs() {
        try {
            await openLogs();
            await publishVolatile('openLogsState', JSON.stringify({ ok: true, at: Date.now() }));
        }
        catch (error) {
            const message = failureDetail(error, 'cannot open the log folder');
            lastPublishError = message;
            void errorLog.record('open-logs', message);
            try {
                await publishVolatile('openLogsState', JSON.stringify({ ok: false, message, at: Date.now() }));
            }
            catch {
                /* 结果发不出去时错误已经进日志，面板保留上一次的状态 */
            }
        }
    }
    // 定时备份：一个自我重排的定时器，绝不会让两次备份重叠。间隔是 volatile（UI 可写），
    // 下面的 loader/volatile-update 监听器在它变化时重启调度器。
    // 注意：String() 保证配置值不会混进任何错误文本。
    let lastAutoBackupError;
    let lastAutoRestoreError;
    // 定时恢复撞上的、需要人来裁决的冲突。
    //
    // 定时器没有地方弹窗，所以它只能把"要你决定的事"留在原地等人来看。以前这里只写一句
    // lastAutoRestoreError 就结束，面板上根本看不到冲突——用户选的是「弹窗裁决」，得到的
    // 却是静默跳过。把冲突本身（路径 + 两侧差异）发布出去，面板就能像手动恢复那样把
    // 冲突卡片弹出来，策略才真的按用户选的那样工作。
    let lastAutoConflicts;
    // 每次启动只跑一次的那个延迟设置回写的结果。与上面的调度器错误分开：它不是某次定时
    // 运行的失败，混进去会让面板把责任归到错的功能上。
    //
    // 只记"补写成功了 N 条"这件事：剩下的条目与各自的理由由 `pendingSettings` 列表
    // 自己表达，再复述一遍只会两边打架。
    let lastPendingFlush;
    // 回写失败的真正原因。单独一格：把"排队的配置没写进去"塞进 lastAutoBackupError
    // 会让面板把责任归到定时备份上——这个文件上方刚说过不能这么干。
    let lastPendingError;
    // 建立本机基线失败。它是启动路径上的另一件事，既不属于定时备份，也不属于排队
    // 配置；混进任何一格都会让面板把责任归到错的功能上。
    let lastStartupError;
    // 下面几格各自只属于一种失败，绝不复用 lastAutoBackupError：面板把那格标成
    // "定时备份失败"，把 publish 或配置重载的失败塞进去会让用户去查一个根本没坏的备份功能。
    let lastPublishError;       // volatile 通道（syncState/credential/git/commits/syncResult）发布失败
    // 发布去重：载荷里带时间戳（syncState 的 checkedAt、commits 的 at），若每轮都写，
    // 会形成 "发布 → 落盘 → config-reload → 再发布" 的自激闭环，宿主不停 reconcile
    // patches，整台 DSH 卡死。比较时剔除那些"这次读于何时"的字段，见 publish-guard.js。
    const syncStateGuard = createPublishGuard(['checkedAt']);
    const commitsGuard = createPublishGuard(['at']);
    // 排队队列是不是还有东西。config-reload 在每次 volatile 发布之后都会来一次，若每次都
    // 拉起 orchestrator 去查队列、只为得到"空"这个答案，代价白付。这个标记由
    // publishSyncState() 维护——它本来就每轮读一次队列。
    let pendingQueueNonEmpty = false;
    let lastConfigReloadError;  // 连接设置变化后重建 orchestrator 失败
    let lastActionError;        // 面板动作（join/backup/restore/resolve/...）失败
    let lastActionRecordError;  // 跨 reload 的落盘记账（写入/心跳/清理）失败
    // 两个间隔一起读，这样一次调度周期只花一次配置读取。0/0 是正常且受支持的状态：
    // 两条线都关，意味着插件只在用户点按钮时运行，这也是默认。
    //
    // 故意保持纯粹：它在每个调度周期都跑，所以绝不能写错误槽。那些槽属于失败的运行，
    // 不属于一个长期存在的配置状态。
    function readSchedules() {
        return normalizeAutoSchedules(slotValue(config.autoBackupInterval, 0), slotValue(config.autoRestoreInterval, 0));
    }
    // 跟踪正在执行的面板动作，避免重叠点击并发跑两个：join/restore/resolve 都会写文件与
    // 设置，两个并发运行会交错。所有动作共用一个槽，因为它们共享同一批资源、本来就该串行。
    let actionRun;
    // 跨所有来源的串行闸门：手动动作、定时备份、定时恢复、排队补写共用它。
    //
    // `actionRun` 只挡得住第二次点击；定时线到点了照样开跑，于是「用户正点恢复，
    // 定时备份同时推一个提交」真的会发生——两路同时写基线、同时 commitAndPush，
    // 轻则 non-fast-forward，重则把对方刚写的内容当成"本机已删除"扫掉。
    const runGate = createRunGate();
    const scheduler = createAutoBackup({
        getIntervalMinutes: () => readSchedules().backup,
        // 启动补跑要拿它和当前间隔比。域还没打开时返回 null（当作从没备份过），
        // 补跑会照常按周期排程，绝不会因为读不到时间就停摆。
        getLastRunAt: async () => {
            // 域是惰性打开的，真正启动时调度的那一刻 activeState 可能还没建出来。
            // 等一次 orchestrator（它内部会 initialize）再读，否则会把"还没读"误判成
            // "从没备份过"。
            await orchestrator();
            if (activeState === undefined || typeof activeState.readLastBackupAt !== 'function')
                return null;
            return activeState.readLastBackupAt();
        },
        // 只有定时（自动）推送才顺手生成本机快照；手动点「立即备份」不生成。
        //
        // 必须整体跑在 detachedScope 里：这个定时器可能是在某次 HMR 事务的调用栈里被
        // 排上的，AsyncLocalStorage 会把事务上下文传播给它，于是这里再调 configEditor.edit()
        // 就会撞上 dsh-hmr 的"事务不能嵌套"守卫。手动动作本来就包在 detachedScope 里，
        // 定时这条线以前漏了，才出现 `HMR transactions cannot be nested`。
        runBackup: () => detachedScope.run(async () => {
            // 到点了但正有别的同步在跑（用户手点恢复、另一条定时线、补写）：
            // 这一轮直接放弃。插进别人正在做的事中间会让两路同时写基线、同时推提交，
            // 代价远大于晚一个周期。跳过要留痕，否则面板上看起来像"定时备份从不运行"。
            const gate = await runGate.run(async () => {
                const outcome = await lazy.backup(undefined, { auto: true });
                // 本机从未与仓库同步过（卸载重装、全新机器）时，orchestrator 会在
                // auto 线上直接短路：首次同步的方向必须由人拍板，无人值守注定停在
                // 分叉询问上。每轮都发生，所以只更新状态行、不写活动历史——按调试
                // 间隔每 2 分钟记一条"失败"只会把时间线刷成错误墙；常驻提示
                // 由设置页的说明承担。手动备份或恢复一次后 lastSyncAt 落下，提示随之消失。
                if (outcome !== null && typeof outcome === 'object' && outcome.status === 'auto-blocked-until-first-sync') {
                    lastAutoBackupError = '定时备份未运行：请先手动备份或恢复一次，建立与仓库的同步关系';
                }
                // 定时备份没法向人提问。历史分叉必须由人拍板，所以这一轮如实上报并跳过，
                // 而不是猜一边去推——否则这台机器会安静地一次也备份不上去，而面板上
                // 没有任何东西说明原因。这与定时恢复对 needs-choice 的处理是同一条规则。
                else if (outcome !== null && typeof outcome === 'object' && outcome.status === 'needs-divergence-choice') {
                    lastAutoBackupError = '定时备份已跳过：本机与仓库的历史无关，需手动选择处理方式';
                    // 跳过也要留痕：无人值守时用户唯一能看到的就是首页时间线，
                    // 否则"自动备份一直没发生"这件事在面板上完全不可见。
                    try {
                        await lazy.recordFailure('backup', lastAutoBackupError);
                    }
                    catch { /* 历史只是记录，跳过原因已经上报过了 */ }
                }
                else if (outcome !== null && typeof outcome === 'object' && outcome.status === 'backed-up') {
                    lastAutoBackupError = undefined;
                }
                // 记下这次成功备份的时间。只有真的推上去（backed-up）才算——no-changes
                // 不是备份，拿它当"上次备份"会让补跑判断以为刚刚才备份过。
                if (outcome !== null && typeof outcome === 'object' && outcome.status === 'backed-up' && activeState !== undefined && typeof activeState.writeLastBackupAt === 'function') {
                    try {
                        await activeState.writeLastBackupAt(new Date().toISOString());
                    }
                    catch { /* 记账失败不该把一次成功的备份说成失败 */ }
                }
                return outcome;
            }, { mode: 'skip' });
            if (gate.skipped === true) {
                lastAutoBackupError = '定时备份已跳过：上一次同步还在进行中';
                await publishSyncState();
                return { status: 'skipped-busy' };
            }
            // 定时操作没有面板在轮询 syncResult，所以必须主动发布带最新历史的状态，
            // 否则用户打开面板时看到的还是上次手动刷新时的旧历史。
            await publishSyncState();
            return gate.value;
        }),
        onError: (error) => {
            // 没有注入 logger 服务，而秘密绝不能进日志。只留一条有界、脱敏的消息，
            // 在面板状态行里展示。
            lastAutoBackupError = isSyncError(error)
                ? error.message
                : 'auto-backup failed';
            // 定时备份失败同样要进活动时间线：首页回答的是"上次备份成没成"，
            // 只记手动操作会让无人值守的失败在时间线上凭空消失。写历史是附加动作，
            // 失败也不能盖掉已经上报的错误，所以整段吞掉异常。
            const message = lastAutoBackupError;
            void (async () => {
                try {
                    await lazy.recordFailure('backup', message);
                    await publishSyncState();
                }
                catch { /* 历史只是记录，失败已经上报过了 */ }
            })();
        },
    });
    // 恢复线按自己的间隔拉取仓库。它之所以存在，是因为"每小时备份"与"每小时接收变更"
    // 是两个不同的愿望，一台机器可能只想要其中一个。
    const restoreScheduler = createAutoRestore({
        getIntervalMinutes: () => readSchedules().restore,
        // 定时恢复没法向人提问，所以一个仍需要人来决定的结果，会在本轮上报并跳过，
        // 而不是猜一边去应用。`restore()` 已经按启用状态冲突策略解决了它能解决的部分，
        // 只有残余的会到这里。
        // 与定时备份同理：这个定时器也可能诞生在某次 HMR 事务的调用栈里，必须整段跑在
        // detachedScope 中，否则写设置时会撞上"事务不能嵌套"。
        runRestore: () => detachedScope.run(async () => {
            // 与定时备份同一条规则：忙就放弃这一轮。两路同时写会互相覆盖基线，
            // 而且恢复正在写设置时插进一次备份，会让备份读到半新半旧的镜像。
            const gate = await runGate.run(async () => {
                // 定时恢复无法提问：按策略自动裁决（本机优先）或跳过等待人工。
                const outcome = await lazy.restore(undefined, { auto: true });
                const status = outcome !== null && typeof outcome === 'object' ? outcome.status : undefined;
                if (status === 'needs-conflict-choice' || status === 'needs-choice') {
                    lastAutoRestoreError = '定时恢复已跳过：存在冲突，需手动选择处理方式';
                    // 把冲突原样带到面板：这是「弹窗裁决」在无人值守时的落点。
                    // 定时器不能弹窗，但它能让下一次轮询的面板自己把卡片弹出来。
                    lastAutoConflicts = Array.isArray(outcome?.conflicts) && outcome.conflicts.length > 0
                        ? {
                            conflicts: outcome.conflicts,
                            conflictDetails: Array.isArray(outcome?.conflictDetails) ? outcome.conflictDetails : [],
                            revision: typeof outcome?.revision === 'number' ? outcome.revision : null,
                        }
                        : undefined;
                }
                else if (status === 'restored' || status === 'installed' || status === 'up-to-date' || status === 'no-changes') {
                    lastAutoRestoreError = undefined;
                    lastAutoConflicts = undefined;
                }
                return outcome;
            }, { mode: 'skip' });
            if (gate.skipped === true) {
                lastAutoRestoreError = '定时恢复已跳过：上一次同步还在进行中';
                await publishSyncState();
                return { status: 'skipped-busy' };
            }
            // 同定时备份：定时恢复也要主动刷新状态，让远端页历史保持最新。
            await publishSyncState();
            return gate.value;
        }),
        onError: (error) => {
            lastAutoRestoreError = isSyncError(error)
                ? error.message
                : 'auto-restore failed';
            // 与定时备份同理：无人值守的失败也要在首页留痕。
            const message = lastAutoRestoreError;
            void (async () => {
                try {
                    await lazy.recordFailure('restore', message);
                    await publishSyncState();
                }
                catch { /* 历史只是记录，失败已经上报过了 */ }
            })();
        },
    });
    /**
     * @param {{ catchUp?: boolean }} [opts] 只有插件真正启动那一次传 `catchUp: true`；
     * 配置变更引起的重启不传，否则每改一次间隔都会多跑一次备份。
     */
    function startSchedulers(opts) {
        const schedules = readSchedules();
        if (schedules.backup > 0) {
            scheduler.start(opts);
        }
        if (schedules.restore > 0) {
            restoreScheduler.start();
        }
    }
    function stopSchedulers() {
        scheduler.stop();
        restoreScheduler.stop();
    }
    ctx.effect(() => {
        startSchedulers({ catchUp: true });
        return () => stopSchedulers();
    }, 'settings-sync:auto-sync');
    // 把立即备份的结果写回 volatile 的 syncResult 字段，好让设置面板轮询
    // settings.describe() 并显示真实结果。自定义的 Host->Client 事件无法转发
    // （ctx.remote.$on 有固定白名单），所以这个配置字段就是反馈通道。
    //
    // 这次写入不能跑在触发它自己的那个事务里。面板通过 configEditor.edit() 写
    // actionRequest，而 edit() 会把写入包进 hmr.runExclusive()；Loader 的协调随后在
    // 该事务仍开着的时候发出 loader/volatile-update。一次很快结算的同步（在任何远端 I/O
    // 之前就被守卫拒绝，例如缺凭据助手）会在那个窗口里走到这里，而嵌套的 edit() 再次
    // 请求 runExclusive()，会被直接拒绝——HMR 事务不能嵌套。推迟到一个宏任务并做有限次
    // 重试，让外层事务先提交。
    const SYNC_RESULT_ATTEMPTS = 5;
    const SYNC_RESULT_RETRY_DELAY_MS = 400;
    const SYNC_RESULT_ID = 'settings-sync';
    // 在 apply 期间捕获，此时没有活动的 HMR 事务，因此监听器里的写入可以逃出该事务的
    // 异步上下文。
    const detachedScope = createDetachedScope('settings-sync:sync-result');
    // 发布本插件配置条目里的一个 volatile 字段。逃出调用方的 HMR 事务（见上），并对普通
    // 的锁竞争做重试。
    function publishVolatile(field, serialized) {
        return detachedScope.run(() => retryAsync(async () => {
            const entry = configEditor.entries().find((candidate) => candidate.options?.id === SYNC_RESULT_ID);
            if (entry === undefined)
                throw new Error('settings-sync config entry is no longer available');
            await configEditor.edit(entry, (current) => ({
                ...(current !== null && typeof current === 'object' ? current : {}),
                [field]: serialized,
            }));
        }, { attempts: SYNC_RESULT_ATTEMPTS, delayMs: SYNC_RESULT_RETRY_DELAY_MS }));
    }
    function writeSyncResult(value) {
        return publishVolatile('syncResult', JSON.stringify(value));
    }
    /**
     * 把一次发布/动作失败压成一句可展示、不含凭据的文本。
     * SyncError 自带 stage/code 和已净化的消息；其它错误只有 message，必须过
     * redactError 才能进面板或错误槽——安装器/host 详情可能把带 token 的 URL
     * 原样塞进 message。
     */
    function failureDetail(error, fallback) {
        if (isSyncError(error))
            return error.message;
        const detail = redactError(error instanceof Error ? error.message : String(error));
        return detail === '' ? fallback : `${fallback}: ${detail}`;
    }
    // 进度走单独的字段，因为它描述的是仍在进行的工作：syncResult 只在动作结算时写一次。
    // nonce 把心跳与发起它的请求绑在一起，所以已结束动作的过期更新，永远无法让新动作看起来
    // 还活着。
    //
    // 面板不能靠流逝时间判断"还在干活"：在全新机器上装十几个包就是几分钟的 pnpm 运行，
    // 每个包都没有上限。它看的是 `at` 在动，所以即使某次安装卡住，心跳定时器也会继续重发
    // 最后一次更新。
    let activeActionNonce;
    // 当前 nonce 属于哪个动作。与同步状态一起发布，这样在恢复途中打开的面板，能显示与
    // 发起它的面板相同的不可关闭对话框——否则关掉再打开设置页，正在跑的恢复就会被藏在
    // 一个看起来空闲的面板后面。
    let activeActionId;
    let currentProgress;
    let lastProgressKey = '';
    let progressChain = Promise.resolve();
    function writeProgress(update, force = false) {
        if (typeof activeActionNonce !== 'number')
            return;
        const key = JSON.stringify({ nonce: activeActionNonce, ...update });
        if (!force && key === lastProgressKey)
            return;
        lastProgressKey = key;
        const payload = JSON.stringify({ nonce: activeActionNonce, id: activeActionId ?? null, ...update, at: Date.now() });
        // 发后不管，但串行：恢复绝不能等一个 UI 字段，而两次重叠写同一字段会互相竞争。
        progressChain = progressChain
            .then(() => publishVolatile('syncProgress', payload))
            .catch((error) => {
                // 发布失败就不能把这条更新算作"已发"：键停在原值会让后续心跳
                // 因去重而跳过同一条，这条进度永远到不了面板。留一条脱敏线索。
                if (lastProgressKey === key)
                    lastProgressKey = '';
                lastActionRecordError = redactError(error instanceof Error ? error.message : String(error));
            });
    }
    function publishProgress(update) {
        currentProgress = update;
        writeProgress(update);
    }
    // ---- 跨 reload 的动作记录 -------------------------------------------------
    //
    // 恢复/回滚的第一步就是装包或启用 bundle，而宿主会因此把本插件整个重建：
    // 发起动作的那个实例连同它的 `activeActionNonce` 一起被丢掉，新实例内存里
    // 什么都没有。旧实例并没有死——它的 async 函数还在跑，还在写配置——但它对
    // 「有没有动作在跑」的内存答案已经没人读得到了。
    //
    // 结果是新实例一挂载就发布 `running: false`，进度对话框当场消失、界面退回
    // 设置页，而后台还在写。用户看到的就是「插件装完弹窗就没了」。
    //
    // 所以把这条记录落盘（`active_action` 单行表）：旧实例每跳一次心跳就刷新
    // `beatAt`，新实例启动时读它，只要还新鲜就继续声称同一个动作在跑。
    // 判活只认 `beatAt`——旧实例被真的杀掉时心跳会停，`ACTIVE_ACTION_TTL_MS`
    // 之后自动放手，不会永久锁住面板。
    /** 读落盘记录，返回仍新鲜的那条；过期或读失败一律当作没有。 */
    async function readLiveActiveAction() {
        if (activeState === undefined)
            return null;
        try {
            const record = await activeState.readActiveAction();
            if (record === null || typeof record !== 'object')
                return null;
            const beatAt = Date.parse(String(record.beatAt));
            if (!Number.isFinite(beatAt))
                return null;
            if (Date.now() - beatAt > ACTIVE_ACTION_TTL_MS)
                return null;
            if (typeof record.nonce !== 'number' || typeof record.id !== 'string')
                return null;
            return record;
        }
        catch {
            // 读不到就当没有：宁可少显示一个对话框，也不能让面板永远锁着。
            return null;
        }
    }
    let adoptedWatchdog;
    /**
     * 接管之后盯着磁盘上的心跳。
     *
     * 新实例不是动作的执行者，它只是替上一代继续声称"还在跑"。上一代若真的
     * 死掉（进程被杀、异常逃逸），心跳会停，但新实例内存里的 nonce 不会自己
     * 消失——没有这个看门狗，面板就会永久锁在一张"正在恢复"的对话框后面。
     *
     * 判活的唯一依据是磁盘上的 `beatAt`，所以看门狗只读盘，不信任内存。
     */
    function watchAdoptedAction(nonce) {
        if (adoptedWatchdog !== undefined) {
            clearInterval(adoptedWatchdog);
            adoptedWatchdog = undefined;
        }
        let lastBeatAt;
        adoptedWatchdog = setInterval(() => {
            void (async () => {
                // 动作已经被本实例接管着往下跑了：不必再盯。
                if (activeActionNonce !== nonce)
                    return;
                const record = await readLiveActiveAction();
                if (record === null || record.nonce !== nonce) {
                    // 执行者写完了（或崩了）：放手，让面板不再显示这张对话框。
                    activeActionNonce = undefined;
                    activeActionId = undefined;
                    currentProgress = undefined;
                    lastProgressKey = '';
                    if (adoptedWatchdog !== undefined) {
                        clearInterval(adoptedWatchdog);
                        adoptedWatchdog = undefined;
                    }
                    // 顺手清掉过期的磁盘记录，免得下一个实例又把它当新鲜事捡起来。
                    try {
                        await activeState?.clearActiveAction();
                    }
                    catch {
                        /* best effort */
                    }
                    await publishSyncState();
                    return;
                }
                // `beatAt` 没动，说明执行者那一侧已经不再发任何东西了——它可能卡在
                // 某个不会返回的调用里，也可能只是发不出去（reload 之后旧实例持有的
                // 配置入口失效）。这时由本实例续一条通用进度，面板才不会在 45 秒后
                // 判定"没有结果"把手表停下。
                //
                // 只在 `beatAt` 停滞时补：执行者还活着的时候它自己在发具体阶段，
                // 这里再插一条会更含糊的文案，只会让进度行来回跳。
                if (record.beatAt === lastBeatAt)
                    writeProgress({ phase: 'working' }, true);
                lastBeatAt = record.beatAt;
            })();
        }, Math.max(2000, Math.floor(ACTIVE_ACTION_TTL_MS / 4)));
        adoptedWatchdog.unref?.();
    }
    /**
     * 启动时接管上一代实例留下的动作。
     *
     * 只在本实例还没有自己的动作时接管：同一实例里已经在跑的动作，比磁盘上
     * 那条记录新，也更权威。
     */
    async function adoptActiveAction() {
        if (typeof activeActionNonce === 'number')
            return;
        const record = await readLiveActiveAction();
        if (record === null)
            return;
        if (typeof activeActionNonce === 'number')
            return;
        activeActionNonce = record.nonce;
        activeActionId = record.id;
        watchAdoptedAction(record.nonce);
        // 接管之后立刻发布：面板可能正开着，等下一次 event 再发就太晚了。
        await publishSyncState();
    }
    // 发布面板在 join / 回滚 / 同步之间做判断所需的信息：本机基线（revision、是否曾建立过）
    // 以及任何被中断的同步。没有命令层之后，这是面板得知必须先选基线的唯一途径。
    async function publishSyncState() {
        let payload;
        try {
            const instance = await orchestrator();
            const status = await instance.status();
            const pending = await instance.listPending();
            // 本地快照列表与同步状态一起发布：它属于"本机现在有什么可回滚"，面板每次刷新
            // 状态都需要它。读失败只是列表为空，绝不能让整份状态读取失败。
            let snapshots = [];
            try {
                snapshots = sanitizeSnapshots(await instance.listSnapshots());
            }
            catch {
                snapshots = [];
            }
            // 操作历史（推送、恢复与快照）。读失败只当作空列表，不能让整份状态读取失败。
            let history = [];
            try {
                const result = await instance.listHistory();
                history = Array.isArray(result?.entries)
                    ? result.entries.filter((item) => item && typeof item.at === 'string' && (item.kind === 'backup' || item.kind === 'restore' || item.kind === 'snapshot' || item.kind === 'rollback')).map((item) => ({
                        id: typeof item.id === 'string' ? item.id : item.at,
                        at: item.at,
                        kind: item.kind,
                        revision: typeof item.revision === 'number' ? item.revision : null,
                        ok: item.ok !== false,
                        error: typeof item.error === 'string' && item.error !== '' ? item.error : null,
                    }))
                    : [];
            }
            catch {
                history = [];
            }
            // 排队等插件的配置。读的是队列本身，不是一个算完就不再变的字符串——
            // 插件装上之后队列会自己排空，提示因此跟着消失，不需要重启应用来"刷新"。
            let pendingSettings = [];
            let pendingReadOk = true;
            try {
                const result = await instance.listPendingSettings();
                pendingSettings = Array.isArray(result?.entries)
                    ? result.entries.filter((item) => item && typeof item.id === 'string').map((item) => ({
                        id: item.id,
                        reason: typeof item.reason === 'string' ? item.reason : null,
                        // 机器可读的原因。面板据此出本地化文案，而不是把一句英文原文
                        // 直接糊到中文界面上——那句话还常常是旧版本写下的。
                        code: pendingReasonCode(item.reason),
                    }))
                    : [];
            }
            catch {
                // 读队列失败 ≠ 队列为空。把它当成空会让补写调度永久关掉，
                // 用户只能重启应用——正是这个补偿机制要消灭的毛病。
                pendingReadOk = false;
                pendingSettings = [];
            }
            // 让补写调度知道"还欠着东西没有"。读失败时保守地认为可能有东西，
            // 空队列时它连 orchestrator 都不必拉起来。
            pendingQueueNonEmpty = !pendingReadOk || pendingSettings.length > 0;
            const revision = typeof status.baseline.revision === 'number' ? status.baseline.revision : 0;
            payload = {
                revision,
                // hasBaseline 决定面板是否显示 join UI。revision 为 0 意味着本机从未建立基线，
                // 此时推送会在仓库已有内容之上凭空造出 revision 1。
                hasBaseline: revision > 0,
                lastSyncAt: typeof status.baseline.lastSyncAt === 'string' ? status.baseline.lastSyncAt : null,
                remoteHead: status.remoteHead,
                pending: pending.map((id) => String(id)),
                // 恢复比启动它的面板活得更久。发布正在运行的动作，是刚打开的面板唯一能知道该保持
                // 进度对话框、而不是在 Host 仍在写入时看起来空闲的途径。
                action: {
                    id: typeof activeActionId === 'string' ? activeActionId : null,
                    running: typeof activeActionNonce === 'number',
                    // nonce 一并发布，面板才有办法在「自己没发过这个请求」的情况下
                    // 认出它的结果。装包会 reload 本插件、重建面板：那一代界面既没有
                    // 请求在手，也没有可匹配的 nonce，只能干看着对话框等 TTL 到点。
                    // 有了它，重挂之后的面板照样能读到这次动作的结果并按时收尾。
                    nonce: typeof activeActionNonce === 'number' ? activeActionNonce : null,
                },
                checkedAt: Date.now(),
                // 本地快照历史（最新的在前）。面板用它渲染"本地快照"列表与回滚按钮。
                snapshots,
                // 远端操作历史（推送/恢复），面板用它显示"什么时候推过、恢复过"。
                history,
                // 排队等插件的配置。它是活数据：队列排空，这个列表就空了，提示随之消失。
                // 以前这里发布的是一句启动时算好的英文句子，插件装好后它仍然挂在那里，
                // 只有重启应用才会消失——本来就不该是一个字符串该承担的职责。
                pendingSettings,
                // 本次启动的回写做了什么。只有"补写成功了 N 条"值得说；
                // 失败与剩下的条目由上一条列表自己表达，不需要再复述一遍。
                ...(lastPendingFlush === undefined ? {} : { pendingFlush: lastPendingFlush }),
                // 回写本身出错时的原因。与"还欠着几条"分开：那个列表说的是状态，
                // 这条说的是这次尝试为什么失败。
                ...(lastPendingError === undefined ? {} : { pendingError: lastPendingError }),
                ...(lastStartupError === undefined ? {} : { startupError: lastStartupError }),
                // 定时恢复撞上的冲突。面板拿它当"该弹窗了"的信号：策略选的是弹窗裁决，
                // 就不能因为没人守着屏幕而悄悄按本机优先处理。
                ...(lastAutoConflicts === undefined ? {} : { autoConflicts: lastAutoConflicts }),
            };
        }
        catch (error) {
            // 读取失败不能表现为"没有基线"：那样面板会提供 join，可能覆盖一个已有数据的仓库。
            // 发送可为 null 的字段，让面板保留上一次的值。
            payload = {
                revision: null,
                hasBaseline: null,
                lastSyncAt: null,
                remoteHead: null,
                pending: [],
                action: { id: null, running: false, nonce: null },
                checkedAt: Date.now(),
                snapshots: [],
                history: [],
                pendingSettings: [],
                error: failureDetail(error, 'failed to read sync state'),
            };
        }
        try {
            // 内容没变就不再写。见 core/publish-guard.js：带时间戳的载荷若每轮都写，
            // 会形成 "发布 → 落盘 → config-reload → 再发布" 的自激闭环，宿主不停
            // reconcile patches，整台 DSH 卡死。
            if (syncStateGuard.isDuplicate(payload))
                return;
            await publishVolatile('syncState', JSON.stringify(payload));
            syncStateGuard.remember(payload);
        }
        catch (error) {
            lastPublishError = failureDetail(error, 'failed to publish sync state');
        }
    }
    // 探测 git 的 credential.helper 并把结果发布给面板。只读配置：从不 `credential fill`，
    // 从不读存下来的凭据。助手名本身就是配置值，可以安全展示。
    async function publishCredentialState() {
        const checkedAt = Date.now();
        let state;
        try {
            const instance = await orchestrator();
            const names = await instance.credentialHelperNames();
            // null 表示 transport 无法探测；发布"未知"而不是假的"缺失"，这样配好的机器
            // 不会被要求再配一次。
            state = names === null ? buildCredentialFailureState(checkedAt) : buildCredentialState(names, checkedAt);
        }
        catch {
            // 未知不等于"缺失"：面板显示一条中性说明，而不是让用户去配一个可能早就配好的助手。
            state = buildCredentialFailureState(checkedAt);
        }
        try {
            await publishVolatile('credentialState', JSON.stringify(state));
        }
        catch (error) {
            lastPublishError = failureDetail(error, 'failed to publish credential state');
        }
    }
    // 发布跑的是哪个 git 及其版本，供面板的环境区块显示。只读且不敏感；git 坏掉时发布
    // 错误而不是抛出，好让设置面板总能渲染。
    async function publishGitEnvironment() {
        let payload;
        try {
            const instance = await orchestrator();
            payload = JSON.stringify(await instance.environment());
        }
        catch (error) {
            payload = JSON.stringify({
                configuredExecutable: '',
                resolvedExecutable: null,
                version: null,
                error: redactError(error instanceof Error ? error.message : String(error)),
            });
        }
        try {
            await publishVolatile('gitEnvironment', payload);
        }
        catch (error) {
            lastPublishError = failureDetail(error, 'failed to publish git environment');
        }
    }
    // 发布仓库的提交记录，供「远端」页直接展示 git 的历史。
    //
    // 与 publishSyncState 分开的理由：那个每次动作前后都要跑，而它读的是本地状态；
    // 这个要 fetch 一次远端，只在真正需要（动作结算、打开面板、改连接）时才做。
    // 失败时发布空列表而不是抛出：没有仓库地址或断网时，面板该显示"看不到历史"，
    // 而不是把整个设置页拖垮。
    async function publishCommits() {
        let payload;
        try {
            const instance = await orchestrator();
            const result = await instance.listCommits();
            payload = JSON.stringify({
                commits: sanitizeCommits(result),
                ...(result?.unconfigured === true ? { unconfigured: true } : {}),
                ...(result?.unsupported === true ? { unsupported: true } : {}),
                at: Date.now(),
            });
        }
        catch (error) {
            payload = JSON.stringify({
                commits: [],
                error: failureDetail(error, 'failed to list commits'),
                at: Date.now(),
            });
        }
        try {
            // 同 publishSyncState：内容没变就不写。这一条尤其要紧，它带 `at` 时间戳，
            // 每次都会"不同"；而它由 config-reload 触发，写下去又会产生新的
            // config-reload——不比较就是一个自我维持的循环。
            if (commitsGuard.isDuplicate(JSON.parse(payload)))
                return;
            await publishVolatile('commits', payload);
            commitsGuard.remember(JSON.parse(payload));
        }
        catch (error) {
            lastPublishError = failureDetail(error, 'failed to publish commits');
        }
    }
    // 启动时的重活都推迟一个宏任务，避免挡住 DSH 到可交互。
    // git 探测（credential.helper 与 --version 两次短子进程）刻意不在这里做：
    // 它只在用户打开「设置」标签、改了连接、或点了「重新检测」时才需要，
    // 没必要每次启动都付这个成本。字段在探测前留空，面板会显示「未知」而不是误报缺失。
    ctx.effect(() => {
        const timer = setTimeout(() => {
            // 先看看上一代实例是不是留了一个还在跑的动作。装包会 reload 掉本插件，
            // 新实例必须在第一件事上就接管那个动作，否则中间会有一段面板显示"空闲"
            // 的窗口——恰好是用户以为恢复完了、结果它还在写的窗口。
            void adoptActiveAction();
            // 先按本机现状落一份基线（已存在则跳过），再发布状态：面板因此永远看不到
            // "没有基线"这个中间态，也就不再需要用"首次基线"二选一去赌用户会点哪边。
            void ensureLocalBaseline().then(() => {
                void publishSyncState();
                // 提交列表也顺带发布：远端页的历史来自 git，配了仓库地址就该在第一次
                // 打开面板时就能看见，而不是等用户先点一次备份。
                void publishCommits();
            });
            // 上一次恢复因为插件需要重启而留下的设置。那是恢复的延迟另一半：此时 loader 已完成
            // 条目组装，上次启动时只是缺席的插件，现在终于能接受它的配置。
            void applyPendingSettings();
        }, 0);
        return () => clearTimeout(timer);
    }, 'settings-sync:startup');
    // 建立本机基线。绝不抛出：这是启动路径上的一步，失败只能记一条有界提示，
    // 不能让插件加载失败。
    async function ensureLocalBaseline() {
        try {
            const instance = await orchestrator();
            if (typeof instance.ensureLocalBaseline !== 'function')
                return;
            await instance.ensureLocalBaseline();
        }
        catch (error) {
            lastStartupError = isSyncError(error) ? error.message : 'failed to record the local baseline';
        }
    }
    // 延迟回写：恢复时因插件尚未加载而没能应用的设置（全新机器装上 bundle 后 Host 答复
    // "restart-required"）。它在 loader 完成条目组装之后运行，所以这次启动是那些目标
    // 第一次存在的时刻。失败会被记录，绝不抛出：无人值守的启动步骤不能让插件加载失败。
    //
    // 只说"补写成功了 N 条"。剩下的条目不是一句话能说清的，它们由 `pendingSettings`
    // 列表逐条呈现——那里有 id、有理由，而且会随队列排空而消失。
    async function applyPendingSettings() {
        try {
            const instance = await orchestrator();
            if (typeof instance.applyPendingSettings !== 'function')
                return;
            const outcome = await instance.applyPendingSettings();
            // 队列排空了就把上次的失败提示清掉：再挂着一句"补写失败"只会让人以为问题还在。
            if (outcome.remained.length === 0)
                lastPendingError = undefined;
            // 带上时间。这句话说的是"本次启动做了什么"，属于一次性事实；没有时间戳，
            // 面板就只能永久挂着它——正是用户抱怨的那个毛病换了个位置重演。
            if (outcome.applied.length > 0)
                lastPendingFlush = { applied: outcome.applied.length, at: Date.now() };
        }
        catch (error) {
            // 像其它后台失败一样上报，而不是丢掉原因：这里的静默失败会看起来像"队列什么都没做"，
            // 而这恰恰是这个功能最不能出现的结果。
            lastPendingError = isSyncError(error) ? error.message : 'failed to apply pending settings';
        }
        // 重新发布，好让面板看到队列的变化：第一次发布跑在这次回写有结果之前。
        void publishSyncState();
    }
    // 排队设置的第二次、第三次机会。
    //
    // 启动时那一跑经常跑空：`setTimeout(0)` 早于 loader 把新插件组装进条目表，于是写不进去、
    // 条目又留在队列里——而这一代进程此后再无机会，用户只好再重启一次，下一次还可能同样跑空。
    // 可靠的信号是 loader 自己说"我稳了"：`app-boot/config-reload` 在 `loader.await()` 之后
    // 发出，`plugin-manager/changed` 在每次安装/启停落盘后发出。两个都接上，装完插件当场补写。
    let pendingFlushRun;
    let pendingFlushTimer;
    let pendingFlushAgain = false;
    function schedulePendingFlush() {
        // 队列空着就没有第二次机会可言，直接不排。
        if (!pendingQueueNonEmpty)
            return;
        // 一次安装会连着发好几个事件，合并成一次；顺带给 loader 一点收尾时间。
        if (pendingFlushTimer !== undefined || pendingFlushRun !== undefined) {
            // 回写正在跑时来的事件不能丢：本轮读到的队列可能是旧的，新装好的插件
            // 要等下一轮才写得进去。记下来，等本轮结束时再补一次。
            pendingFlushAgain = true;
            return;
        }
        pendingFlushTimer = setTimeout(() => {
            pendingFlushTimer = undefined;
            if (pendingFlushRun !== undefined) {
                pendingFlushAgain = true;
                return;
            }
            // 同样要逃出触发它的那个事务：`app-boot/config-reload` 是在 reconcile 里发的，
            // 可能仍处在 HMR 事务中，而补写要调 configEditor.edit()。
            // 补写也要过闸门：它写的是设置，与恢复/回滚争同一批 override。
            // 用 wait 而不是 skip——排队的设置不能丢，晚一点写没有关系。
            pendingFlushRun = runGate.run(() => detachedScope.run(() => applyPendingSettings()), { mode: 'wait' }).finally(() => {
                pendingFlushRun = undefined;
                if (pendingFlushAgain) {
                    pendingFlushAgain = false;
                    schedulePendingFlush();
                }
            });
        }, PENDING_FLUSH_DELAY_MS);
        pendingFlushTimer.unref?.();
    }
    ctx.effect(() => {
        const offReload = ctx.on('app-boot/config-reload', () => { schedulePendingFlush(); });
        const offChanged = ctx.on('plugin-manager/changed', () => { schedulePendingFlush(); });
        return () => {
            offReload?.();
            offChanged?.();
            if (pendingFlushTimer !== undefined) {
                clearTimeout(pendingFlushTimer);
                pendingFlushTimer = undefined;
            }
        };
    }, 'settings-sync:pending-settings');
    // 连接设置是 volatile，所以能在设置面板里编辑。volatile 变化**不会**重挂 fiber，
    // 因此这些路径之一变化时，我们原地重建 orchestrator 并重启定时备份调度器。
    const CONNECTION_PATHS = ['workspacePath', 'repo', 'branch', 'autoBackupInterval', 'autoRestoreInterval', 'gitExecutable'];
    let rebuildRun;
    ctx.on('loader/volatile-update', (paths) => {
        if (!Array.isArray(paths))
            return;
        const changed = (key) => paths.some((path) => path.length === 1 && path[0] === key);
        if (CONNECTION_PATHS.some(changed)) {
            // 重建串行化；把一连串字段写入合并成一次重建。
            if (rebuildRun === undefined) {
                rebuildRun = (async () => {
                    // 让出一次，好让同一次设置保存里写入的所有字段都提交之后再读回。
                    await Promise.resolve();
                    orchestratorPromise = undefined;
                    try {
                        await orchestrator();
                    }
                    catch (error) {
                        lastConfigReloadError = failureDetail(error, 'config reload failed');
                    }
                    // 两条线都从头重启：配对变了，"哪条在跑"已经无法从旧状态推断。
                    stopSchedulers();
                    startSchedulers();
                    // 连接变化后重新探测：面板的凭据徽标必须反映这台机器，而 git 解析可能随工作区不同。
                    await publishCredentialState();
                    await publishGitEnvironment();
                    // 换了工作区就等于换了一个本机快照：新工作区若还没基线，这里补上。
                    await ensureLocalBaseline();
                    await publishSyncState();
                    // 换了仓库地址/分支，远端页要展示的历史也换了一套。
                    void publishCommits();
                })().finally(() => { rebuildRun = undefined; });
            }
        }
        // 所有面板动作的唯一请求通道。`actionRequest` 携带 {nonce,id,arg}；id 会用白名单校验，
        // 面板永远无法直接点名一个 orchestrator 方法。它跑在独立作用域里，因为
        // join/restore/resolve 会通过 configEditor.edit() 回写设置，而这个监听器进入时
        // 面板自己的 edit() 仍持有 HMR 事务——嵌套的 runExclusive 会被拒绝。
        if (changed('actionRequest')) {
            if (actionRun !== undefined)
                return;
            const request = parseActionRequest(slotValue(config.actionRequest, ''));
            if (request === null)
                return;
            let action;
            try {
                action = resolveAction(request.id, request.arg);
            }
            catch (error) {
                // 错误的 id 是面板的 bug，不是同步失败；用同一个 nonce 报回去，让按钮释放而不是卡住。
                const message = isSyncError(error) ? error.message : 'unknown action';
                void writeSyncResult({ nonce: request.nonce, ok: false, message, at: Date.now() });
                return;
            }
            // 在任何工作开始前，把进度通道绑定到本次请求，这样心跳永远不会被算到上一个动作的 nonce 上。
            activeActionNonce = request.nonce;
            activeActionId = request.id;
            currentProgress = undefined;
            lastProgressKey = '';
            // 定时重发最后一次更新。一次安装可能卡住几分钟且没有新信息，而面板是靠心跳在推进来
            // 判断"还在干活"——它绝不能把沉默当成死亡。
            //
            // 同一跳顺带把落盘记录的 `beatAt` 推进：装包会 reload 掉本实例，下一代会靠
            // 这个时间戳判断"前任还在干活"，没有它就会当场把进度对话框关掉。
            const beat = setInterval(() => {
                writeProgress(currentProgress ?? { phase: 'starting' }, true);
                void activeState?.touchActiveAction().catch((error) => {
                    // 心跳续期失败会让下一代实例误判"动作已死"而提前关掉对话框——
                    // 后台还在写、面板却显示空闲。留下脱敏线索而不是静默吞掉。
                    lastActionRecordError = redactError(error instanceof Error ? error.message : String(error));
                });
            }, PROGRESS_HEARTBEAT_MS);
            beat.unref?.();
            // 落盘"有动作在跑"。必须在第一个可能触发 reload 的 await 之前完成，
            // 否则 reload 抢在前面，新实例就完全看不到这次动作。
            void activeState
                ?.writeActiveAction({ nonce: request.nonce, id: request.id })
                .catch((error) => {
                    lastActionRecordError = redactError(error instanceof Error ? error.message : String(error));
                });
            // 立刻发布一次：面板从点击那一刻开始计陈旧度，而第一个真实阶段可能还要几分钟。
            writeProgress({ phase: 'starting' }, true);
            // 同时把「哪个动作在跑」发布出去。这一步不能等到结算时才做：
            // 面板在恢复途中被关闭再打开时，syncState.action.id 是它唯一能凭以
            // 恢复进度对话框的线索；等到最后才发布，那个窗口里就完全没有线索。
            void publishSyncState();
            // 手动动作走 wait：用户点了就该发生，排在正在跑的定时任务后面等着，
            // 而不是被拒掉。`actionRun` 只挡第二次点击，跨来源的串行靠这道闸门。
            actionRun = runGate.run(() => detachedScope.run(() => {
                const instance = orchestrator();
                return instance.then((orc) => orc[action.method](...action.args));
            }), { mode: 'wait' })
                // wait 模式永远不会 skip，取回动作本身的结果即可。
                .then((gate) => gate.value)
                .then(async (result) => {
                // 上一次动作的失败只显示到下一次成功为止；否则面板会永久挂着一条过期错误。
                lastActionError = undefined;
                const outcome = result !== null && typeof result === 'object'
                    ? result
                    : {};
                const message = typeof outcome.status === 'string' ? outcome.status : `${request.id} finished`;
                // 撞上未解决冲突的恢复不是失败：它在写入前就停下了，需要逐路径决策。把路径带回去，
                // 好让面板逐个询问，而不是替用户猜。
                const conflicts = Array.isArray(outcome.conflicts)
                    ? outcome.conflicts.filter((path) => typeof path === 'string')
                    : undefined;
                // 每条冲突两侧的内容差异。它只是展示用的附件：恢复停在同一个地方，
                // 决策也仍然逐路径问；面板没有它照样能把冲突解决掉。
                const conflictDetails = sanitizeConflictDetails(outcome.conflictDetails);
                // 历史分叉不是失败，是一次必须由用户拍板的岔路：本机与仓库两条历史
                // 没有共同祖先，push 无论如何都会被拒。带一句结构化的说明回去，面板
                // 才能弹出"用本机覆盖 / 恢复到仓库"的选择，而不是把 git 的原文扔给用户。
                const divergence = outcome.divergence !== null && typeof outcome.divergence === 'object'
                    && (outcome.divergence.state === 'unrelated' || outcome.divergence.state === 'diverged')
                    ? {
                        state: outcome.divergence.state,
                        ...(typeof outcome.divergence.remoteHead === 'string' ? { remoteHead: outcome.divergence.remoteHead } : {}),
                        ...(typeof outcome.divergence.revision === 'number' ? { revision: outcome.divergence.revision } : {}),
                    }
                    : undefined;
                const installs = sanitizeInstallReport(outcome.installs);
                const settingsSkipped = sanitizeSkippedSettings(outcome.settingsSkipped);
                // 备份时因安全/身份策略被剥掉的设置键，作为"同步缺口"展示给面板。
                const syncGaps = sanitizeSyncGaps(outcome.syncGaps);
                // 启用状态里被超时跳过的项。回滚其余部分确实完成了，但若不说，
                // 用户会以为所有启停状态都回到了快照那一版。
                const enableSkipped = sanitizeSkippedSettings(outcome.enableSkipped);
                // 预览是唯一一种负载被面板渲染成列表而非单行状态的结果，所以它走自己的键。
                // 预览不写任何东西；这是纯粹的只读信息。
                const preview = request.id === 'preview' ? sanitizePreview(outcome) : undefined;
                // 先把带最新基线/历史的状态写出去，再发完成信号。面板一收到匹配 nonce 的
                // syncResult 就立刻读一次 syncState，只此一次（syncState 是 volatile，写完
                // 不触发 revision 变化，不会再有第二次拉取）。如果这里先发结果、再 fire-and-forget
                // 地写状态，面板就会读到没有这次备份历史的旧值——表现就是"备份成功了，远端页
                // 却不显示那条记录，直到手动刷新"。
                await publishSyncState();
                // 这次动作可能往仓库里加了一个提交（备份/恢复），也可能把本机退回了
                // 某个旧版本。两者都改变远端页要展示的那份历史，所以结算时刷新一次。
                void publishCommits();
                try {
                    await writeSyncResult({
                        nonce: request.nonce,
                        ok: true,
                        message,
                        at: Date.now(),
                        ...(conflicts !== undefined && conflicts.length > 0 ? { conflicts } : {}),
                        ...(conflictDetails === undefined ? {} : { conflictDetails }),
                        ...(divergence === undefined ? {} : { divergence }),
                        ...(installs === undefined ? {} : { installs }),
                        // 这次恢复从 git 树补回的历史孤儿文件数（manifest 没列、但树里存在，
                        // 典型是一整棵旧 skills/）。面板据此告诉用户"老技能又回来了"。
                        ...(typeof outcome.orphansRestored === 'number'
                            ? { orphansRestored: outcome.orphansRestored }
                            : {}),
                        ...(settingsSkipped === undefined ? {} : { settingsSkipped }),
                        ...(syncGaps === undefined ? {} : { syncGaps }),
                        ...(enableSkipped === undefined ? {} : { enableSkipped }),
                        // 回滚的真实账目：改了几项、几项本来就一致、卸了几个包。
                        // 面板据此才分得清"回滚成功"与"其实什么都没变"。
                        ...(typeof outcome.configs === 'number' ? { configs: outcome.configs } : {}),
                        ...(typeof outcome.enabled === 'number' ? { enabled: outcome.enabled } : {}),
                        ...(typeof outcome.unchanged === 'number' ? { unchanged: outcome.unchanged } : {}),
                        // 快照里没有、本机配过的插件配置被收回默认的份数。与 configs
                        // 是两种改动：前者是"改成快照的值"，后者是"让那一刻不存在的
                        // 东西消失"。合并报会让用户以为没回滚干净。
                        ...(typeof outcome.cleared === 'number' && outcome.cleared > 0
                            ? { cleared: outcome.cleared }
                            : {}),
                        ...(Array.isArray(outcome.removed) && outcome.removed.length > 0
                            ? { removed: outcome.removed.filter((name) => typeof name === 'string') }
                            : {}),
                        ...(Array.isArray(outcome.failures) && outcome.failures.length > 0
                            ? { failures: outcome.failures.filter((line) => typeof line === 'string') }
                            : {}),
                        ...(preview === undefined ? {} : { preview }),
                        // 只在 settingsSkipped 非空时才有意义，且它会改变面板给出的建议，所以跟着它一起走。
                        ...(settingsSkipped !== undefined && outcome.restartRequired === true
                            ? { restartRequired: true }
                            : {}),
                        // 连接写进连接器存储的条数。面板用它报「已接入 N 条」，
                        // 而不是让用户去猜那次恢复到底动了没有。
                        ...(outcome.connections === undefined
                            ? {}
                            : { connections: outcome.connections }),
                    });
                }
                catch (error) {
                    lastPublishError = failureDetail(error, 'failed to publish sync result');
                }
            })
                .catch(async (error) => {
                // 非 SyncError 不带 stage/code，但它的消息仍是用户唯一的线索。只报 "<id> failed"
                // 把它丢掉了，屏幕上只剩一句无从下手的 "join-cloud failed"。
                const message = failureDetail(error, `${request.id} failed`);
                lastActionError = message;
                // 失败也要进活动时间线。面板要回答的是"上次备份什么时候、成没成"，
                // 只留成功的记录会让一次失败的操作在时间线上凭空消失。记的是这次动作
                // 实际做的那件事：备份、恢复、快照，各自一条。
                const failureKind = request.id === 'backup' ? 'backup'
                    : request.id === 'restore' ? 'restore'
                        : request.id === 'snapshot' ? 'snapshot'
                            : request.id === 'restore-snapshot' ? 'rollback'
                                : undefined;
                if (failureKind !== undefined) {
                    try {
                        await lazy.recordFailure(failureKind, message);
                        await publishSyncState();
                    }
                    catch {
                        /* 历史只是记录，失败已经上报过了 */
                    }
                }
                else {
                    // 不属于活动时间线的动作（打开日志、预览之类）失败时仍然值得留一条
                    // 日志：它们不进历史，否则就彻底没有痕迹了。
                    void errorLog.record(request.id, message);
                }
                try {
                    await writeSyncResult({ nonce: request.nonce, ok: false, message, at: Date.now() });
                }
                catch (publishError) {
                    lastPublishError = failureDetail(publishError, 'failed to publish sync result');
                }
            })
                .finally(() => {
                clearInterval(beat);
                // 心跳必须在 nonce 清空之前停下，否则一个排队中的 tick 会在已结束的动作下重发。
                writeProgress({ phase: 'done' }, true);
                activeActionNonce = undefined;
                activeActionId = undefined;
                currentProgress = undefined;
                actionRun = undefined;
                // 清掉落盘记录：动作真的结束了。不清的话，下一次开机的新实例会捡起一条
                // 陈旧记录，把面板锁在一张永远不会结束的"正在恢复"上（TTL 会兜底，但那
                // 是两分钟的假象，完全没必要）。
                void activeState?.clearActiveAction().catch((error) => {
                    // 清不掉会让下一代误捡一条陈旧记录，把面板锁在假对话框上。
                    lastActionRecordError = redactError(error instanceof Error ? error.message : String(error));
                });
                // 每个动作都可能改变基线或留下 journal，所以在下次点击前刷新面板的视图。
                void publishSyncState();
                // 提交列表同理：一次失败的备份不会加提交，但一次成功的会，而面板
                // 正等着它。这里不 await：结果通道已经写完，列表晚一拍到达无妨。
                void publishCommits();
            });
        }
        // 环境区块里的"重新检测"：重新解析可执行文件并重读版本，这样刚改的 gitExecutable
        // 能立刻验证。这个触发器同时重发凭据状态，因为面板在同一张卡片里显示两者，
        // 一次点击必须刷新整个区块。
        if (changed('gitProbeTrigger')) {
            // 丢掉缓存的解析结果，让刚改过的路径真的被重新解析。
            orchestratorPromise = undefined;
            void publishGitEnvironment();
            void publishCredentialState();
        }
        // 「打开日志」：纯本地子进程，不进动作通道，所以面板不会显示"正在同步"。
        if (changed('openLogsTrigger')) {
            void runOpenLogs();
        }
    });
    const baseStatus = lazy.status;
    lazy.status = async () => {
        const result = await baseStatus();
        const schedules = readSchedules();
        return {
            ...(typeof result === 'object' && result !== null ? result : {}),
            autoBackup: { intervalMinutes: schedules.backup, running: scheduler.isRunning(), lastError: lastAutoBackupError },
            autoRestore: { intervalMinutes: schedules.restore, running: restoreScheduler.isRunning(), lastError: lastAutoRestoreError },
            action: {
                running: actionRun !== undefined,
                lastError: lastActionError,
                ...(lastActionRecordError === undefined ? {} : { recordError: lastActionRecordError }),
            },
            ...(lastPublishError === undefined ? {} : { publish: { lastError: lastPublishError } }),
            ...(lastConfigReloadError === undefined ? {} : { configReload: { lastError: lastConfigReloadError } }),
        };
    };
}
// 注意：namespace 插件——name/inject/Config/apply 只能用具名导出。
// default export 会让 Loader.unwrapExports 把命名空间塌成那个裸 default 并丢掉
// `inject`，从而报 "cannot get property ... without inject"。
// 参见 DSH postmortem 0001（export default drops inject）。
