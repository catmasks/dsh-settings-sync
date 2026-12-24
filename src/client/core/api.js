// 面板与 Host 的同源 HTTP 通道。
//
// 运行时数据（同步状态、心跳、结果、诊断、提交历史）不再经过配置表单，
// 而是由 Host 写进插件私有存储域，面板从这里按 GET 读回；动作与触发器走 POST。
// 同一轮里多个 reader 共享一份短时缓存，避免把轮询放大成多次请求。

import { PANEL_API_PREFIX } from "./constants.js";

const STATE_CACHE_MS = 400;

export function createPanelApi(fetchImpl) {
  const request = async (path, options) => {
    const doFetch = typeof fetchImpl === "function" ? fetchImpl : globalThis.fetch;
    if (typeof doFetch !== "function") throw new Error("fetch is unavailable");
    return doFetch(`${PANEL_API_PREFIX}/${path}`, options);
  };

  let cached = null;
  let cachedAt = 0;
  let inflight = null;
  const invalidate = () => {
    cached = null;
    cachedAt = 0;
  };

  const getState = async () => {
    if (cached !== null && Date.now() - cachedAt < STATE_CACHE_MS) return cached;
    if (inflight !== null) return inflight;
    inflight = (async () => {
      const res = await request("state", {
        method: "GET",
        headers: { Accept: "application/json" },
        cache: "no-store",
      });
      if (!res || res.ok !== true) {
        throw new Error("panel state unavailable");
      }
      const body = await res.json();
      if (!body || body.ok !== true || !body.value || typeof body.value !== "object") {
        throw new Error("invalid panel state");
      }
      cached = body.value;
      cachedAt = Date.now();
      return cached;
    })().finally(() => {
      inflight = null;
    });
    return inflight;
  };

  const post = async (path, payload) => {
    const res = await request(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload),
      cache: "no-store",
    });
    if (!res || res.ok !== true) {
      throw new Error(`panel request failed: ${path}`);
    }
    const body = await res.json();
    invalidate();
    return body && body.ok === true;
  };

  return {
    getState,
    invalidate,
    sendAction: (nonce, id, arg) => post("action", { nonce, id, arg }),
    trigger: (kind) => post("trigger", { kind }),
  };
}
