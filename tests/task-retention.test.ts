import { test } from "node:test";
import assert from "node:assert/strict";
import { demoState } from "../lib/demo";
import { cleanupCompletedTasks, completedTaskDeletionAt } from "../lib/task-retention";
import { pipelineVersion, taskVersion, tick, transition, type State, type Task } from "../lib/workflow";

const day = 24 * 60 * 60 * 1000, now = Date.UTC(2026, 8, 20, 12);
const iso = (time: number) => new Date(time).toISOString();
const completed = (id: string, age = 30): Task => ({ id, clientId: "demo-0", title: id,
  kind: "custom", createdBy: "owner", assignee: "john", status: "done", cycle: 0,
  createdAt: iso(now - 100 * day), completedAt: iso(now - age * day), dueAt: null });
function state(tasks: Task[]): State {
  return {...demoState(), tasks, notifications: [], messages: [], events: []};
}

test("only non-archived completed tasks expire at the exact 30-day boundary", () => {
  const old = completed("old", 100), boundary = completed("boundary");
  const recent = {...completed("recent"), completedAt: iso(now - 30 * day + 1)};
  const future = completed("future", -1);
  const open = {...completed("open", 100), status: "open" as const};
  const review = {...completed("review", 100), kind: "edit" as const, status: "review" as const};
  const archived = {...completed("archived", 100), archivedAt: iso(now - 50 * day), archivedBy: "owner"};
  const archivedOpen = {...open, id: "archived-open", archivedAt: archived.archivedAt};
  const s = state([old, boundary, recent, future, open, review, archived, archivedOpen]);
  const kept = structuredClone([recent, future, open, review, archived, archivedOpen]);
  cleanupCompletedTasks(s, now);
  assert.deepEqual(s.tasks, kept);
  assert.equal(completedTaskDeletionAt(boundary), now);
  assert.equal(completedTaskDeletionAt(open), null);
  assert.equal(completedTaskDeletionAt(archived), null);
  const after = structuredClone(s);
  cleanupCompletedTasks(s, now);
  assert.deepEqual(s, after, "repeat cleanup is a no-op");
  cleanupCompletedTasks(s, now + 1);
  assert(!s.tasks.some(t => t.id === "recent"));
});

test("legacy completed tasks receive one full window without inventing a completion date", () => {
  const unknown = {...completed("unknown"), completedAt: undefined};
  const invalid = {...completed("invalid"), completedAt: "bad date", retentionStartedAt: "bad date"};
  const archived = {...unknown, id: "archived", archivedAt: iso(now - 60 * day)};
  const s = state([unknown, invalid, archived]);
  const archiveBefore = structuredClone(archived);
  cleanupCompletedTasks(s, now);
  assert.equal(unknown.completedAt, undefined);
  assert.equal(unknown.retentionStartedAt, iso(now));
  assert.equal(completedTaskDeletionAt(invalid), now + 30 * day);
  assert.deepEqual(archived, archiveBefore);
  cleanupCompletedTasks(s, now + 30 * day - 1);
  assert.equal(s.tasks.length, 3);
  assert.equal(unknown.retentionStartedAt, iso(now));
  cleanupCompletedTasks(s, now + 30 * day);
  assert.deepEqual(s.tasks, [archiveBefore]);
});

test("cleanup removes task comments, attachment references, notices and pending pushes, preserving other history", () => {
  const s = state([completed("expired"), completed("keep", 2)]);
  s.events.push({id: "history", clientId: "demo-0", text: "Client work completed", at: iso(now - 30 * day)});
  const comment = {id: "comment", senderId: "john", body: "Task discussion", createdAt: iso(now),
    threadId: "task:expired", target: {kind: "task" as const, taskId: "expired"},
    attachments: [{path: "private/task-file", name: "test.pdf", contentType: "application/pdf", size: 1}]};
  s.messages = [comment, {...comment, id: "other-comment", threadId: "task:keep", target: {kind: "task", taskId: "keep"}},
    {...comment, id: "direct", threadId: "dm:john:owner", target: {kind: "direct", memberId: "owner"}},
    {...comment, id: "team", threadId: "team", target: {kind: "team"}}];
  const base = {userId: "owner", clientId: "demo-0", text: "Notification", createdAt: iso(now), read: false};
  s.notifications = [{...base, id: "task-notice", taskId: "expired"}, {...base, id: "comment-notice", messageId: "comment"},
    {...base, id: "thread-notice", threadId: "task:expired"}, {...base, id: "kept-notice", taskId: "keep"},
    {...base, id: "client-notice"}];
  s.pushQueue = s.notifications.map(n => ({id: n.id, noticeId: n.id, deviceId: "device", createdAt: now, attempts: 0, nextAttempt: now}));
  const clients = structuredClone(s.clients), events = structuredClone(s.events);
  cleanupCompletedTasks(s, now);
  assert.deepEqual(s.tasks.map(t => t.id), ["keep"]);
  assert.deepEqual(s.messages.map(m => m.id), ["other-comment", "direct", "team"]);
  assert.deepEqual(s.notifications.map(n => n.id), ["kept-notice", "client-notice"]);
  assert.deepEqual(s.pushQueue.map(q => q.noticeId), ["kept-notice", "client-notice"]);
  assert.deepEqual(s.clients, clients); assert.deepEqual(s.events, events);
});

