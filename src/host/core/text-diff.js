/**
 * 行级差异：把「本机这一版」和「仓库这一版」的同一份文件摊开成一段可比对的内容。
 *
 * 为什么不用 `git diff`：判定谁是冲突仍然由哈希三方比对说了算（见 `differ.js`），
 * 这里只负责**展示**。走 git 要么把两侧内容先落成临时文件再 `git diff --no-index`，
 * 要么造一棵临时索引，两者都要在磁盘上留下中间态，且对 CRLF、编码、路径转义各有
 * 一套自己的规矩；而这段代码只需要在内存里比较两个字符串。纯函数、可单测、没有
 * 副作用，出错也只是少显示一段差异，不会影响恢复本身。
 *
 * 差异的规模必须有上限：它最终会进 volatile 的 `syncResult` 字段（一个 JSON 字符串），
 * 几份 512 KB 的技能文档全文塞进去会把面板拖死。所以这里同时限制输出行数与 LCS
 * 的计算量，超出时明确标成 `truncated`，而不是静默截断让人以为文件就这么点。
 */

/** 一次比对最多输出多少行（含上下文）。 */
const MAX_DIFF_LINES = 400;
/** LCS 表的格子上限；再大就退化成「整段替换」，避免 O(n*m) 把主线程卡住。 */
const MAX_LCS_CELLS = 250_000;
/** 一段差异前后各保留多少行上下文。 */
const CONTEXT_LINES = 3;

/**
 * 把文本切成行。
 *
 * 统一按 `\n` 切并去掉 `\r`，这样同一个文件在 Windows 与 Linux 上写出来只在
 * 换行符上不同的那一版，不会显示成「每一行都改了」。
 *
 * @param {string} text 文件原文。
 * @returns {string[]} 行数组（不含行尾换行）。
 */
function splitLines(text) {
    const normalised = text.includes('\r\n') ? text.replace(/\r\n/g, '\n') : text;
    const lines = normalised.split('\n');
    // 以换行结尾的文件，split 会在末尾多出一个空串。它不是一行内容，
    // 留着会让每次差异都凭空多一条"新增空行"。
    if (lines.length > 0 && lines[lines.length - 1] === '')
        lines.pop();
    return lines;
}

/** 文本里出现 NUL 就当成二进制：按行比对没有意义。 */
function looksBinary(text) {
    return typeof text === 'string' && text.includes('\u0000');
}

/**
 * 最长公共子序列，返回逐行的操作序列。
 *
 * 只处理裁剪过公共前后缀之后的中间段，所以真实规模远小于两个文件的长度。
 * 超过格子上限时退化成「旧的全删、新的全加」——那仍然是一份诚实的差异，
 * 只是不如逐行对齐精细。
 *
 * @param {string[]} left 本机行。
 * @param {string[]} right 仓库行。
 * @returns {Array<{ op: ' ' | '-' | '+', text: string }>}
 */
function lcsOps(left, right) {
    const n = left.length;
    const m = right.length;
    if (n === 0)
        return right.map((text) => ({ op: '+', text }));
    if (m === 0)
        return left.map((text) => ({ op: '-', text }));
    if (n * m > MAX_LCS_CELLS) {
        return [
            ...left.map((text) => ({ op: '-', text })),
            ...right.map((text) => ({ op: '+', text })),
        ];
    }
    // table[i][j] = left[i..] 与 right[j..] 的 LCS 长度。
    const table = new Array(n + 1);
    for (let i = 0; i <= n; i += 1)
        table[i] = new Int32Array(m + 1);
    for (let i = n - 1; i >= 0; i -= 1) {
        const row = table[i];
        const next = table[i + 1];
        for (let j = m - 1; j >= 0; j -= 1) {
            row[j] = left[i] === right[j]
                ? next[j + 1] + 1
                : Math.max(next[j], row[j + 1]);
        }
    }
    const ops = [];
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
        if (left[i] === right[j]) {
            ops.push({ op: ' ', text: left[i] });
            i += 1;
            j += 1;
        }
        else if (table[i + 1][j] >= table[i][j + 1]) {
            ops.push({ op: '-', text: left[i] });
            i += 1;
        }
        else {
            ops.push({ op: '+', text: right[j] });
            j += 1;
        }
    }
    while (i < n) {
        ops.push({ op: '-', text: left[i] });
        i += 1;
    }
    while (j < m) {
        ops.push({ op: '+', text: right[j] });
        j += 1;
    }
    return ops;
}

