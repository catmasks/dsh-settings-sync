/**
 * MCP 连接定义：同步"有哪些服务器"这件事里纯粹的那一半。
 *
 * 一条连接记录是个小对象，说明服务器在哪、怎么启动（transport、url 或
 * command + args、env、headers）。同一个对象也可能带着凭据：`auth.bearerToken`、
 * `auth.apiKeyValue`，或 `headers` 里的 `Authorization`。这些永远不离开本机。
 *
 * 由此得到两条规则，也就是本模块的全部：
 *
 * - 出去：丢掉每个秘密和每个本机路径，并**上报**丢掉的键，好让面板说清哪条连接
 *   在另一台机器上需要重新填凭据。一条悄悄恢复却没带 token 的连接，看起来像同步
 *   出了 bug，而不是被做了脱敏。
 *
 * - 进来：合并而不是替换。顶层用 `{...current, ...incoming}`，`env`/`headers`
 *   同样处理，这样只存在于本机的凭据得以保留，同时套用仓库带来的形状。整条覆盖
 *   会删掉本机的 token，把一次设置恢复变成一次坏掉的集成。
 *
 * 这里只用 Node 内置模块：不碰服务、不做 I/O，所以每个分支都能直接测试。
 */
import { DENYLIST_KEY_RE, PATH_VALUE_RE } from '../core/constants.js';

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * 会污染普通对象查找表的键。`{}` 上的 `__proto__` 赋值会改原型，`constructor`/
 * `prototype` 同样能在后续属性查找里冒充内建值。仓库是可被他人写的内容，
 * 连接的 key 绝不能是这几个值——在解析、可写性检查、写回三处都挡一道。
 */
export function isDangerousKey(key) {
    return key === '__proto__' || key === 'constructor' || key === 'prototype';
}

// 属于结构而非内容的键，永远保留：没有 `key`/`transport`/`serverName` 连校验都
// 过不了，而丢掉 `enabled` 会让服务器被悄悄重新打开。
const STRUCTURAL_KEYS = Object.freeze(['key', 'connectorId', 'kind', 'name', 'serverKey', 'transport', 'serverName']);

// 嵌套映射，其**值**可能是秘密（`API_KEY=...`）或路径（`PATH=D:\...`）。
// 逐项清洗而不是整块丢弃，因为同一张映射里安全的项是真实配置。
const MAPPED_KEYS = Object.freeze(['env', 'headers']);

// 永不同步、也永不合并。`auth` 就是凭据块本身；`localOverrides` 是本机的本地
// 改动；`lastError` 是运行期观测；`cwd` 是本机的绝对路径。
const ALWAYS_LOCAL_KEYS = Object.freeze(['auth', 'localOverrides', 'lastError', 'pendingAuthorization', 'cwd']);

// 判断一个值是否值得在往返后仍报给用户。空对象正是"没配凭据"的样子，把它报上去
// 会让每个服务器都进"需要重新填写"名单。
function hasContent(value) {
    if (value === undefined || value === null || value === '')
        return false;
    if (Array.isArray(value))
        return value.length > 0;
    if (isRecord(value))
        return Object.keys(value).length > 0;
    return true;
}

// 是路径的值就是路径，出现在哪里都一样。
function isLocalValue(value) {
    return typeof value === 'string' && PATH_VALUE_RE.test(value);
}

/**
 * 去掉一条连接记录里绝不能同步的部分。
 *
 * @param {unknown} raw 一条已存储的连接记录。
 * @returns {{ value: object | undefined, withheld: string[] }} 清洗后的记录
 *   （没有可同步内容时为 undefined），以及被移除项的点分名字，供面板展示。
 */