test("reopening cancels deletion and completing again starts a fresh clock", () => {
  let s = state([{...completed("task"), retentionStartedAt: iso(now - 30 * day)}]);
  s = transition(s, s.members[0], {type: "reopenTask", taskId: "task"}, now);
  assert.equal(s.tasks[0].completedAt, undefined); assert.equal(s.tasks[0].retentionStartedAt, undefined);
  cleanupCompletedTasks(s, now + 100 * day);
  assert.equal(s.tasks.length, 1);
  s = transition(s, s.members[0], {type: "completeTask", taskId: "task"}, now + 100 * day);
  assert.equal(s.tasks[0].completedAt, iso(now + 100 * day));
  cleanupCompletedTasks(s, now + 130 * day - 1); assert.equal(s.tasks.length, 1);
  cleanupCompletedTasks(s, now + 130 * day); assert.equal(s.tasks.length, 0);
});

test("edits and comments do not extend retention; restoring from Archive gives 30 new days", () => {
  let s = state([completed("task", 29)]);
  s = transition(s, s.members[0], {type: "editTask", taskId: "task", taskVersion: taskVersion(s.tasks[0]),
    task: {title: "Updated title", notes: "Edited", assignee: "john", dueAt: null}}, now);
  s = transition(s, s.members[0], {type: "sendMessage", message: {id: crypto.randomUUID(), body: "Comment",
    target: {kind: "task", taskId: "task"}}}, now);
  assert.equal(completedTaskDeletionAt(s.tasks[0]), now + day);
  s = transition(s, s.members[0], {type: "archiveTask", taskId: "task", taskVersion: taskVersion(s.tasks[0])}, now);
  cleanupCompletedTasks(s, now + 100 * day); assert.equal(s.tasks.length, 1);
  s = transition(s, s.members[0], {type: "restoreTask", taskId: "task", taskVersion: taskVersion(s.tasks[0])}, now + 100 * day);
  cleanupCompletedTasks(s, now + 100 * day); assert.equal(s.tasks.length, 1);
  assert.equal(s.tasks[0].completedAt, iso(now - 29 * day));
  assert.equal(completedTaskDeletionAt(s.tasks[0]), now + 130 * day);
});

test("every completion path records the completion time, including bulk and workflow tasks", () => {
  let s = demoState();
  s = transition(s, s.members[0], {type: "approve", clientId: "demo-0", taskId: "edit-0"}, now);
  assert.equal(s.tasks.find(t => t.id === "edit-0")!.completedAt, iso(now));
  s = transition(s, s.members[3], {type: "campaign", clientId: "demo-2", taskId: "campaign-2"}, now + 1);
  assert.equal(s.tasks.find(t => t.id === "campaign-2")!.completedAt, iso(now + 1));
  s.clients[7].nextUpdate = iso(now);
  tick(s, now);
  const update = s.tasks.find(t => t.kind === "update")!;
  s = transition(s, s.members[1], {type: "update", clientId: "demo-7", taskId: update.id, value: "Results shared"}, now + 2);
  assert.equal(s.tasks.find(t => t.id === update.id)!.completedAt, iso(now + 2));
  const custom = {...completed("bulk"), status: "open" as const, completedAt: undefined}; s.tasks.push(custom);
  s = transition(s, s.members[0], {type: "bulkComplete", snapshots: [{id: custom.id, version: taskVersion(custom)}]}, now + 3);
  assert.equal(s.tasks.find(t => t.id === custom.id)!.completedAt, iso(now + 3));
  s.tasks.push({...custom, id: "closed", clientId: "demo-7"});
  s = transition(s, s.members[0], {type: "close", clientId: "demo-7"}, now + 4);
  assert.equal(s.tasks.find(t => t.id === "closed")!.completedAt, iso(now + 4));
  assert.equal(s.tasks.find(t => t.id === update.id)!.completedAt, iso(now + 2));
});

test("clearing completed campaign handoffs does not recreate them or change client stages", () => {
  let s = demoState();
  s = transition(s, s.members[3], {type: "campaign", clientId: "demo-2", taskId: "campaign-2"}, now);
  const handoff = s.tasks.find(t => t.campaignTaskId === "campaign-2")!;
  s = transition(s, s.members[1], {type: "completeTask", taskId: handoff.id}, now);
  cleanupCompletedTasks(s, now + 30 * day);
  assert(!s.tasks.some(t => t.id === handoff.id || t.id === "campaign-2"));
  let client = s.clients.find(c => c.id === "demo-2")!;
  assert.equal(client.stage, "Ready to launch"); assert.equal(client.closebotCompletedAt, iso(now));
  const move = (value: string) => {
    client = s.clients.find(c => c.id === "demo-2")!;
    s = transition(s, s.members[0], {type: "movePipeline", clientId: client.id,
      value, reason: "Owner correction", pipelineVersion: pipelineVersion(s, client)}, now + 31 * day);
  };
  move("Onboarding"); move("Ready to launch");
  assert(!s.tasks.some(t => t.campaignTaskId), "finished integration must not be recreated by cleanup");
  client = s.clients.find(c => c.id === "demo-2")!; client.driveUrl = "https://drive.google.com/drive/folders/test";
  move("Campaign setup");
  const newCampaign = s.tasks.find(t => t.clientId === client.id && t.kind === "campaign")!;
  s = transition(s, s.members[3], {type: "campaign", clientId: client.id, taskId: newCampaign.id}, now + 31 * day);
  assert.equal(s.tasks.filter(t => t.campaignTaskId === newCampaign.id).length, 1, "new campaign work retains its handoff");
});
