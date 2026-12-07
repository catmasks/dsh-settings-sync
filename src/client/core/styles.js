// 面板用到的全部内联样式。
//
// 只用 --dsw-alias-* 设计令牌，不引用 Harness Client 包（那些包不对外提供模块），
// 所以外观完全由这里决定，换主题时不需要改任何组件。

// 顶部标签栏：三个互斥视图共用同一份状态，所以是标签而不是三段折叠面板。
// 用底边框而非按钮底色区分选中项，面板里已经有太多带底色的方块了。
// position:sticky 让它始终贴在滚动容器顶部；不透明背景是必须的，否则滚动时
// 下面的卡片会透过标签栏显出来，看起来像两层内容叠在一起。
export const tabBar = {
  position: "sticky",
  top: 0,
  zIndex: 3,
  display: "flex",
  alignItems: "center",
  gap: "4px",
  marginBottom: "16px",
  padding: "6px 8px",
  // 整行铺一层与卡片同色的背景条，既挡住滚动内容又和下面的卡片协调，
  // 不会像 bg-layer-1 那样在面板里留下一个突兀的异色矩形。
  background:
    "var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-2))",
  borderBottom: "1px solid var(--dsw-alias-border-l3)",
  borderRadius: "0",
  flexWrap: "wrap",
};
export const tabButton = (active) => ({
  padding: "8px 14px",
  fontSize: "13px",
  fontWeight: active ? 600 : 400,
  cursor: "pointer",
  color: active
    ? "var(--dsw-alias-label-primary)"
    : "var(--dsw-alias-label-secondary)",
  // 整行已有底色，按钮自身保持透明，选中项只靠底边的强调色区分。
  background: "transparent",
  border: "none",
  // 选中项靠这条底边与标签栏的分隔线连成一体，未选中项留空以免整行抖动。
  borderBottom: active
    ? "2px solid var(--dsw-alias-state-business-primary)"
    : "2px solid transparent",
  marginBottom: "-1px",
  whiteSpace: "nowrap",
});
export const box = {
  background:
    "var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-2))",
  border:
    "1px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l3))",
  borderRadius: "var(--dsw-radius-lg, 8px)",
  padding: "18px 20px",
  marginBottom: "16px",
  // Host 的长消息必须能折在卡片里，而不是把卡片撑出面板、挤压标题行。
  boxSizing: "border-box",
  minWidth: 0,
  maxWidth: "100%",
};
export const row = {
  display: "flex",
  flexDirection: "column",
  gap: "6px",
  marginBottom: "14px",
};
export const labelText = {
  color: "var(--dsw-alias-label-primary)",
  fontSize: "13px",
  fontWeight: 600,
};
export const hintText = {
  color: "var(--dsw-alias-label-secondary)",
  fontSize: "12px",
  lineHeight: 1.5,
};
export const inputBase = {
  boxSizing: "border-box",
  width: "100%",
  padding: "8px 10px",
  fontSize: "13px",
  color: "var(--dsw-alias-label-primary)",
  background: "var(--dsw-alias-bg-layer-1)",
  border: "1px solid var(--dsw-alias-border-l3)",
  borderRadius: "var(--dsw-radius-sm, 6px)",
  outline: "none",
};
export const monoInput = Object.assign({}, inputBase, {
  fontFamily: "var(--dsw-font-mono)",
});
// 作为 flex 子项的输入框必须允许收缩到内容宽度以下，否则会把旁边的按钮挤成窄窄的换行标签。
export const monoInputFlex = Object.assign({}, monoInput, {
  flex: "1 1 auto",
  minWidth: 0,
  width: "auto",
});
export const buttonBase = {
  padding: "8px 14px",
  fontSize: "13px",
  cursor: "pointer",
  color: "var(--dsw-alias-label-primary)",
  background: "var(--dsw-alias-bg-layer-3)",
  border: "1px solid var(--dsw-alias-border-l4)",
  borderRadius: "var(--dsw-radius-sm, 6px)",
  // 绝不让「选择目录」折成两行，也绝不让 flexbox 压缩按钮本身。
  whiteSpace: "nowrap",
  flexShrink: 0,
  lineHeight: 1.4,
  minWidth: "92px",
};
export const primaryButton = Object.assign({}, buttonBase, {
  color: "var(--dsw-alias-bg-layer-1)",
  background: "var(--dsw-alias-state-business-primary)",
  border: "1px solid var(--dsw-alias-state-business-primary)",
});
export const toggleRow = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "12px",
  padding: "8px 0",
  borderBottom: "1px solid var(--dsw-alias-border-l2)",
};
export const warnBox = {
  border: "1px solid var(--dsw-alias-state-error-primary)",
  borderRadius: "var(--dsw-radius-sm, 6px)",
  padding: "10px 12px",
  color: "var(--dsw-alias-label-primary)",
  fontSize: "12px",
  lineHeight: 1.6,
  // git config --global credential.helper manager 这类 shell 片段没有足够长的空格可折，
  // 所以允许在任意位置断行。
  overflowWrap: "anywhere",
  wordBreak: "break-word",
};
export const infoBox = {
  border: "1px solid var(--dsw-alias-border-l3)",
  borderRadius: "var(--dsw-radius-sm, 6px)",
  padding: "10px 12px",
  color: "var(--dsw-alias-label-secondary)",
  fontSize: "12px",
  lineHeight: 1.6,
  overflowWrap: "anywhere",
  wordBreak: "break-word",
};
export const migrationBox = {
  border: "1px solid var(--dsw-alias-state-business-primary)",
  borderRadius: "var(--dsw-radius-sm, 6px)",
  padding: "10px 12px",
  color: "var(--dsw-alias-label-primary)",
  fontSize: "12px",
  lineHeight: 1.6,
};
export const badge = {
  color: "var(--dsw-alias-state-business-primary)",
  fontSize: "12px",
  marginLeft: "auto",
};
// 底部操作栏：sticky 贴住滚动容器底部，长面板滚到底部时保存按钮始终可见。
// 和顶部标签栏一样需要不透明背景，避免滚动内容从按钮后面透出来。
// 顶部加一条分隔线，把它和上面的卡片区分开。
export const stickyFooter = Object.assign({}, box, {
  position: "sticky",
  bottom: 0,
  zIndex: 3,
  marginBottom: 0,
  paddingTop: "14px",
  borderTop: "1px solid var(--dsw-alias-border-l3)",
});
// 保存（主）与同步（次）共用一行，脏标记贴最右侧，这样它不会把任何一个按钮挤出行外。
export const actionRow = {
  display: "flex",
  alignItems: "center",
  gap: "10px",
  flexWrap: "wrap",
};
// 每个冲突路径一行，逐文件选择一边。路径用等宽字体并允许任意断行：
// manifest 路径很长，且常常只有斜杠而没有可断的空格。
export const conflictList = {
  display: "flex",
  flexDirection: "column",
  gap: "8px",
};
export const conflictRow = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "12px",
  flexWrap: "wrap",
  padding: "8px 10px",
  background: "var(--dsw-alias-bg-layer-2)",
  border: "1px solid var(--dsw-alias-border-l3)",
  borderRadius: "var(--dsw-radius-sm, 6px)",
};
export const conflictPath = {
  fontFamily:
    "var(--dsw-font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace)",
  fontSize: "12px",
  color: "var(--dsw-alias-label-primary)",
  overflowWrap: "anywhere",
  wordBreak: "break-word",
  minWidth: 0,
  flex: "1 1 220px",
};
// 冲突两侧的内容差异。整块横向滚动而不是换行：diff 的价值在于对齐，
// 一旦折行，左右两侧的对应关系就散了。
export const conflictDiff = {
  marginTop: "8px",
  // 冲突行是 flex 换行布局：差异必须独占一行，否则它会挤在路径和按钮中间。
  flex: "1 1 100%",
  maxHeight: "220px",
  overflow: "auto",
  background: "var(--dsw-alias-bg-layer-1, rgba(0, 0, 0, 0.06))",
  border: "1px solid var(--dsw-alias-border-l3)",
  borderRadius: "var(--dsw-radius-sm, 6px)",
  fontFamily:
    "var(--dsw-font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace)",
  fontSize: "12px",
  lineHeight: 1.5,
  padding: "8px 10px",
};
export const conflictDiffHunk = {
  display: "flex",
  flexDirection: "column",
  marginBottom: "6px",
};
export const conflictDiffLine = {
  display: "flex",
  gap: "8px",
  whiteSpace: "pre",
};
export const conflictDiffMark = {
  flex: "0 0 12px",
  color: "var(--dsw-alias-label-secondary)",
  userSelect: "none",
};
export const conflictDiffText = {
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
  minWidth: 0,
};
// 新增行与删除行用状态色区分。两边的文本本身不染色：用户要读的是内容，
// 整行变色会让长文档变得难以阅读。
export const conflictDiffAdded = {
  color: "var(--dsw-alias-state-success-primary, #2f9e44)",
};
export const conflictDiffRemoved = {
  color: "var(--dsw-alias-state-error-primary, #c92a2a)",
};
// 快照行：一行放完。参考的是列表式面板——时间、规模、动作各占一段，
// 行高由内容撑开而不是固定高度，所以一份快照不会吃掉半屏。
// 不加边框与底色：十份快照叠十层边框会变成一堵墙，列表靠间距分组就够了。
export const snapshotRow = {
  display: "flex",
  alignItems: "center",
  gap: "12px",
  padding: "6px 0",
  borderBottom: "1px solid var(--dsw-alias-border-l2)",
};
// 时间用正文颜色和常规字重，它是最重要的定位信息；id 只作为次级说明留在 title 里。
export const snapshotWhen = {
  fontSize: "13px",
  color: "var(--dsw-alias-label-primary)",
  whiteSpace: "nowrap",
};
export const snapshotMeta = {
  fontSize: "12px",
  color: "var(--dsw-alias-label-secondary)",
  whiteSpace: "nowrap",
};
// 把动作推到行尾，中间留白：一行只有「时间 … 规模 动作」三段，
// 视线从左扫到右不会被按钮打断。
export const snapshotSpacer = { flex: "1 1 auto" };
// 行与行之间已经有分隔线，再加 gap 会显得松散，这里用零间距的纯列表。
export const snapshotList = {
  display: "flex",
  flexDirection: "column",
  gap: "0",
};
// 卡片内的分区标题（例如「环境」）。
export const sectionTitle = {
  margin: "0 0 6px",
  fontSize: "13px",
  fontWeight: 600,
  color: "var(--dsw-alias-label-primary)",
};
// 只读环境事实的键值行。
export const envRow = {
  display: "flex",
  alignItems: "baseline",
  gap: "10px",
  fontSize: "12px",
  lineHeight: 1.6,
  marginBottom: "4px",
};
export const envKey = {
  color: "var(--dsw-alias-label-secondary)",
  flexShrink: 0,
  minWidth: "72px",
};
export const envValue = {
  color: "var(--dsw-alias-label-primary)",
  fontFamily: "var(--dsw-font-mono)",
  // 长绝对路径要折在卡片里，而不是把卡片撑宽。
  minWidth: 0,
  overflowWrap: "anywhere",
  wordBreak: "break-word",
};
export const divider = {
  height: "1px",
  background: "var(--dsw-alias-border-l2)",
  margin: "14px 0",
};
// 「就绪」徽标：正向状态不能看起来像警告。
export const badgeOk = {
  color:
    "var(--dsw-alias-state-success-primary, var(--dsw-alias-state-business-primary))",
  fontSize: "12px",
  marginLeft: "auto",
};
// 「失败」徽标：与 badgeOk 对称，但走错误色，避免一次失败在时间线上
// 看起来和成功一模一样。
export const badgeError = {
  color: "var(--dsw-alias-state-error-primary)",
  fontSize: "12px",
  marginLeft: "auto",
};
// 状态就显示在保存/同步按钮旁边，用户永远在真正点击的位置看到结果，哪怕已经滚到底部。
export const noteBox = (isError) => ({
  marginTop: "10px",
  padding: "8px 12px",
  borderRadius: "var(--dsw-radius-sm, 6px)",
  fontSize: "12px",
  lineHeight: 1.6,
  color: "var(--dsw-alias-label-primary)",
  background: isError
    ? "var(--dsw-alias-state-error-bg, rgba(214, 51, 51, 0.12))"
    : "var(--dsw-alias-bg-layer-3)",
  border:
    "1px solid " +
    (isError
      ? "var(--dsw-alias-state-error-primary)"
      : "var(--dsw-alias-border-l3)"),
  // Host 的长消息（stage、code 与详情挤在一行）必须折在面板里，
  // 而不是撑宽面板、挤压标题行。
  overflowWrap: "anywhere",
  wordBreak: "break-word",
});
export const inlineRow = {
  display: "flex",
  alignItems: "center",
  gap: "10px",
  width: "100%",
};