export function sanitizeConnection(raw) {
    if (!isRecord(raw))
        return { value: undefined, withheld: [] };
    const withheld = [];
    const value = {};
    for (const [key, child] of Object.entries(raw)) {
        if (ALWAYS_LOCAL_KEYS.includes(key)) {
            // 只有确实存在凭据时才上报：每条记录都报一个空的 `auth: {}`
            // 只会让报告变成无用的噪音。
            if (hasContent(child)) {
                withheld.push(key);
            }
            continue;
        }
        if (MAPPED_KEYS.includes(key)) {
            const kept = {};
            for (const [inner, innerValue] of Object.entries(isRecord(child) ? child : {})) {
                if (DENYLIST_KEY_RE.test(inner) || isLocalValue(innerValue)) {
                    withheld.push(`${key}.${inner}`);
                    continue;
                }
                kept[inner] = innerValue;
            }
            value[key] = kept;
            continue;
        }
        if (DENYLIST_KEY_RE.test(key)) {
            withheld.push(key);
            continue;
        }
        // 结构字段既不是秘密也不是路径，即使名字恰好命中可疑子串也保留。
        if (!STRUCTURAL_KEYS.includes(key) && isLocalValue(child)) {
            withheld.push(key);
            continue;
        }
        value[key] = child;
    }
    return { value: Object.keys(value).length === 0 ? undefined : value, withheld };
}

/**
 * 清洗整组连接。
 *
 * @param {Iterable<[string, unknown]>} entries `[key, record]` 对。
 * @returns {{ connections: Array<{ key: string, record: object }>,
 *   withheld: Array<{ key: string, keys: string[] }> }} 可同步的记录，以及每条
 *   连接留下了哪些字段。
 */
export function sanitizeConnectionSet(entries) {
    const connections = [];
    const withheld = [];
    for (const [key, raw] of entries) {
        if (typeof key !== 'string' || key === '' || isDangerousKey(key))
            continue;
        const { value, withheld: keys } = sanitizeConnection(raw);
        if (keys.length > 0)
            withheld.push({ key, keys: [...new Set(keys)].sort() });
        if (value === undefined)
            continue;
        connections.push({ key, record: value });
    }
    connections.sort((left, right) => (left.key < right.key ? -1 : left.key > right.key ? 1 : 0));
    withheld.sort((left, right) => (left.key < right.key ? -1 : left.key > right.key ? 1 : 0));
    return { connections, withheld };
}

/**
 * 写进仓库的负载。
 *
 * `withheld` 存在同一个文件里而不是公共的排除报告里：它只在所描述的那条连接旁边
 * 才有意义，而恢复时需要能告诉用户"这个服务器回来了，但没带 token"。
 *
 * @param {{ connections: Array<{ key: string, record: object }>,
 *   withheld: Array<{ key: string, keys: string[] }> }} set 清洗后的集合。
 * @returns {{ connections: object[], withheld: object[] }} 纯 JSON 值。
 */
export function connectionsToJson(set) {
    return {
        connections: set.connections.map((item) => item.record),
        withheld: set.withheld,
    };
}

/**
 * 把仓库负载解析回集合。
 *
 * 故意宽容：旧文件或手改过的文件不该让一次已经装完包的恢复中途失败。不可用的内容
 * 直接缺席，调用方只报数量，不在应用途中抛错。
 *
 * @param {unknown} raw `mcp/connections.json` 解析出的 JSON。
 * @returns {{ connections: Array<{ key: string, record: object }>,
 *   withheld: Array<{ key: string, keys: string[] }> }} 可用的子集。
 */
