/**
 * 唯一的 git 出口。
 *
 * argv 固定拼装，不过 shell，不处理凭据，也不写 DSH 配置。`subprocess` 服务由外部
 * 注入（`ctx.subprocess`），这里绝不 import DSH 的包。
 */
import { homedir } from 'node:os';
import { isAbsolute, resolve as resolvePath } from 'node:path';
import { COMMIT_MESSAGE, GIT_SUBCOMMANDS, GIT_TIMEOUT_MS, MAX_REPO_LENGTH, MAX_STDIO_BYTES, NO_HOOKS_DIR, REPO_URL_RE, } from '../core/constants.js';
import { SyncError, fail, redactError } from '../core/errors.js';
import { safePath } from '../core/manifest.js';
/**
 * 分支名允许的字符。
 *
 * 虽然 git 命令经 argv 拼装、不过 shell，但形如 `-x`、`--upload-pack=...` 的分支名
 * 会作为**位置参数**传给 `git init`/`git push`，可能被 git 当成选项而不是分支；
 * `..` 开头的名字则是路径逃逸的惯用手法。这里在源头就把它们挡掉（禁止以 `-` 或
 * `.` 开头，禁止连续点），保证分支始终是普通 ref。
 */
const BRANCH_RE = /^(?![-.])(?:[A-Za-z0-9_]|[.](?!\.))+$/;
/** 进程退出后等待收集输出的宽限时间。 */
const SPAWN_GRACE_MS = 5000;
/**
 * 校验仓库地址，原样返回。
 *
 * 原样接受完整 git URL（原生 git 支持多种传输方式），但严格按不可信输入校验：
 * 形状精确、长度有界、不含控制字符、除惯用的 `git@` ssh 用户外不夹带凭据。
 * 全程不经 shell 解释。
 *
 * @param {unknown} repo 配置里的仓库地址。
 * @returns {string} 原值。
 */
export function repoUrl(repo) {
    if (typeof repo !== 'string')
        fail('git', 'INVALID_REPO', 'repo must be a full git URL');
    if (repo.length === 0 || repo.length > MAX_REPO_LENGTH)
        fail('git', 'INVALID_REPO', 'repo URL length out of range');
    // 先挡住控制字符与空白（纵深防御）。
    if (/[\u0000-\u001f\u007f\s]/.test(repo))
        fail('git', 'INVALID_REPO', 'repo URL contains invalid characters');
    if (!REPO_URL_RE.test(repo)) {
        fail('git', 'INVALID_REPO', 'repo must be a full git URL (https://host/path.git, ssh://git@host/path.git, or git@host:path.git)');
    }
    return repo;
}
/**
 * 组装每条 git 命令都要带的前缀。
 *
 * `core.hooksPath` 指向空目录，避免执行工作区里的钩子；`core.fsmonitor` 关掉，
 * 免得受本机文件监视配置影响；`-C` 把工作目录钉在工作区。
 *
 * @param {string} workspacePath 工作区路径。
 * @param {string} branch 分支名（保留参数以便以后按分支区分）。
 * @returns {string[]} 前缀参数。
 */
export function gitPrefix(workspacePath, branch) {
    const workspace = resolvePath(workspacePath);
    const hooksPath = resolvePath(workspace, NO_HOOKS_DIR);
    return [
        '-c', `core.hooksPath=${hooksPath}`,
        '-c', 'core.fsmonitor=false',
        '-c', 'protocol.version=2',
        '-C', workspace,
    ];
}
/**
 * 拼出最终 argv，并校验子命令在白名单内。
 *
 * @param {string[]} prefix {@link gitPrefix} 的结果。
 * @param {string} subcommand git 子命令。
 * @param {string[]} [args] 子命令参数。
 * @returns {string[]} 完整 argv（不含可执行文件）。
 */
export function buildArgv(prefix, subcommand, args = []) {
    if (!GIT_SUBCOMMANDS.some((allowed) => allowed === subcommand)) {
        fail('git', 'SUBCOMMAND_NOT_ALLOWED', `subcommand not allowed: ${subcommand}`);
    }
    return [...prefix, subcommand, ...args];
}
/**
 * 构造 git 传输层。
 *
 * @param {{ subprocess: object, workspacePath: string, repo: string, branch?: string, timeoutMs?: number, gitExecutable?: string }} ports
 * @returns {object} 只做必要 git 操作的传输对象。
 */
