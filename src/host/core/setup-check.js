/**
 * 连接配置的校验：没有仓库地址，同步根本无法开始。
 *
 * 这里只判断"能不能开工"，不碰文件、不发网络请求。
 */
import { homedir } from 'node:os';
import { join } from 'node:path';
/** 工作区留空时使用的默认目录名，位于用户主目录下。 */
export const DEFAULT_WORKSPACE_DIR_NAME = '.dsh-settings-sync';
/**
 * DSH 自己的数据目录（技能、连接器存储、全局指令都在这下面）。
 *
 * 这里必须区分两个"家目录"：`os.homedir()` 是 `C:/Users/IT`，而 DSH 的数据全在
 * `C:/Users/IT/.dsh` 里。曾经这里错用了前者，于是 MCP 连接、技能、Agent 预设、
 * 全局指令四层的采集路径全部指向不存在的目录——读不到就当"本机没有这类数据"，
 * 备份与快照里永远是 0 个文件，回滚自然也无从谈起。用户看到的"mcp / skill 完全
 * 没回滚"不是回滚漏了，而是这些数据从来没被备份过。
 *
 * 宿主通过 `DSH_HOME` 告诉我们真实位置；没设时按约定退到 `~/.dsh`。
 *
 * @param {NodeJS.ProcessEnv} [env] 环境变量表（默认真实进程环境）。
 * @param {string} [home] 用户主目录（默认 `os.homedir()`）。
 * @returns {string} DSH 数据目录的绝对路径。
 */
export function resolveDshHome(env = process.env, home = homedir()) {
    const configured = env?.DSH_HOME;
    if (typeof configured === 'string' && configured.trim() !== '')
        return configured;
    return join(home, '.dsh');
}
/**
 * 算出工作区默认路径。
 *
 * 面板把这个位置当作占位提示显示，所以留空必须意味着"就用它"，而不是"报错"。
 *
 * @param {string} homeDir 用户主目录。
 * @returns {string} 默认工作区的绝对路径。
 */
export function defaultWorkspacePath(homeDir) {
    return join(homeDir, DEFAULT_WORKSPACE_DIR_NAME);
}
/**
 * 列出仍然为空、又没有默认值的设置项。
 *
 * 只报真正缺的项：已经填了仓库的用户不该再被要求填一次。工作区路径故意不在
 * 这个列表里——它有 {@link defaultWorkspacePath} 兜底。
 *
 * @param {{ repo?: unknown }} settings 当前连接配置。
 * @returns {string[]} 缺失的字段名；配置齐全时为空数组。
 */
export function missingConnectionSettings(settings) {
    // 只有真正的仓库 URL 才算数。清空配置项时这里会收到 null，而面板里多打一个
    // 空格会得到纯空白串——两者都不能用，过去却都能绕过严格的 `=== ''` 判断，
    // 直到更晚才以 INVALID_REPO 的形式炸掉。
    const repo = settings?.repo;
    return typeof repo === 'string' && repo.trim() !== '' ? [] : ['repo'];
}
/**
 * 把缺失项拼成给用户看的一句话。
 *
 * @param {string[]} missing {@link missingConnectionSettings} 的结果。
 * @returns {string} 只点名缺失字段的提示。
 */
export function describeMissingSettings(missing) {
    return `missing required setting(s): ${missing.join(', ')}`;
}