// 真正的模态框，而不是一个只会把页面撑长的内联卡片。
// 遮罩固定并覆盖整个应用，决定未做出之前底层面板既不能滚动也不能点击，
// 唯一的出口是对话框底部的两个按钮。这一点对恢复计划尤其重要：
// 它描述的是某一个仓库 revision，若允许用户在打开期间滚走并编辑连接字段，
// 计划描述的就不再是真实情况了。
//
// `dismissable` 区分两种用法：用户尚未确认的计划可以放弃（Esc、点遮罩）；
// 已在运行的工作不能——无论这个对话框在不在屏幕上，Host 都会继续跑，
// 给一个关闭按钮等于对「关闭」的后果撒谎。
export const modalMask = {
  position: "fixed",
  inset: 0,
  zIndex: 2400,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "24px",
  background: "rgba(6, 8, 12, 0.55)",
  pointerEvents: "auto",
};
export const modalCard = {
  width: "min(640px, 100%)",
  maxHeight: "82vh",
  overflow: "auto",
  padding: "22px 24px 18px",
  borderRadius: "14px",
  border: "1px solid var(--dsw-alias-border-secondary, rgba(255,255,255,0.14))",
  background: "var(--dsw-alias-bg-elevated, var(--dsw-alias-bg-layer-3))",
  color: "var(--dsw-alias-label-primary)",
  boxShadow: "0 24px 64px rgba(0,0,0,0.45)",
  lineHeight: 1.6,
  fontSize: "14px",
};
export const modalTitle = {
  margin: "0 0 8px",
  fontSize: "15px",
  fontWeight: 600,
  color: "var(--dsw-alias-label-primary)",
};
export const modalFooter = {
  display: "flex",
  alignItems: "center",
  gap: "10px",
  marginTop: "18px",
};
