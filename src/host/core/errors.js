/**
 * 全局唯一错误类型。
 *
 * 只带 stage、code 和一句可读原因，绝不带字段值或密钥——错误信息会写进配置、
 * 显示在面板上，也可能进日志。
 */
export class SyncError extends Error {
    constructor(stage, code, message, cause) {
        super(`[${stage}] ${code}: ${message}`, cause === undefined ? undefined : { cause });
        this.name = 'SyncError';
        this.stage = stage;
        this.code = code;
    }
}
/**
 * 抛出 SyncError 的快捷方式。
 *
 * @param {string} stage 出错层：git、restore、writer 等。
 * @param {string} code 稳定错误码，面板靠它匹配提示文案。
 * @param {string} message 给人看的一句话。
 * @param {unknown} [cause] 原始错误，保留堆栈。
 */
export function fail(stage, code, message, cause) {
    throw new SyncError(stage, code, message, cause);
}
/**
 * 判断是否本插件抛出的错误。
 *
 * 面板据此决定显示原始信息还是笼统的「某某失败」——非 SyncError 说明是意外，
 * 原始信息才有诊断价值。
 */
export function isSyncError(error) {
    return error instanceof SyncError;
}

/**
 * 抹掉一段要展示或落库的文本里可能带的凭据。
 *
 * 错误信息会写进活动时间线、显示在面板、也可能进日志，而它们可能来自 git stderr、
 * 安装器、连接器或任意 host 详情——这些来源都可能把带 token 的 URL、Bearer 头或
 * 整个 PEM 私钥原样吐出来。所有对外路径都必须先过这里。宁可少显示一点，也不把
 * 用户的密钥泄漏到面板上。
 *
 * @param {unknown} text 原始文本。
 * @returns {string} 脱敏并截断到 500 字符的结果。
 */
export function redactError(text) {
    const value = typeof text === 'string' ? text : String(text ?? '');
    return value
        // PEM / 私钥整块——每个字节都是秘密，不能只截开头。
        .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[REDACTED PRIVATE KEY]')
        // URL 内嵌凭据：//user:pass@host。
        .replace(/\/\/[^\/@\s]+@/g, '//***@')
        // Bearer / Basic 头。
        .replace(/(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 ***')
        // 查询串或键值形式的关键字参数。
        .replace(/(token|password|secret|api[_-]?key|private[_-]?key|authorization)=[^\s&]+/gi, '$1=***')
        // JSON 形式："token": "sk-..." / "apiKey":"xyz"。
        .replace(/("(?:token|password|secret|api[_-]?key|private[_-]?key|authorization)"\s*:\s*)"(?:[^"\\]|\\.)*"/gi, '$1"***"')
        // 冒号形式：X-Api-Key: sk-... / password: hunter2（负向断言排除 URL 的 //）。
        .replace(/\b(token|password|secret|api[_-]?key|private[_-]?key|authorization|x-api-key)\b(\s*:\s*)(?!\/\/)[^\s,;"'}\]]+/gi, '$1$2***')
        .slice(0, 500);
}
