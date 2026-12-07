// 面板全部模态框的统一出口。
//
// 调用方只从这一个入口 import，不直接依赖具体文件：
// 弹窗的拆分、改名或新增都不该让调用方跟着改路径。
// 想统一调整所有弹窗的外观（遮罩、卡片、标题、页脚），改 frame.js 一处即可。

export { ModalFrame, renderModal } from "./frame.js";
export { ConfirmActionModal } from "./confirm-action.js";
export { RestorePreviewModal } from "./restore-preview.js";
export { DivergenceModal } from "./divergence.js";
export { SnapshotRollbackModal } from "./snapshot-rollback.js";
export { CommitRestoreModal } from "./commit-restore.js";
export { InterruptedRestoreModal } from "./interrupted-restore.js";
export { RestoreProgressModal } from "./restore-progress.js";
export { ActionResultModal } from "./action-result.js";
export { ConflictModal } from "./conflicts.js";
