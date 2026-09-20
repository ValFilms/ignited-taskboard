import type { State, Task } from "./workflow";

export const COMPLETED_TASK_RETENTION_DAYS = 30;
const retentionMs = COMPLETED_TASK_RETENTION_DAYS * 24 * 60 * 60 * 1000;
const timestamp = (value?: string) => value ? Date.parse(value) : NaN;

export function completedTaskDeletionAt(task: Task): number | null {
  if (task.status !== "done" || task.archivedAt) return null;
  const dates = [timestamp(task.completedAt), timestamp(task.retentionStartedAt)].filter(Number.isFinite);
  return dates.length ? Math.max(...dates) + retentionMs : null;
}

// Run against the full saved state inside mutate(), so a retry rechecks reopened
// or archived tasks before anything is removed. Never infer completion from age.
export function cleanupCompletedTasks(state: State, now = Date.now()): State {
  const expired = new Set<string>();
  for (const task of state.tasks) {
    if (task.status !== "done" || task.archivedAt) continue;
    let deletionAt = completedTaskDeletionAt(task);
    if (deletionAt === null) {
      task.retentionStartedAt = new Date(now).toISOString();
      deletionAt = now + retentionMs;
    }
    if (now >= deletionAt) {
      expired.add(task.id);
      // Preserve the finished handoff, without retaining the task or its content.
      // Otherwise a later pipeline correction could recreate completed work.
      if (task.campaignTaskId) {
        const client = state.clients.find(c => c.id === task.clientId);
        if (client) client.closebotCompletedAt ||= Number.isFinite(timestamp(task.completedAt))
          ? task.completedAt : task.retentionStartedAt;
      }
    }
  }
  if (!expired.size) return state;
  const messages = new Set(state.messages?.filter(message =>
    message.target.kind === "task" && expired.has(message.target.taskId)).map(message => message.id));
  const notices = new Set(state.notifications.filter(notice =>
    !!notice.taskId && expired.has(notice.taskId) ||
    !!notice.messageId && messages.has(notice.messageId) ||
    !!notice.threadId && notice.threadId.startsWith("task:") && expired.has(notice.threadId.slice(5)))
    .map(notice => notice.id));
  state.tasks = state.tasks.filter(task => !expired.has(task.id));
  if (state.messages) state.messages = state.messages.filter(message => !messages.has(message.id));
  state.notifications = state.notifications.filter(notice => !notices.has(notice.id));
  if (state.pushQueue) state.pushQueue = state.pushQueue.filter(delivery => !notices.has(delivery.noticeId));
  return state;
}
