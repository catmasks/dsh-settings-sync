# 开发规范

仓库唯一开发规范；动手前读对应章节，交付前按文末清单自检。

## 1. 结构与依赖

```
src/
├── host/    # 宿主半侧：core / sync / dsh / mcp / panel
├── client/  # 浏览器面板：core / data / components
└── assets/  # README 配图
locale/      # 插件级 en/zh JSON；必须在包根，DSH 详情页加载器按物理路径 <包根>/locale/<lang>.json 读取 meta.detail
detail/      # 详情页文档（纯文字短说明，无图片）；路径由 locale 的 meta.detail 指定
```

locale 必须放在包根：client 侧 `meta.title`/`meta.description` 经 `exports["./locale/*.json"]` 读取，
而详情页加载器直接读物理 `locale/<lang>.json`（不走 exports 映射），放 `src/locale/` 会导致详情页回退到 README。

详情页用 `detail/` 下的简短纯文字文档（名称、功能一句话、仓库链接、许可），不嵌图片；完整文档留给 README。
`meta.detail` 用相对包根的正斜杠路径指向它（如 `detail/DETAIL.zh.md`），`files` 白名单保留 `detail`。

- 依赖单向：`host/index → core / dsh / mcp / panel / sync`；`core` 是叶子层，不 import 其它层；`dsh/`、`mcp/`、`panel/` 不反向依赖 `sync/`。
- 前端依赖单向：`components → data → core`；`core` 不依赖 `data/`、`components/`；组件间不循环，模态框只从 `modals/index.js` 出口引用。
- 改 `src/client/` 源码，不改产物 `client.js`（由 `build.mjs` 生成，会被覆盖）。

## 2. 命名

- 文件名 kebab-case；组件文件与导出同名（`tabs/home.js` → `HomeTab`）。
- 常量 UPPER_SNAKE、数字用 `_` 分隔（`MAX_FILE_BYTES = 512 * 1024`），上限集中在 `src/host/core/constants.js`；禁止魔法数字。
- 布尔用 `is` / `has` 前缀；工厂用 `create*`，动作函数用动词（`retryAsync`、`validateManifest`）。
- 同一概念全项目统一叫法；注释用文档注释，写"为什么"而非复述代码。

## 3. 错误处理与资源

- 统一错误：`fail(stage, code, message, cause)` 抛 `SyncError`，消息格式 `[stage] CODE: message`，保留 `cause`；禁止裸抛字符串/泛化 Error。错误信息不带字段值、密钥、路径凭据。
- 对外文本（面板/日志/活动历史）先过 `redactError()`（host）或 `redactText()`（client，bundle 不能跨模块 import，保留两份等价实现）；截断 500 字符，过滤 PEM、URL 凭据、Bearer/Token、密钥类键值。
- 重试 `retryAsync()`：校验 `attempts` / `delayMs` / `maxDelayMs` / `schedule`，指数退避、封顶 30s，末次原样抛；`delayMs=0` 保持零延迟。
- 资源确定性释放：原子写临时文件失败先 unlink 再抛、fsync 在 `finally` 关句柄；定时器/订阅在 effect 清理里释放；日志串行写、5MB×3 滚动、失败不冒泡。
- **禁止裸吞** `catch {}`。仅两类例外且必须注释说明：明确语义的降级（读不到→null、portal 不可用→原地渲染）、记账/上报失败不阻断主流程。

## 4. 存储 Schema（zod，仅 host 侧）

- 新增字段一律 `.optional()` 或 `.default(...)` 兼容旧记录；`.nullable()` 不等于字段可缺失。
- `z.strictObject` 拒绝未知字段；`z.record(k, v)` 必须双参数（zod v4）；表名 `^[a-z][a-z0-9_]*$`。
- schema 每个键都要在 `initialState` 有对应初始值。
- 新增字段必须配兼容测试：旧记录缺该字段仍能 parse、字段类型仍被校验、初始状态合法、未知字段被拒。
- 不凭 v3 记忆写 zod v4 API；升级前查官方 changelog。

## 5. 同步编排（`src/host/sync/orchestrator.js`）

- 定时恢复短路：`auto === true && target === null` 且远端 HEAD 等于 `baseline.lastRestoredHead` 时返回 `upToDate`，不读写文件、不记历史。必须先 `fetch()` 再 `head()`。
- `lastRestoredHead` 与 `remoteHeadSha` 分开；回滚清前者，绝不清后者（否则反向覆盖远端）。手动恢复/指定历史版本不走短路。
- 四条写路径（手动动作、定时备份、定时恢复、排队补写）全部过 `createRunGate`：`wait` 排队、`skip` 忙时放弃；单个失败不阻断队列。改动基线写入（`state.set`）时确认在闸门内。
- 定时线与排队补写调用 `configEditor.edit()` 前必须跑在 `detachedScope.run(...)` 内；scope 在 apply 阶段构造。重试定时器不脱离事务。
- 三方比对：`compareFile` 先 `safePath`；`planRestore` 冲突只由 `decision[path]` 或 `defaultChoice` 裁决，无裁决报 `conflict` 不抛异常；`restore()` 写任何东西前先查 `unresolvedConflicts`。本机优先只裁决冲突项，不整层跳过。

## 6. 前端