/**
 * 把操作序列收成带上下文的差异块（hunk）。
 *
 * 连续相等的行超过 `2 * CONTEXT_LINES` 时折成两个块，中间那段不输出——和
 * `diff -u` 的观感一致。每块都带两侧的起始行号，面板可以据此显示「第几行起」。
 *
 * @param {Array<{ op: string, text: string }>} ops 操作序列。
 * @param {{ maxLines?: number }} [options] 输出行数上限。
 * @returns {{ hunks: object[], added: number, removed: number, truncated: boolean }}
 */
function toHunks(ops, options = {}) {
    const maxLines = options.maxLines ?? MAX_DIFF_LINES;
    // 先找出所有变更的位置，再按「间隔超过上下文就断开」分组。
    const changes = [];
    for (let index = 0; index < ops.length; index += 1) {
        if (ops[index].op !== ' ')
            changes.push(index);
    }
    let added = 0;
    let removed = 0;
    for (const index of changes) {
        if (ops[index].op === '+')
            added += 1;
        else
            removed += 1;
    }
    if (changes.length === 0)
        return { hunks: [], added: 0, removed: 0, truncated: false };
    const groups = [];
    let start = changes[0];
    let end = changes[0];
    for (const index of changes.slice(1)) {
        if (index - end <= CONTEXT_LINES * 2)
            end = index;
        else {
            groups.push([start, end]);
            start = index;
            end = index;
        }
    }
    groups.push([start, end]);
    // 每块两侧的行号：把这块之前的所有行按操作符数一遍即可。
    const lineAt = new Array(ops.length + 1);
    lineAt[0] = { old: 0, new: 0 };
    for (let index = 0; index < ops.length; index += 1) {
        const previous = lineAt[index];
        const op = ops[index].op;
        lineAt[index + 1] = {
            old: previous.old + (op === '+' ? 0 : 1),
            new: previous.new + (op === '-' ? 0 : 1),
        };
    }
    const hunks = [];
    let emitted = 0;
    let truncated = false;
    for (const [first, last] of groups) {
        if (emitted >= maxLines) {
            truncated = true;
            break;
        }
        const from = Math.max(0, first - CONTEXT_LINES);
        const to = Math.min(ops.length, last + CONTEXT_LINES + 1);
        const lines = [];
        for (let index = from; index < to; index += 1) {
            if (emitted >= maxLines) {
                truncated = true;
                break;
            }
            lines.push({ op: ops[index].op, text: ops[index].text });
            emitted += 1;
        }
        if (lines.length === 0)
            break;
        hunks.push({
            oldStart: lineAt[from].old + 1,
            newStart: lineAt[from].new + 1,
            lines,
        });
    }
    return { hunks, added, removed, truncated };
}

/**
 * 比对两侧文本，产出面板能直接渲染的差异。
 *
 * @param {string | undefined} localText 本机版本；`undefined` 表示本机没有这个文件。
 * @param {string | undefined} remoteText 仓库版本；`undefined` 表示仓库没有这个文件。
 * @param {{ maxLines?: number }} [options]
 * @returns {{ missing: 'local' | 'remote' | null, binary: boolean, added: number, removed: number, truncated: boolean, hunks: object[] }}
 */
export function diffText(localText, remoteText, options = {}) {
    const hasLocal = typeof localText === 'string';
    const hasRemote = typeof remoteText === 'string';
    const missing = hasLocal && !hasRemote ? 'remote' : !hasLocal && hasRemote ? 'local' : null;
    if ((hasLocal && looksBinary(localText)) || (hasRemote && looksBinary(remoteText))) {
        return { missing, binary: true, added: 0, removed: 0, truncated: false, hunks: [] };
    }
    const left = hasLocal ? splitLines(localText) : [];
    const right = hasRemote ? splitLines(remoteText) : [];
    // 公共前后缀先剥掉：技能文档常常整篇只改一段，不剥的话 LCS 表会白算一大片。
    let head = 0;
    while (head < left.length && head < right.length && left[head] === right[head])
        head += 1;
    let tail = 0;
    while (tail < left.length - head &&
        tail < right.length - head &&
        left[left.length - 1 - tail] === right[right.length - 1 - tail])
        tail += 1;
    const middleLeft = left.slice(head, left.length - tail);
    const middleRight = right.slice(head, right.length - tail);
    const ops = [
        ...left.slice(0, head).map((text) => ({ op: ' ', text })),
        ...lcsOps(middleLeft, middleRight),
        ...left.slice(left.length - tail).map((text) => ({ op: ' ', text })),
    ];
    const { hunks, added, removed, truncated } = toHunks(ops, options);
    return { missing, binary: false, added, removed, truncated, hunks };
}