export function createGitTransport({ subprocess, workspacePath, repo, branch = 'main', timeoutMs = GIT_TIMEOUT_MS, gitExecutable = '', }) {
    if (subprocess === undefined || typeof subprocess.spawn !== 'function' || typeof subprocess.resolveExecutable !== 'function') {
        fail('git', 'SUBPROCESS_UNAVAILABLE', 'ctx.subprocess is required');
    }
    if (typeof workspacePath !== 'string' || workspacePath.length === 0)
        fail('git', 'INVALID_WORKSPACE', 'workspacePath is required');
    // 允许空仓库地址，好让同一个对象在用户还没填地址时就能回答只读诊断（跑的
    // 是哪个 git、有没有配凭据助手）。凡是要和远端对话的操作都先过
    // requireUrl()，所以缺地址依然是硬错误——只是不再让整张环境卡片跟着报错。
    const url = typeof repo === 'string' && repo.trim() !== '' ? repoUrl(repo) : '';
    if (typeof branch !== 'string' || !BRANCH_RE.test(branch))
        fail('git', 'INVALID_BRANCH', 'invalid branch name');
    // 相对路径会相对于 Host 碰巧所处的 cwd 解析，所以直接拒绝而不是猜。
    // 留空表示自动探测。
    const configuredExecutable = typeof gitExecutable === 'string' ? gitExecutable.trim() : '';
    if (configuredExecutable !== '' && !isAbsolute(configuredExecutable)) {
        fail('git', 'INVALID_GIT_PATH', 'gitExecutable must be an absolute path to the git executable');
    }
    const workspace = resolvePath(workspacePath);
    const prefix = gitPrefix(workspace, branch);
    /** 取仓库地址；为空则报错。所有需要远端的操作都先调它。 */
    function requireUrl() {
        if (url === '')
            fail('git', 'INVALID_REPO', 'repo must be a full git URL');
        return url;
    }
    let executablePromise;
    /**
     * 真正会被执行的那个 git。
     *
     * 结果缓存：一次同步里所有命令都该用同一个二进制；每次 spawn 都重新解析，
     * 会让同步途中 PATH 的变化悄悄混进另一个 git。
     */
    function resolveGitExecutable() {
        executablePromise ??= (async () => {
            if (configuredExecutable !== '')
                return configuredExecutable;
            try {
                return await subprocess.resolveExecutable('git');
            }
            catch (error) {
                // 把可处理的情况明确报出来：git 没装，或不在 PATH 上。
                fail('git', 'EXECUTABLE_NOT_FOUND', `git executable not found: ${error?.message ?? 'unknown'}`);
            }
        })();
        return executablePromise;
    }
    /**
     * 底层 spawn。
     *
     * @param {string[]} tail 可执行文件之后的 argv。
     * @param {string} label 只用于错误信息里指代这次操作。
     * @param {{ cwd?: string, signal?: AbortSignal, allowExitCodes?: number[] }} [options]
     *   `cwd` 默认工作区；但凭据探测必须早于工作区创建，所以它会传一个一定存在的
     *   cwd，并配一个不带 `-C` 的 argv。
     *   `allowExitCodes` 让调用方接住"以非零退出但不是错误"的探测——
     *   `merge-base --is-ancestor` 就是这样：1 表示"不是祖先"，是个合法答案。
     */
    async function exec(tail, label, { cwd = workspace, signal, allowExitCodes } = {}) {
        if (signal?.aborted)
            fail('git', 'ABORTED', 'operation aborted');
        const executable = await resolveGitExecutable();
        if (typeof executable !== 'string' || executable.length === 0)
            fail('git', 'EXECUTABLE_NOT_FOUND', 'git executable not resolved');
        const argv = [executable, ...tail];
        // 超时守卫：带界面的凭据助手可能一直等着用户输入。确定性地中止，
        // 别让一个卡住的 git 堵死 DSH 的事件循环。
        const controller = new AbortController();
        const onCallerAbort = () => controller.abort();
        signal?.addEventListener('abort', onCallerAbort, { once: true });
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        let timedOut = false;
        controller.signal.addEventListener('abort', () => {
            if (!signal?.aborted)
                timedOut = true;
        }, { once: true });
        let outcome;
        let stdout = '';
        let stderr = '';
        try {
            const handle = subprocess.spawn({
                argv,
                cwd,
                stdio: { stdin: 'ignore', stdout: { maxBytes: MAX_STDIO_BYTES }, stderr: { maxBytes: MAX_STDIO_BYTES } },
                env: { GIT_TERMINAL_PROMPT: '0' }, // 不设 credential.helper、不设 GIT_ASKPASS——认证交给 git 自己
                graceMs: SPAWN_GRACE_MS,
                signal: controller.signal,
            });
            outcome = await handle.done;
            // readFrom 返回的是读取描述符（{ text, nextOffset, lossy, ... }）而不是
            // 字符串：直接字符串化会得到 "[object Object]"，凭据探测就曾因此报出一个
            // 名字叫 [object Object] 的助手。
            stdout = handle.collected?.stdout?.readFrom(0)?.text ?? '';
            stderr = handle.collected?.stderr?.readFrom(0)?.text ?? '';
        }
        catch (error) {
            if (timedOut)
                fail('git', 'GIT_TIMEOUT', `git ${label} timed out after ${timeoutMs}ms`);
            // 连进程都没起来的 spawn 失败不带我们的 stage/code。包一层，让失败可以
            // 归因到 git 并指名是哪个操作，而不是抛出一个面板解释不了的裸平台错误。
            if (error instanceof SyncError)
                throw error;
            fail('git', 'GIT_FAILED', `git ${label} could not start: ${scrub(error?.message ?? String(error))}`, error);
        }
        finally {
            clearTimeout(timer);
            signal?.removeEventListener('abort', onCallerAbort);
        }
        if (timedOut)
            fail('git', 'GIT_TIMEOUT', `git ${label} timed out after ${timeoutMs}ms`);
        const { exitCode, signal: endSignal } = outcome;
        if (exitCode !== 0 || (endSignal !== null && endSignal !== undefined)) {
            // 被允许的退出码是"有答案的探测"，不是失败：把它连同输出交回调用方。
            // `merge-base --is-ancestor` 的 1 就是这种：1 表示"不是祖先"。
            if (typeof exitCode === 'number' && Array.isArray(allowExitCodes) && allowExitCodes.includes(exitCode)) {
                return { stdout, stderr, exitCode };
            }
            // 绝不原样回显 stderr：里面可能有带 userinfo 的 URL，或提示语的回显。
            fail('git', 'GIT_FAILED', `git ${label} exited with ${exitCode ?? endSignal}: ${scrub(stderr)}`);
        }
        return { stdout, stderr, exitCode };
    }
    // 工作区内的命令：始终带 -C 前缀，在工作区里执行。
    async function run(subcommand, args = [], { signal, allowExitCodes } = {}) {
        return exec(buildArgv(prefix, subcommand, args), subcommand, { signal, allowExitCodes });
    }
    // 只查配置的探测。故意与工作区解耦：全新安装时工作区目录还不存在，而
    // `git -C <不存在的目录> config ...` 会以 128 退出（"cannot change to ..."），
    // 过去就被误报成"没有凭据助手"，哪怕本机其实配了。这里在 homedir()（一定存在）
    // 里执行且不带 -C，只关心配置解析本身。
    async function configProbe(args) {
        return exec(['config', ...args], 'config', { cwd: homedir() });
    }
    /** 取错误码，用于区分"可以吞掉"和"必须上抛"。 */
    const codeOf = (error) => error?.code;
    const transport = {
        url,
        workspace,
        hooksPath: resolvePath(workspace, NO_HOOKS_DIR),
        /** 配置里指定的可执行文件；从 PATH 自动探测时为 ''。 */
        gitExecutable: configuredExecutable,
        /** 真正会执行的二进制；未指定时解析 PATH 得到。 */
        resolvedExecutable: resolveGitExecutable,
        /** `git --version` 的输出，供面板的环境区块显示。 */
        async gitVersion() {
            const result = await exec(['--version'], '--version', { cwd: homedir() });
            return result.stdout.trim();
        },
        run,
        async init() {
            // 在碰工作区之前先失败：初始化一个没有远端可指的仓库，只会留下一个
            // 配了一半的目录。
            requireUrl();
            await run('init', ['--initial-branch', branch]);
            // 幂等：git init 可以重复，remote add 不行。
            let current = null;
            try {
                current = (await run('remote', ['get-url', 'origin'])).stdout.trim();
            }
            catch (error) {
                if (codeOf(error) !== 'GIT_FAILED')
                    throw error;
            }
            if (current === null || current === '') {
                await run('remote', ['add', 'origin', requireUrl()]);
            }
            else if (current !== requireUrl()) {
                // 用户在设置里换了仓库：改指向，而不是继续悄悄推到原来那个远端。
                await run('remote', ['set-url', 'origin', requireUrl()]);
            }
        },
        async head() {
            try {
                return (await run('rev-parse', [`refs/remotes/origin/${branch}`])).stdout.trim();
            }
            catch (error) {
                if (codeOf(error) === 'GIT_FAILED')
                    return null;
                throw error;
            }
        },
        async localHead() {
            try {
                return (await run('rev-parse', ['HEAD'])).stdout.trim();
            }
            catch (error) {
                if (codeOf(error) === 'GIT_FAILED')
                    return null;
                throw error;
            }
        },
        // 拉取整个远端分支集合，而不是单个 refspec：`git fetch origin <branch>` 在
        // 全新的空远端上会以 128 退出（"couldn't find remote ref"），把首次推送
        // （join）这条路直接堵死。不带 refspec 时 git 走 remote.origin.fetch
        // （+refs/heads/*:refs/remotes/origin/*），空远端也能成功。
        async fetch() { requireUrl(); await run('fetch', ['--no-tags', 'origin']); },
        async read(path, { signal } = {}) {
            requireUrl();
            safePath(path, 'git');
            return (await run('show', [`refs/remotes/origin/${branch}:${path}`], { signal })).stdout;
        },
        async remoteExists(path) {
            try {
                await transport.read(path);
                return true;
            }
            catch (error) {
                if (codeOf(error) === 'GIT_FAILED')
                    return false;
                throw error;
            }
        },
        /**
         * 本机历史与远端历史的关系。
         *
         * 每台机器的工作区仓库都是各自 `git init` 出来的：它的第一个提交是无父的
         * 根提交。于是「新机器第一次点备份」时，本机将要产生的根提交与远端已有的
         * 历史没有共同祖先，git 必然以 non-fast-forward 拒绝。这个探测把那种情形
         * 提前问清楚，让面板可以请用户选一条路，而不是把一句 git 报错扔出去。
         *
         * 返回：
         * - `no-remote`   远端还没有这个分支，怎么推都是快进。
         * - `unrelated`   远端有历史，而本机没有提交（或两者无共同祖先）。
         * - `fast-forward` 远端是本机的祖先，普通 push 即可。
         * - `diverged`    有共同祖先但各自前进，同样推不上去。
         * 只读：`merge-base` 不写任何东西。
         */
        async historyState() {
            requireUrl();
            const remote = await transport.head();
            if (remote === null)
                return 'no-remote';
            const local = await transport.localHead();
            // 没有本地提交 = 我们即将造出一个根提交，与远端必然无关。
            if (local === null)
                return 'unrelated';
            // 退出码 0 表示远端是本地祖先，即普通快进。
            const ahead = await run('merge-base', ['--is-ancestor', remote, local], { allowExitCodes: [1] });
            if (ahead.exitCode === 0)
                return 'fast-forward';
            // 不是快进：再问一句有没有共同祖先，好把"分叉"与"彻底无关"分开说。
            const base = await run('merge-base', [remote, local], { allowExitCodes: [1] });
            return base.exitCode === 0 ? 'diverged' : 'unrelated';
        },
        /**
         * 把本机尚未推送的改动接到远端历史之上。
         *
         * 做法是把 HEAD 与索引挪到远端分支的提交（`reset --mixed`），工作区文件一个
         * 字节都不动——待推送的内容此刻本来就躺在工作区里。随后的 add/commit 于是
         * 产生一个以远端 HEAD 为父的新提交，push 成为一次普通快进。
         *
         * 只接受 `--mixed`：`--soft` 会保留旧索引，把远端已有的文件记成"已删除"；
         * `--hard` 会直接抹掉工作区，那正是绝不能发生的事。
         */
        async adoptRemoteHistory() {
            requireUrl();
            const remote = await transport.head();
            if (remote === null)
                fail('git', 'NO_REMOTE_HEAD', 'remote branch has no commit to build on');
            await run('reset', ['--mixed', remote]);
            return remote;
        },
        // 索引里真正被跟踪的路径。全量覆盖时差集必须拿它来算：远端 manifest 只列
        // "当前版本认为该有的文件"，历史版本写过、后来 manifest 不再列的孤儿文件
        // （典型如旧机器留下的整个 skills/ 目录）在 manifest 里根本看不见。
        async trackedPaths() {
            requireUrl();
            const text = (await run('ls-files', ['-z'])).stdout;
            return text.split('\u0000').filter((path) => path !== '');
        },
        /**
         * 只读列出某次提交里实际存在的文件路径（-r 递归、--name-only）。
         *
         * 与 {@link trackedPaths} 的区别：那个读**本机索引**，这个读**远端提交**。
         * 恢复时的"孤儿文件"判定必须用后者——本机刚初始化过的工作区索引里什么都没有，
         * 而远端提交里可能留着一整棵 manifest 不再登记的 skills/。
         *
         * 不接受 `--full-tree`：本命令固定工作在 workspace 下，用 `-r --name-only` 即可。
         * 运行子命令前校验 sha 必须是十六进制提交号，防注入（readAt 同一条规则）。
         */
        async treePaths(sha) {
            requireUrl();
            if (typeof sha !== 'string' || !/^[0-9a-f]{4,64}$/i.test(sha))
                fail('git', 'INVALID_COMMIT', 'invalid commit id');
            const text = (await run('ls-tree', ['-r', '--name-only', sha])).stdout;
            return text.split('\n').filter((path) => path !== '');
        },
        // 把仓库里不该再存在的路径从索引里摘掉（工作区文件不动）。
        // 不能用 `git add -A -- <path>`：对"索引里有、工作区里已经没有"的路径，
        // git add 会以 128 退出（pathspec did not match any files），整次备份因此失败。
        // `git rm --cached` 才是 stage 删除的正确命令：`--force` 是必需的（索引与工作区
        // 内容不一致时 rm --cached 会拒绝），`--ignore-unmatch` 让已经不在索引里的路径
        // 被静默跳过，一批里混着幽灵路径也不会失败。
        async stageRemovals(paths) {
            requireUrl();
            const files = (Array.isArray(paths) ? paths : [paths]).filter((path) => typeof path === 'string' && path !== '');
            for (const path of files)
                safePath(path, 'git');
            if (files.length === 0)
                return [];
            await run('rm', ['--cached', '--force', '--ignore-unmatch', '--', ...files]);
            return files;
        },
        async commitAndPush(paths, message = COMMIT_MESSAGE) {
            requireUrl();
            const files = Array.isArray(paths) ? paths : [paths];
            for (const path of files)
                safePath(path, 'git');
            if (files.length === 0)
                return false;
            if ((await run('status', ['--porcelain'])).stdout.trim() === '')
                return false;
            await run('add', ['--', ...files]);
            // 提交信息是远端页唯一能读到的东西（见 constants.js 的 commitMessageFor）：
            // 它必须写清这次是备份还是恢复、对应哪个 revision，否则历史列表里全是
            // 同一句话，用户无法据此挑一个版本回退。
            const text = typeof message === 'string' && message !== '' ? message : COMMIT_MESSAGE;
            await run('commit', ['-m', text]);
            await run('push', ['--set-upstream', 'origin', branch]);
            return true;
        },
        /**
         * 远端分支上的提交记录，最新在前。
         *
         * 远端页的历史不再依赖本机 `sync_history` 表：只要配了仓库地址，哪怕这台机器
         * 从没同步过，也能看到仓库里有过哪些版本。只读 `refs/remotes/origin/<branch>`，
         * 所以调用方必须先 fetch（`planRemoteRestore` / `listCommits` 都这么做）。
         *
         * 用 `%x1f`（单元分隔符）而不是空格来分字段：提交信息是用户可读文本，含空格。
         */
        async log({ limit = 50 } = {}) {
            requireUrl();
            const count = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 500) : 50;
            let stdout;
            try {
                stdout = (await run('log', [
                    `--max-count=${count}`,
                    '--format=%H%x1f%cI%x1f%s',
                    `refs/remotes/origin/${branch}`,
                ])).stdout;
            }
            catch (error) {
                // 空远端（分支还不存在）不是错误：历史就是空的。
                if (codeOf(error) === 'GIT_FAILED')
                    return [];
                throw error;
            }
            const commits = [];
            for (const line of stdout.split('\n')) {
                if (line === '')
                    continue;
                const [sha, at, subject] = line.split('\u001f');
                if (typeof sha !== 'string' || sha === '')
                    continue;
                commits.push({
                    sha,
                    at: typeof at === 'string' ? at : '',
                    subject: typeof subject === 'string' ? subject : '',
                });
            }
            return commits;
        },
        /** 读任意一次提交里的文件，用于"回退到某个版本"。 */
        async readAt(sha, path, { signal } = {}) {
            requireUrl();
            if (typeof sha !== 'string' || !/^[0-9a-f]{4,64}$/i.test(sha))
                fail('git', 'INVALID_COMMIT', 'invalid commit id');
            safePath(path, 'git');
            return (await run('show', [`${sha}:${path}`], { signal })).stdout;
        },
        // 只验可达性：能不能和远端说上话（认证 + 网络）。
        // 故意不加 --exit-code、不带 refspec——`ls-remote --exit-code origin
        // refs/heads/<branch>` 在空远端上会以 2 退出（没有这个 ref），而空远端正是
        // 首次推送前的正常状态。缺分支不算失败；"远端还没有 manifest"由
        // readRemoteManifest() 返回 null 来处理。
        async verifyReachable() {
            requireUrl();
            await run('ls-remote', ['origin']);
        },
        // 只读预检：问 git 有没有配置任何 credential.helper。
        // 从不调用 `credential fill`，也从不读取或保存凭据值。
        // 什么都没配时 `git config --get-all` 以 1 退出，即没有助手。
        // 必须走 configProbe：工作区是后来才创建的（join/backup 在守卫之后才调
        // ensureRepo），而 `git -C <不存在的目录> config` 以 128 退出，会把配了助手
        // 的机器误报成"没有助手"。
        async hasCredentialHelper() {
            // 通过 `transport` 调用，因为这个对象字面量内部拿不到同级的裸名字。
            return (await transport.credentialHelperNames()).length > 0;
        },
        // 配置里的助手名，例如 ['manager'] 或 ['wincred']。不是秘密：这是配置值，
        // 永远不是存下来的凭据。没有则返回 []。
        async credentialHelperNames() {
            try {
                const result = await configProbe(['--get-all', 'credential.helper']);
                return result.stdout.split(/\r?\n/u).map((line) => line.trim()).filter((line) => line !== '');
            }
            catch (error) {
                if (codeOf(error) === 'GIT_FAILED')
                    return [];
                throw error;
            }
        },
    };
    return transport;
}
/**
 * 从要展示的文本里抹掉可能泄漏的 URL 凭据与参数。
 *
 * @param {unknown} text 原始文本（通常是 git 的 stderr）。
 * @returns {string} 脱敏并截断到 500 字符的结果。
 */
export function scrub(text) {
    return redactError(text);
}
