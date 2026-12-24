/**
 * 面板与 Host 的同源 HTTP 通道。
 *
 * 运行时数据（状态、进度、结果、诊断、提交历史）写在插件私有存储域的
 * `panel_channel` 表里，面板通过同源 GET 读回；面板动作与探测触发器通过
 * POST 发给 Host。它们都不再借用 profile 配置文件做消息总线：
 * 配置文件只留用户可编辑的配置项，不会被心跳和提交历史撑爆。
 *
 * 路由默认 `auth: 'required'`：由宿主 webServer 的认证层校验同源浏览器会话，
 * 本模块不自行处理凭据、也不把任何请求体回显到响应里。
 */
import { PANEL_API_MAX_BODY_BYTES, PANEL_API_PREFIX, PANEL_CHANNELS } from '../core/constants.js';
import { parseActionPayload } from './actions.js';

/** 面板可触发的非同步动作。 */
export const TRIGGER_KINDS = Object.freeze(['git-probe', 'open-logs']);
/** 所有响应都不缓存、不允许被中间层当脚本解释。 */
const RESPONSE_HEADERS = Object.freeze({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
});

function sendJson(res, status, payload) {
    res.statusCode = status;
    for (const [name, value] of Object.entries(RESPONSE_HEADERS)) {
        res.setHeader(name, value);
    }
    res.end(JSON.stringify(payload));
}

/** 有上限地读取 JSON 请求体；超限、空体或坏 JSON 一律拒绝。 */
async function readJsonBody(req) {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > PANEL_API_MAX_BODY_BYTES) {
        throw new Error('request body exceeds limit');
    }
    const chunks = [];
    let total = 0;
    for await (const chunk of req) {
        total += chunk.length;
        if (total > PANEL_API_MAX_BODY_BYTES) {
            throw new Error('request body exceeds limit');
        }
        chunks.push(chunk);
    }
    if (total === 0) {
        throw new Error('empty request body');
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

/**
 * 注册面板 HTTP 路由。
 *
 * @param {object} ports
 * @param {object} ports.webServer 宿主 `webServer` 服务（`register`）。
 * @param {() => Promise<object>} ports.getDomain 惰性打开插件存储域句柄。
 * @param {(request: { nonce: number, id: string, arg: string }) => Promise<void>} ports.onAction
 * @param {(kind: 'git-probe' | 'open-logs') => Promise<void>} ports.onTrigger
 * @param {(stage: string, error: unknown) => void} [ports.onError] 处理失败时的脱敏上报口。
 * @returns {() => void} 撤销全部路由的清理函数。
 */
export function createPanelChannel({ webServer, getDomain, onAction, onTrigger, onError }) {
    const report = (stage, error) => {
        if (typeof onError === 'function') onError(stage, error);
    };
    const readState = async () => {
        const domain = await getDomain();
        const table = domain.table('panel_channel');
        const value = {};
        for (const [channel, key] of Object.entries(PANEL_CHANNELS)) {
            const row = table.get(key);
            if (row !== undefined && row !== null && typeof row.value === 'string') {
                value[channel] = row.value;
            }
        }
        return value;
    };
    const methodNotAllowed = (res) => {
        res.setHeader('Allow', 'GET, HEAD');
        sendJson(res, 405, { ok: false, error: 'method-not-allowed' });
    };
    const badRequest = (res) => sendJson(res, 400, { ok: false, error: 'bad-request' });
    const routes = [
        {
            kind: 'exact',
            path: `${PANEL_API_PREFIX}/state`,
            handler: async (req, res) => {
                if (req.method !== 'GET' && req.method !== 'HEAD') {
                    methodNotAllowed(res);
                    return;
                }
                try {
                    sendJson(res, 200, { ok: true, value: await readState() });
                }
                catch (error) {
                    report('panel-state', error);
                    sendJson(res, 503, { ok: false, error: 'state-unavailable' });
                }
            },
        },
        {
            kind: 'exact',
            path: `${PANEL_API_PREFIX}/action`,
            handler: async (req, res) => {
                if (req.method !== 'POST') {
                    res.setHeader('Allow', 'POST');
                    sendJson(res, 405, { ok: false, error: 'method-not-allowed' });
                    return;
                }
                let payload;
                try {
                    payload = parseActionPayload(await readJsonBody(req));
                }
                catch (error) {
                    report('panel-action-read', error);
                    badRequest(res);
                    return;
                }
                if (payload === null) {
                    badRequest(res);
                    return;
                }
                try {
                    await onAction(payload);
                }
                catch (error) {
                    report('panel-action', error);
                    sendJson(res, 500, { ok: false, error: 'action-failed' });
                    return;
                }
                sendJson(res, 200, { ok: true });
            },
        },
        {
            kind: 'exact',
            path: `${PANEL_API_PREFIX}/trigger`,
            handler: async (req, res) => {
                if (req.method !== 'POST') {
                    res.setHeader('Allow', 'POST');
                    sendJson(res, 405, { ok: false, error: 'method-not-allowed' });
                    return;
                }
                let payload;
                try {
                    payload = await readJsonBody(req);
                }
                catch (error) {
                    report('panel-trigger-read', error);
                    badRequest(res);
                    return;
                }
                if (payload === null || typeof payload !== 'object' || Array.isArray(payload)
                    || Object.keys(payload).length !== 1 || !TRIGGER_KINDS.includes(payload.kind)) {
                    badRequest(res);
                    return;
                }
                try {
                    await onTrigger(payload.kind);
                }
                catch (error) {
                    report('panel-trigger', error);
                    sendJson(res, 500, { ok: false, error: 'trigger-failed' });
                    return;
                }
                sendJson(res, 200, { ok: true });
            },
        },
    ];
    const disposers = routes.map((route) => webServer.register({ ...route, auth: 'required' }));
    return () => {
        for (const dispose of disposers) {
            if (typeof dispose === 'function') dispose();
        }
    };
}