- 无 JSX：全部用 `h()`；命名导出、无 `export default`；组件用 `export function` 声明，纯工具/辅助用 `const` 箭头。
- 标签页收整个 `panel` 对象并只解构所需字段；模态框/共享控件收细粒度 props；回调 `onXxx`，布尔 prop 用 `!!` 归一化。
- 样式全来自 `core/styles.js`，只用 `--dsw-alias-*` 设计令牌；共享 UI 只抽一处（`controls.js`、`modals/frame.js`）；弹窗统一走 `ModalFrame` + portal 渲染。
- 可访问性属性写在 `h()` props 里（`role` / `aria-selected` / `aria-modal` / `aria-label`）；装饰 SVG 加 `aria-hidden`；图标用 `currentColor`。
- 状态集中在唯一 hook `usePanel`，返回大 `panel` 对象单向传下去；hook 内无 JSX/渲染。跨渲染值用 `useRef`；派生值不另存 state。
- 读取器逐字段 `typeof` / `Array.isArray` 防御，读不到返回 `null`；`format.js` 为纯函数，`as*` 做白名单/钳位/枚举归一，默认值与 host 常量对齐。
- effect 里读会变的 state 必须经 `useRef`（闭包旧值问题）；定时器/订阅在 effect 清理里释放；判断动作是否运行要同时看本地状态和 Host 发布的 `syncState.action`。
- 新字段/开关先改 `core/constants.js` 并同步 host 侧常量；新状态/动作加进 `usePanel` 的 `panel`。
- 不新建 Context / Redux / 自建 store；不在前端引入 zod 或跨 bundle import host 模块。

## 7. 类型安全与校验

- 源码是 JS，无 tsc；靠运行时校验 + 命名 + 集中常量。zod 仅在 host 侧使用。
- 其它外部输入手写 fail-loud 校验：`safePath`（拒绝绝对路径/穿越/密钥路径）、`validateData`（深度/长度/键数/循环引用/原型污染/`!!js`/私钥块）、`validateManifest`（逐字段 + 总量硬顶）、schemastery 定义 Host 配置。
- 前端与 host 字段名/默认值一一对应；改动任一字段前 grep 两侧所有出现处。
- 不把未校验的外部值送进 `form.mutate()` 或渲染。

## 8. 代码复用与跨层

- **修改前先搜索**：改任何常量/字段/默认值前 grep 全部出现处，前后端两侧都改。
- 同一逻辑出现 3 次以上才提取通用函数；两次且语义确认一致可提前提取；抽象不能比重复更复杂。
- 同一未类型化 payload 字段在 2 处以上被读取 → 先建共享 type guard / normalizer / projection，不出现第三个 reader。
- 由 `action` / `kind` / `status` 派生的状态用一个 reducer（`switch`）owning 转换表，显示代码与命令不重复 replay 模型。
- 跨层功能先画数据流 `Source → Transform → Store → Retrieve → Transform → Display`，明确每层的格式与校验责任；入口校验一次，不各层重复校验；每层只知道邻居。
- append-only 日志 / JSON 流 / RPC payload / 配置文件的类型定义、type guard、归一化、projection、reducer 必须有单一 owner；展示代码只格式化字段不重新定义契约；派生状态指回源事件标识（`seq`/`id`/`version`），不造第二套游标。

## 9. 测试

- `node:test` + `node:assert/strict`；`test/<name>.test.js` 与源文件一一对应，新增核心逻辑同步新增测试。
- 用注入窄端口的 fake mock，不 mock 模块（`src/host/index.js` 把 Node API 包成显式方法列表）。
- 覆盖边界与异常路径；修 bug 先补复现测试；核心逻辑必须有测试。
- `npm test` = `node --test`；`npm run check` = 构建 + 两个入口 `node --check`；`prepack` 复用 `check`。

## 10. 破坏性变更自检

改以下任一项，必须能回答"旧数据/旧行为会怎样"才可交付：

- [ ] 存储 schema / 配置字段 → `.optional()` / `.default()` 兜底 + 兼容测试。
- [ ] 字段默认值 / 语义 → 前后端 grep 对齐，旧值兼容。
- [ ] 同步判据 / 基线写入 → 手动、定时、回滚三条路都覆盖，不重复恢复、不反向覆盖远端。
- [ ] 对外 API / payload 形状 → 所有消费方同步更新。
- [ ] 影响面不确定 → 标注"待确认"并澄清，不凭记忆交付。

## 11. 交付自检

- [ ] 改动在源码而非 `client.js` 产物。
- [ ] 字段名/默认值与 host 常量对齐（grep 两侧）。
- [ ] 外部输入经过校验/归一化/脱敏。
- [ ] 错误带 stage/code 上下文、保留 cause、无裸吞异常。
- [ ] 重试有上限与退避；句柄/定时器/订阅有释放路径。
- [ ] 布尔 is/has、常量 UPPER_SNAKE、无魔法数字。
- [ ] 纯逻辑补了边界与异常路径测试。
- [ ] 改 schema 配了旧记录兼容测试。
- [ ] 破坏性变更清单逐项回答过。
- [ ] 模态框走 `ModalFrame`、可访问性属性齐全。
- [ ] 改编排确认闸门覆盖写基线路径、未在 HMR 事务里写配置。
- [ ] `npm test` 与 `npm run check` 通过。
