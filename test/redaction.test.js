// 凭据脱敏：错误信息会写进历史、显示在面板，来自 git stderr / 安装器 / 连接器，
// 可能带着带 token 的 URL、Bearer 头或整块私钥。所有对外路径都必须先脱敏。
// host 侧 (src/host/core/errors.js) 与客户端 (src/client/data/format.js) 各有一份等价实现，
// 这里一起测，确保它们不会各自演化出漏洞。

import assert from "node:assert/strict";
import test from "node:test";
import { redactError } from "../src/host/core/errors.js";
import { redactText } from "../src/client/data/format.js";

const impls = [
  ["host redactError", redactError],
  ["client redactText", redactText],
];

for (const [name, redact] of impls) {
  test(`${name}: strips credentials embedded in a URL`, () => {
    const out = redact("fatal: https://alice:s3cr3t@github.com/o/r.git rejected");
    assert.ok(!out.includes("s3cr3t"), out);
    assert.ok(out.includes("//***@"), out);
  });

  test(`${name}: strips token/secret/password query and key=value params`, () => {
    for (const line of [
      "ERR https://host/x?token=abc123&ref=main",
      "install failed password=hunter2",
      "api_key=sk-live-SECRETVALUE",
      "private-key=-----BEGIN",
      "Authorization=Token abcdef",
    ]) {
      const out = redact(line);
      assert.ok(!/abc123|hunter2|sk-live-SECRETVALUE|abcdef/i.test(out), `${line} -> ${out}`);
    }
  });

  test(`${name}: strips JSON-quoted credentials`, () => {
    for (const line of [
      'install failed: {"token":"sk-live-ABCD", "ref":"main"}',
      'config {"apiKey":"xyz-secret"} rejected',
      '{"password":"hunter2"}',
    ]) {
      const out = redact(line);
      assert.ok(!/sk-live-ABCD|xyz-secret|hunter2/.test(out), `${line} -> ${out}`);
      assert.ok(out.includes('"***"'), out);
    }
  });

  test(`${name}: strips colon-form credentials`, () => {
    for (const line of [
      'X-Api-Key: sk-live-ABCD rejected',
      'password: hunter2',
      'authorization: Token abcdef',
    ]) {
      const out = redact(line);
      assert.ok(!/sk-live-ABCD|hunter2|abcdef/.test(out), `${line} -> ${out}`);
    }
  });

  test(`${name}: does not mangle URLs`, () => {
    const out = redact('open https://github.com/o/r.git failed');
    assert.ok(out.includes('https://github.com/o/r.git'), out);
  });

  test(`${name}: strips Bearer and Basic headers`, () => {
    const out = redact("request failed: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig");
    assert.ok(!out.includes("eyJhbGciOiJIUzI1NiJ9"), out);
    assert.ok(out.includes("Bearer ***"), out);
  });

  test(`${name}: strips an entire PEM private key block`, () => {
    const pem = "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA...\n-----END RSA PRIVATE KEY-----";
    const out = redact(`bad key: ${pem}`);
    assert.ok(!out.includes("MIIEowIBAAKCAQEA"), out);
    assert.ok(out.includes("[REDACTED PRIVATE KEY]"), out);
  });

  test(`${name}: keeps ordinary text intact`, () => {
    const out = redact("[git] GIT_FAILED: non-fast-forward while pushing to origin");
    assert.equal(out, "[git] GIT_FAILED: non-fast-forward while pushing to origin");
  });
}

test("both redactors truncate to 500 chars", () => {
  for (const [name, redact] of impls) {
    assert.equal(redact("x".repeat(900)).length, 500, name);
  }
});
