/**
 * 把 src/client/ 打成仓库根的 client.js。
 *
 * 为什么需要打包：DSH 的客户端 bundle 是普通 <script> 注入的，不是 ES 模块，
 * 所以源码里的 import/export 必须先合成一个文件；跨文件拆分的唯一替代方案是
 * require.async 手工 chunk，代价是每个 chunk 都得自己注册、且改动必须同步 bump
 * client.js 的 mtime（否则 rev 不变、浏览器拿缓存）。
 *
 * 两个 external 是刻意的：react / react-dom 由 DSH 的模块表以平台 seed 提供，
 * 打进产物会得到第二份 React，hooks 立刻报错。
 */
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = dirname(fileURLToPath(import.meta.url));

const banner = `window.__ModuleLoader__.load({
  id: "dsh-settings-sync",
  factory(require) {
    var module = { exports: {} };
    var exports = module.exports;`;

const footer = `    return module.exports;
  },
});`;

await build({
  entryPoints: [join(root, "src/client/index.js")],
  outfile: join(root, "client.js"),
  bundle: true,
  format: "cjs",
  platform: "browser",
  target: "es2022",
  external: ["react", "react-dom"],
  banner: { js: banner },
  footer: { js: footer },
  // 源码里的注释是给人看的：保留它们，产物就是可读的调试依据。
  legalComments: "inline",
  minify: false,
  logLevel: "warning",
});
