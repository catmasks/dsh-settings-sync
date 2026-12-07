// 保留份数的钳制规则：最少 5 份，最多 100 份，非法值回退默认。
// 这是纯函数，直接 import 源码测试，不必经过构建产物。

import assert from "node:assert/strict";
import test from "node:test";
import {
  asCount,
  asMegabytes,
  explainInstallReason,
  DEFAULT_ACTIVITY_LIMIT,
  DEFAULT_MAX_SNAPSHOTS,
  DEFAULT_MAX_TOTAL_MEGABYTES,
  statusLabel,
} from "../src/client/data/format.js";

test("retention counts are clamped to a minimum of five", () => {
  for (const fallback of [DEFAULT_MAX_SNAPSHOTS, DEFAULT_ACTIVITY_LIMIT]) {
    assert.equal(asCount(1, fallback), 5);
    assert.equal(asCount(0, fallback), 5);
    assert.equal(asCount(-10, fallback), 5);
    assert.equal(asCount("3", fallback), 5);
    assert.equal(asCount(5, fallback), 5);
    assert.equal(asCount("7", fallback), 7);
    // 小数一律截成正整数，不会把 7.9 / -1.2 这类值送进配置。
    assert.equal(asCount(7.9, fallback), 7);
    assert.equal(asCount(5.4, fallback), 5);
    assert.equal(asCount(-1.2, fallback), 5);
    assert.equal(asCount(100, fallback), 100);
    assert.equal(asCount(1000, fallback), 100);
    assert.equal(asCount("abc", fallback), fallback);
    assert.equal(asCount(null, fallback), fallback);
    assert.equal(asCount(undefined, fallback), fallback);
  }
});

test("the sync size limit is clamped to 1–32 MB, not the retention range", () => {
  const d = DEFAULT_MAX_TOTAL_MEGABYTES;
  assert.equal(asMegabytes(0), 1);
  assert.equal(asMegabytes(-5), 1);
  assert.equal(asMegabytes("2"), 2);
  assert.equal(asMegabytes(4.9), 4);
  assert.equal(asMegabytes(32), 32);
  assert.equal(asMegabytes(1000), 32);
  assert.equal(asMegabytes("abc"), d);
  assert.equal(asMegabytes(null), d);
  assert.equal(asMegabytes(undefined), d);
});

// Host 的原因串是给日志读的英文。面板必须把它变成用户能懂的一句话，
// 但拿不准的必须原样露出——编一句和实情不符的解释比不翻译更糟。
test("install reasons are translated without hiding the install source", () => {
  const t = (key) => {
    const table = {
      reasonNotFixedVersion: "安装源不是固定版本",
      reasonBundled: "DSH 自带",
      reasonCannotInstall: "当前 DSH 不能自动安装",
      reasonEnableTimeout: "切换超时",
    };
    return table[key] ?? (() => {
      throw new Error("unexpected key " + key);
    })();
  };
  assert.equal(
    explainInstallReason("unsupported install spec: github:bitsmug/x", t),
    "安装源不是固定版本 — github:bitsmug/x",
  );
  assert.equal(
    explainInstallReason(
      "installed by the DSH installation; nothing to install",
      t,
    ),
    "DSH 自带",
  );
  assert.equal(
    explainInstallReason("this Host cannot install packages", t),
    "当前 DSH 不能自动安装",
  );
  assert.equal(explainInstallReason("enabling timed out", t), "切换超时");
  // 认不出的原因必须原样返回：它可能带着用户唯一能行动的细节。
  assert.equal(explainInstallReason("some new host words", t), "some new host words");
  assert.equal(explainInstallReason("", t), "");
  assert.equal(explainInstallReason(undefined, t), "");
});

// 通知栏只说明结果。Host 的状态 token 是协议里的英文标识，没有对应文案时
// 绝不能把它拼进通知栏——「同步成功 — restored-snapshot」是没人读得懂的一行。
test("unknown status tokens never reach the notice bar", () => {
  const t = (key) => {
    const table = {
      syncSnapshotRestored: "已回滚到本地快照",
      syncBackedUp: "已备份",
    };
    return table[key] ?? (() => {
      throw new Error("unexpected key " + key);
    })();
  };
  assert.equal(statusLabel("restored-snapshot", t), "已回滚到本地快照");
  assert.equal(statusLabel("backed-up", t), "已备份");
  // 新版本 Host 报了个面板还不认识的状态：宁可不说话，也不显示英文 token。
  assert.equal(statusLabel("some-new-status", t), "");
  assert.equal(statusLabel("", t), "");
});
