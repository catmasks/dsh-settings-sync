/**
 * 读写 MCP 连接器自己的存储单元。
 *
 * 连接器把记录放在存储域 `mcp_connector` 的 `connections` 表里，JSON 后端把它存成
 * `<DSH_HOME>/storages/mcp_connector.json` 一个文档。那个域在连接器启动时就已打开，
 * 而一个 unit 只能有一个活动句柄，所以从这里再开一次会被拒（`already-open`）——
 * 走域服务读它对本插件不可行。
 *
 * 由此有两条结论，也决定了本模块的做法：
 *
 * - 读：文件每次变更都会被连接器重写，所以它总是最新的，直接读既安全也不会读到旧值。
 * - 写：连接器在内存里持有这张表，下次变更时会把整份文档重新发布。因此这里写进去的
 *   内容只保留到连接器再次动这张表为止——每次改动连接的恢复都报"需要重启"正是这个
 *   原因：重启后连接器加载文件，我们的记录才成为它的状态。写文件并如实告知用户重启，
 *   比假装已经立即生效要诚实。
 *
 * 文档里的其它内容（grants、catalog、snapshots、统计）语义上逐字节保留，只替换
 * `tables.connections`。
 */
import { join } from 'node:path';
import { writeFileAtomic } from '../core/atomic-write.js';
import { MCP_CONNECTIONS_TABLE, MCP_DOMAIN_NAME } from '../core/constants.js';
import { fail } from '../core/errors.js';
import { isDangerousKey } from './mcp-connections.js';

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * 构造一个不可被键名污染的连接表。用 `Object.create(null)` 让 `__proto__` 成为
 * 普通键而非原型设置器；同时在写入前拒绝危险键，双保险。仓库是他人可写的内容，
 * 一条 key 为 `__proto__` 的记录绝不能污染这张表或它的原型。
 */
function connectionTable(records) {
    const table = Object.create(null);
    for (const [key, record] of records) {
        if (typeof key !== 'string' || key === '' || isDangerousKey(key))
            continue;
        table[key] = record;
    }
    return table;
}

/**
 * 连接器存储单元的绝对路径。
 *
 * @param {string} homeDir DSH 主目录。
 * @returns {string} `<homeDir>/storages/mcp_connector.json`。
 */
export function mcpStorePath(homeDir) {
    return join(homeDir, 'storages', `${MCP_DOMAIN_NAME}.json`);
}

/**
 * 读取已存储的连接记录。
 *
 * 文件不存在意味着连接器从未在本机跑过，这是正常状态而非错误：返回空集并把
 * `present` 置为 false，好让备份能如实记下"没有连接"而不是编造一次失败。
 *
 * @param {{ homeDir: string, fs: { readFile: Function } }} ports DSH 主目录与
 *   窄 fs 端口（`readFile(path, 'utf8')`）。
 * @returns {Promise<{ records: Array<[string, object]>, present: boolean }>}
 *   未排序的 `[key, record]` 对，以及单元文件是否存在。
 */
export async function readMcpConnections({ homeDir, fs }) {
    const path = mcpStorePath(homeDir);
    let text;
    try {
        text = await fs.readFile(path, 'utf8');
    }
    catch (error) {
        if (error?.code === 'ENOENT')
            return { records: [], present: false };
        fail('mcp', 'READ_FAILED', `cannot read ${path}: ${error?.message ?? String(error)}`, error);
    }
    let document;
    try {
        document = JSON.parse(text);
    }
    catch (cause) {
        // 单元损坏是连接器自己该报的问题；在这里它只意味着没有东西可同步。
        // 让备份失败，就等于一个坏文件把其它所有层都堵死。
        return { records: [], present: true };
    }
    if (!isRecord(document) || !isRecord(document.tables))
        return { records: [], present: true };
    const table = document.tables[MCP_CONNECTIONS_TABLE];
    if (!isRecord(table))
        return { records: [], present: true };
    return { records: Object.entries(table), present: true };
}

/**
 * 用给定记录替换 `tables.connections`，其它表全部保留。
 *
 * 单元不存在时拒绝凭空造一个：连接器没装就没有 `unit` 头可写，猜一个会让真正的
 * 连接器把自己的存储当成外来文件而拒绝。
 *
 * @param {{ homeDir: string, fs: { readFile: Function, writeFile: Function },
 *   records: Array<[string, object]> }} ports DSH 主目录、fs 端口与要存的记录。
 * @returns {Promise<{ written: number, path: string }>} 实际写入的记录数。
 */
export async function writeMcpConnections({ homeDir, fs, records }) {
    const path = mcpStorePath(homeDir);
    let text;
    try {
        text = await fs.readFile(path, 'utf8');
    }
    catch (error) {
        if (error?.code === 'ENOENT') {
            // 没有可覆盖的东西。空写是无操作而非错误（在没有连接器的机器上回滚回
            // "无连接"本来就没有东西要撤销）；非空写则必须有单元。
            if (records.length === 0)
                return { written: 0, path };
            fail('mcp', 'CONNECTOR_NOT_INSTALLED', 'the MCP connector has no storage on this machine; install it and restore again');
        }
        fail('mcp', 'READ_FAILED', `cannot read ${path}: ${error?.message ?? String(error)}`, error);
    }
    let document;
    try {
        document = JSON.parse(text);
    }
    catch (cause) {
        // 这里单元损坏是致命的：覆盖它会毁掉连接器的数据，包括用户无法重新推导的
        // grants。
        fail('mcp', 'INVALID_STORE', `${path} is not valid JSON; refusing to overwrite it`, cause);
    }
    if (!isRecord(document) || !isRecord(document.unit) || !isRecord(document.tables)) {
        fail('mcp', 'INVALID_STORE', `${path} has no unit header; refusing to overwrite it`);
    }
    const table = connectionTable(records);
    const written = Object.keys(table).length;
    // records 非空却一条都没能通过（全是危险键）时，不能用空表覆盖掉本机已有连接，
    // 否则一条恶意记录反而能清空用户的整张表。当作没有可写内容处理。
    if (records.length > 0 && written === 0)
        fail('mcp', 'INVALID_RECORD', 'all connection keys were rejected as unsafe; refusing to overwrite the store');
    const next = { ...document, tables: { ...document.tables, [MCP_CONNECTIONS_TABLE]: table } };
    // 这份文档里有 grants 和连接器的其它状态，用户无法重新推导。半截写入等于永久
    // 丢失，所以必须走原子写：先写临时文件再改名，断电时旧的完整文档还在。
    await writeFileAtomic(fs, path, `${JSON.stringify(next, null, 2)}\n`, { sync: true });
    return { written, path };
}

/**
 * 撤销恢复时交回 `writeMcpConnections` 的记录。
 *
 * 快照存的是恢复前 `tables.connections` 的内容，所以回滚必须原样写回——包括删掉
 * 恢复新增的键。是替换语义而不是合并：只把旧记录加回去的回滚会留下刚恢复的那些，
 * 机器上依然多出它原本没有的服务器。
 *
 * @param {unknown} snapshot 恢复开始时记录的 `snapshot.connections`。
 * @returns {Array<[string, object]>} 要存回去的 `[key, record]` 对。
 */
export function connectionsFromSnapshot(snapshot) {
    if (!Array.isArray(snapshot))
        return [];
    const records = [];
    for (const item of snapshot) {
        if (!isRecord(item) || typeof item.key !== 'string' || item.key === '' || isDangerousKey(item.key) || !isRecord(item.record))
            continue;
        records.push([item.key, item.record]);
    }
    return records;
}