export function parseConnections(raw) {
    if (!isRecord(raw))
        return { connections: [], withheld: [] };
    const connections = [];
    for (const item of Array.isArray(raw.connections) ? raw.connections : []) {
        if (!isRecord(item))
            continue;
        const key = typeof item.key === 'string' ? item.key : '';
        if (key === '' || isDangerousKey(key) || typeof item.transport !== 'string' || typeof item.serverName !== 'string')
            continue;
        // 仓库内容是不可信输入：即使这份文件出自本插件，也可能被人手改过或被
        // 有写权限的人塞进凭据。入站再清洗一次，把 auth / cwd / 路径值 / 敏感
        // 键名剥掉，绝不让仓库数据有机会写进本机的凭据块。
        const { value } = sanitizeConnection(item);
        if (value === undefined)
            continue;
        connections.push({ key, record: value });
    }
    const withheld = [];
    for (const item of Array.isArray(raw.withheld) ? raw.withheld : []) {
        if (!isRecord(item) || typeof item.key !== 'string')
            continue;
        const keys = (Array.isArray(item.keys) ? item.keys : []).filter((key) => typeof key === 'string' && key !== '');
        if (keys.length > 0)
            withheld.push({ key: item.key, keys });
    }
    return { connections, withheld };
}

/**
 * 把远端来的连接合并进本机已有的记录。
 *
 * 顶层与两张值映射做合并，其余一律用远端值覆盖。结果就是恢复要写入的内容，也是
 * 这个函数存在的理由：负载故意不含 `auth`，若整条替换就会丢掉本机 token，让用户
 * 在一次"成功"的恢复之后得到一个认证不了的连接。
 *
 * @param {object | undefined} current 本机已有的记录（可能没有）。
 * @param {object} incoming 来自仓库的已清洗记录。
 * @returns {object} 要存下的记录。
 */
export function mergeConnection(current, incoming) {
    const base = isRecord(current) ? current : {};
    // 先展开，再把"只属于本机"的键强制写回 base 的值。incoming 经过
    // parseConnections 的二次清洗本不该带这些键，但合并函数是对外导出的纯函数，
    // 任何调用方都不该有机会用它把本机凭据覆盖掉——纵深防御，绝不信任入参。
    const merged = { ...base, ...incoming };
    for (const key of ALWAYS_LOCAL_KEYS) {
        if (Object.prototype.hasOwnProperty.call(base, key))
            merged[key] = base[key];
        else
            delete merged[key];
    }
    for (const key of MAPPED_KEYS) {
        const local = isRecord(base[key]) ? base[key] : {};
        const remote = isRecord(incoming[key]) ? incoming[key] : undefined;
        if (remote === undefined)
            continue;
        // 入站的 env/headers 也要逐项清洗：远端映射里的敏感键或本机路径值
        // 绝不能借合并覆盖本机的同名项（例如 Authorization、API_KEY）。
        const cleanRemote = {};
        for (const [inner, innerValue] of Object.entries(remote)) {
            if (DENYLIST_KEY_RE.test(inner) || isLocalValue(innerValue))
                continue;
            cleanRemote[inner] = innerValue;
        }
        merged[key] = { ...local, ...cleanRemote };
    }
    // 时间戳描述的是本机这条记录，而不是仓库里的。采用远端的 `updatedAt` 会让每台
    // 别的机器都显得刚被编辑过。
    if (typeof base.createdAt === 'number')
        merged.createdAt = base.createdAt;
    merged.updatedAt = Date.now();
    return merged;
}

/**
 * 连接记录是否完整到可以写入。
 *
 * 连接器自己的 schema 会拒绝缺 key 或 serverName 的记录；写进去会在它的域里失败
 * 并中止整次恢复，所以检查放在这里、逐条进行，跳过的代价可以承受。
 *
 * @param {unknown} record 候选记录。
 * @returns {boolean} 可以直接存下时为 true。
 */
export function isStorableConnection(record) {
    if (!isRecord(record))
        return false;
    if (typeof record.key !== 'string' || record.key === '' || isDangerousKey(record.key))
        return false;
    if (typeof record.connectorId !== 'string' || record.connectorId === '')
        return false;
    if (typeof record.name !== 'string' || record.name === '')
        return false;
    if (typeof record.serverName !== 'string' || record.serverName === '')
        return false;
    if (record.transport !== 'stdio' && record.transport !== 'sse' && record.transport !== 'streamable-http')
        return false;
    return true;
}
