// 行级差异只服务于展示：判定谁是冲突仍然由 differ.js 的哈希三方比对说了算。
// 所以这里测的是"读得懂吗""会不会炸""规模有没有上限"，而不是合并语义。

import test from 'node:test';
import assert from 'node:assert/strict';
import { diffText } from '../src/host/core/text-diff.js';

/** 把所有 hunk 的行摊平成一条字符串，方便断言内容。 */
function flat(result) {
    return result.hunks
        .flatMap((hunk) => hunk.lines)
        .map((line) => `${line.op}${line.text}`)
        .join('\n');
}

test('identical text produces no hunks', () => {
    const result = diffText('alpha\nbeta\n', 'alpha\nbeta\n');
    assert.equal(result.missing, null);
    assert.equal(result.binary, false);
    assert.equal(result.added, 0);
    assert.equal(result.removed, 0);
    assert.deepEqual(result.hunks, []);
});

test('a single changed line is reported as one removal and one addition', () => {
    const result = diffText('alpha\nbeta\ngamma\n', 'alpha\nBETA\ngamma\n');
    assert.equal(result.added, 1);
    assert.equal(result.removed, 1);
    const text = flat(result);
    assert.match(text, /^-beta$/m);
    assert.match(text, /^\+BETA$/m);
    // 未改动的行作为上下文出现，用户才知道改动落在哪。
    assert.match(text, /^ alpha$/m);
    assert.match(text, /^ gamma$/m);
});

test('an inserted line keeps the surrounding lines as context', () => {
    const result = diffText('one\nthree\n', 'one\ntwo\nthree\n');
    assert.equal(result.added, 1);
    assert.equal(result.removed, 0);
    assert.match(flat(result), /^\+two$/m);
});

test('a file that only exists in the repository is marked as missing locally', () => {
    const result = diffText(undefined, 'alpha\n');
    assert.equal(result.missing, 'local');
    assert.equal(result.added, 1);
});

test('a file that only exists on this machine is marked as missing remotely', () => {
    const result = diffText('alpha\n', undefined);
    assert.equal(result.missing, 'remote');
    assert.equal(result.removed, 1);
});

test('CRLF and LF versions of the same file are not reported as a full rewrite', () => {
    const result = diffText('alpha\r\nbeta\r\n', 'alpha\nbeta\n');
    assert.equal(result.added, 0);
    assert.equal(result.removed, 0);
    assert.deepEqual(result.hunks, []);
});

test('a NUL byte marks the payload as binary and skips the line diff', () => {
    const result = diffText('alpha\u0000beta', 'alpha\u0000gamma');
    assert.equal(result.binary, true);
    assert.deepEqual(result.hunks, []);
});

test('distant changes fold into separate hunks instead of one long block', () => {
    const before = Array.from({ length: 40 }, (_, index) => `line ${index}`);
    const after = [...before];
    after[2] = 'changed near the top';
    after[35] = 'changed near the bottom';
    const result = diffText(before.join('\n'), after.join('\n'));
    assert.equal(result.hunks.length, 2);
    // 中间那段没改的内容不该整段搬进负载。
    assert.ok(result.hunks[0].lines.length < 20);
});

test('the output is capped and says so instead of pretending the file ends there', () => {
    const before = Array.from({ length: 600 }, (_, index) => `line ${index}`);
    const after = before.map((line) => `${line} changed`);
    const result = diffText(before.join('\n'), after.join('\n'), { maxLines: 20 });
    const emitted = result.hunks.reduce((total, hunk) => total + hunk.lines.length, 0);
    assert.equal(emitted, 20);
    assert.equal(result.truncated, true);
    // 计数仍然是完整的：截断的只是展示，不是统计。
    assert.equal(result.removed, 600);
    assert.equal(result.added, 600);
});

test('a huge payload degrades to a whole-block replacement rather than stalling', () => {
    const before = Array.from({ length: 900 }, (_, index) => `left ${index}`);
    const after = Array.from({ length: 900 }, (_, index) => `right ${index}`);
    const result = diffText(before.join('\n'), after.join('\n'), { maxLines: 5 });
    assert.equal(result.removed, 900);
    assert.equal(result.added, 900);
    assert.equal(result.truncated, true);
});

test('hunk line numbers point at where the change starts', () => {
    const before = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].join('\n');
    const after = ['a', 'b', 'c', 'd', 'E', 'f', 'g', 'h'].join('\n');
    const result = diffText(before, after);
    assert.equal(result.hunks.length, 1);
    assert.ok(result.hunks[0].oldStart >= 1);
    assert.equal(result.hunks[0].oldStart, result.hunks[0].newStart);
});

test('a trailing newline does not invent an empty changed line', () => {
    const result = diffText('alpha\n', 'alpha');
    assert.equal(result.added, 0);
    assert.equal(result.removed, 0);
});
