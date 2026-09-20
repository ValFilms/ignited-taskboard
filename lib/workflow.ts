import { canReadMessage, sendMessage, type Message, type MessageInput } from "./messaging";
import type { Device, Delivery } from "./push-state";
import { parseDriveLink } from "./drive-link";
import { cleanupCompletedTasks } from "./task-retention";
export type Role = "approver" | "manager" | "editor" | "campaign";
export type Stage =
  | "Onboarding"
  | "Filming"
  | "Editing"
  | "In review"
  | "Campaign setup"
  | "Ready to launch"
  | "Trial"
  | "Active"
  | "Closed";
export type Member = { id: string; name: string; role: Role };
export type TaskTemplate = { id: string; title: string; category: string; notes: string };
export type Task = {
  id: string;
  clientId: string;
  title: string;
  kind: "edit" | "campaign" | "update" | "custom";
  createdBy?: string;
  campaignTaskId?: string;
  completedAt?: string;
  retentionStartedAt?: string;
  archivedAt?: string;
  archivedBy?: string;
  updatedAt?: string;
  updatedBy?: string;
  revision?: number;
  assignee: string;
  status: "open" | "review" | "done";
  createdAt: string;
  dueAt: string | null;
  cycle: number;
  notes?: string;
  category?: string;
};
export type Client = {
  id: string;
  sourceId: string;
  name: string;
  person: string;
  email: string;
  location: string;
  owner: string;
  stage: Stage;
  createdAt: string;
  onboarding: Record<string, boolean>;
  offer: string;
  phone: string;
  closebot: string;
  closebotCompletedAt?: string;
  driveUrl?: string;
  rawFiles: { path: string; name: string }[];
  launchCall: boolean;
  paymentConfirmed: boolean;
  launchedAt?: string;
  trialEnd?: string;
  nextUpdate?: string;
  pipelineRevision?: number;
  trialStartedAt?: string;
  trialPaymentPending?: boolean;
  taskTemplates?: TaskTemplate[];
  templateRevision?: number;
};
export type Notice = {
  id: string;
  userId: string;
  clientId: string;
  text: string;
  createdAt: string;
  read: boolean;
  taskId?: string;
  messageId?: string;
  threadId?: string;
};
export type PipelineClient = Pick<Client, "id" | "name" | "location" | "owner" | "stage" | "trialEnd"> & { onboardingCompleted: number; nextTaskDueAt: string | null };
export type State = {
  pipeline?: { clients: PipelineClient[]; overdueCount: number };
  clientDirectory?: Pick<Client, "id" | "name" | "stage" | "taskTemplates" | "templateRevision">[];
  messages?: Message[];
  pushDevices?: Device[];
  pushQueue?: Delivery[];
  members: Member[];
  clients: Client[];
  tasks: Task[];
  notifications: Notice[];
  events: { id: string; clientId: string; text: string; at: string }[];
};
export const stages: Stage[] = [
  "Onboarding",
  "Filming",
  "Editing",
  "In review",
  "Campaign setup",
  "Ready to launch",
  "Trial",
  "Active",
  "Closed",
];
export const checklist = [
  "Ad account access",
  "GHL access / subaccount",
  "GHL training",
  "Business intake",
];
export const isOwner = (m: Member) =>
  m.role === "approver" || m.role === "manager";
export const canViewPipeline = (m: Member) => isOwner(m) || m.role === "campaign";
export const canManageTask = (t: Task, m: Member) => isOwner(m) || t.createdBy === m.id;
export const canChangeTaskClient = (t: Task) => t.kind === "custom" && !t.campaignTaskId;
export const canAssignTask = (t: Task, m: Member) => t.kind === "custom" ||
  (t.kind === "update" ? isOwner(m) : m.role === (t.kind === "edit" ? "editor" : "campaign"));
// Only task changes invalidate an open edit form; new comments do not.
export const taskVersion = (t: Task) => JSON.stringify([t.id, t.clientId, t.kind,
  t.title, t.notes || "", t.assignee, t.dueAt, t.status, t.createdAt, t.createdBy || "",
  t.completedAt || "", t.cycle, t.archivedAt || "", t.revision || 0, t.category || "", t.retentionStartedAt || ""]);
export const pipelineVersion = (s: State, c: Client) => JSON.stringify([
  c.stage, c.pipelineRevision || 0, c.owner, c.onboarding, c.rawFiles, c.driveUrl,
  c.launchCall, c.paymentConfirmed, c.launchedAt, c.trialEnd, c.nextUpdate, c.trialStartedAt, c.trialPaymentPending,
  s.tasks.filter(t => t.clientId === c.id).map(taskVersion),
]);
const iso = (n: number) => new Date(n).toISOString();
const hours = (n: number) => n * 3600000;
const assert = (v: unknown, message: string) => {
  if (!v) throw new Error(message);
};
export function visibleState(s: State, m: Member): State {
  const { pushDevices: _devices, pushQueue: _queue, pipeline: savedPipeline, ...publicState } = s;
  const tasks = isOwner(m)
    ? s.tasks
    : s.tasks.filter((t) => t.assignee === m.id || t.createdBy === m.id);
  const ids = new Set(tasks.map((t) => t.clientId));
  const messages = s.messages?.filter(message => canReadMessage(s, m, message));
  const messageIds = new Set(messages?.map(message => message.id));
  return {
    ...publicState,
    ...(canViewPipeline(m) ? {pipeline: savedPipeline || {
      clients: s.clients.map(c => ({id: c.id, name: c.name, location: c.location, owner: c.owner, stage: c.stage, trialEnd: c.trialEnd,
        onboardingCompleted: Object.values(c.onboarding).filter(Boolean).length,
        nextTaskDueAt: s.tasks.find(t => t.clientId === c.id && t.status !== "done" && !t.archivedAt)?.dueAt || null})),
      overdueCount: s.tasks.filter(t => t.status !== "done" && !t.archivedAt && t.dueAt && Date.parse(t.dueAt) < Date.now()).length,
    }} : {}),
    clientDirectory: s.clientDirectory || s.clients.map(({id, name, stage, taskTemplates, templateRevision}) => ({id, name, stage, taskTemplates, templateRevision})),
    ...(messages ? {messages} : {}),
    members: s.members.map(({ id, name, role }) => ({ id, name, role })),
    tasks,
    clients: s.clients
      .filter((c) => isOwner(m) || ids.has(c.id))
      .map((c) =>
        isOwner(m)
          ? c
          : {
              ...c,
              email: "",
              phone: "",
              closebot: "",
              closebotCompletedAt: undefined,
              onboarding: {},
              paymentConfirmed: false,
              trialPaymentPending: undefined,
            },
      ),
    notifications: s.notifications.filter((n) => n.userId === m.id && (n.messageId ? messageIds.has(n.messageId) : (isOwner(m) || ids.has(n.clientId) || tasks.some(t => t.id === n.taskId)))),
    events: isOwner(m) ? s.events : [],
  };
}
function notice(
  s: State,
  userId: string,
  clientId: string,
  text: string,
  now: number,
  key?: string,
  taskId?: string,
) {
  const id = key || crypto.randomUUID();
  if (!s.notifications.some((n) => n.id === id))
    s.notifications.push({
      id,
      userId,
      clientId,
      text,
      createdAt: iso(now),
      read: false,
      ...(taskId ? { taskId } : {}),
    });
}
function owners(s: State) {
  return s.members.filter(isOwner);
}
function assign(s: State, c: Client, kind: Task["kind"], now: number, createdBy = c.owner) {
  const role = kind === "edit" ? "editor" : "campaign";
  const assignee =
    kind === "update" ? c.owner : s.members.find((m) => m.role === role)?.id;
  assert(assignee, `Configure a ${role} team member first.`);
  const t: Task = {
    id: crypto.randomUUID(),
    clientId: c.id,
    title:
      kind === "edit"
        ? "Edit location shout-outs"
        : kind === "campaign"
          ? "Set up ad campaign"
          : "Send client progress update",
    kind,
    createdBy,
    assignee: assignee!,
    status: "open",
    createdAt: iso(now),
    dueAt: iso(now + hours(24)),
    cycle: 0,
  };
  s.tasks.push(t);
  notice(s, t.assignee, c.id, `${c.name}: ${t.title}`, now, undefined, t.id);
  return t;
}
export function tick(s: State, now = Date.now()) {
  cleanupCompletedTasks(s, now);
  for (const t of s.tasks) {
    if (t.archivedAt || t.status !== "open" || !t.dueAt) continue;
    const due = Date.parse(t.dueAt),
      created = Date.parse(t.createdAt);
    const phase =
      now >= due
        ? "overdue"
        : now >= due - hours(6) && due - created > hours(6)
          ? "soon"
          : null;
    if (phase)
      for (const id of new Set([
        t.assignee,
        ...s.members.filter((m) => m.role === "approver").map((m) => m.id),
      ]))
        notice(
          s,
          id,
          t.clientId,
          `${t.title}: ${phase === "overdue" ? "overdue" : "due within 6 hours"}`,
          now,
          `${t.id}:${t.cycle}:${phase}:${id}`,
          t.id,
        );
  }
  for (const c of s.clients) {
    if (
      c.stage === "Trial" &&
      c.trialEnd &&
      now >= Date.parse(c.trialEnd) - hours(72)
    )
      for (const m of owners(s))
        notice(
          s,
          m.id,
          c.id,
          `${c.name}: trial review / conversion due ${new Date(c.trialEnd).toLocaleDateString("en-US", { timeZone: "America/New_York" })}`,
          now,
          `${c.id}:trial:${m.id}${c.pipelineRevision ? `:${c.pipelineRevision}` : ""}`,
        );
    if (
      c.stage === "Active" &&
      c.nextUpdate &&
      now >= Date.parse(c.nextUpdate) &&
      !s.tasks.some(
        (t) =>
          t.clientId === c.id && t.kind === "update" && t.status !== "done" && !t.archivedAt,
      )
    ) {
      assign(s, c, "update", now);
      c.nextUpdate = iso(now + hours(84));
    }
  }
  return s;
}
export type Action = {
  type: string;
  message?: MessageInput;
  clientId?: string;
  taskId?: string;
  taskVersion?: string;
  pipelineVersion?: string;
  reason?: string;
  ids?: string[];
  snapshots?: {id: string; version: string}[];
  trial?: {start: string; end: string; paymentPending: boolean};
  template?: TaskTemplate;
  templateRevision?: number;
  driveUrl?: string;
  value?: string;
  key?: string;
  files?: { path: string; name: string }[];
  profile?: Partial<Client>;
  member?: Member;
  task?: { title: string; assignee: string; notes?: string; dueAt?: string | null; category?: string };
};
export function transition(
  input: State,
  m: Member,
  a: Action,
  now = Date.now(),
): State {
  const s = structuredClone(input);
  assert(
    s.members.some((u) => u.id === m.id && u.role === m.role),
    "Unauthorized",
  );
  if (a.type === "sendMessage") { sendMessage(s, m, a.message, now); return s; }
  if (a.type === "bulkComplete") {
    assert(Array.isArray(a.snapshots) && a.snapshots.length > 0 && a.snapshots.length <= 100, "Select 1–100 tasks");
    assert(new Set(a.snapshots!.map(x => x.id)).size === a.snapshots!.length, "Select each task once");
    for (const snapshot of a.snapshots!) {
      const task = s.tasks.find(t => t.id === snapshot.id);
      assert(task && taskVersion(task) === snapshot.version, "A selected task changed. Review your selection and try again.");
    }
    // Each normal permission and status check runs on a private copy. Failure saves nothing.
    return a.snapshots!.reduce((state, snapshot) => transition(state, m, {type: "completeTask", taskId: snapshot.id}, now), s);
  }
  if (a.type === "bulkNotices") {
    assert(Array.isArray(a.ids) && a.ids.length > 0 && a.ids.length <= 1000 && a.ids.every(id => typeof id === "string"), "Select 1–1,000 notifications");
    assert(a.value === "read" || a.value === "unread", "Choose read or unread");
    const visible = new Set(visibleState(s, m).notifications.map(n => n.id));
    assert(a.ids!.every(id => visible.has(id)), "Only your available notifications can be changed");
    s.notifications.filter(n => n.userId === m.id && a.ids!.includes(n.id)).forEach(n => {n.read = a.value === "read";});
    if (a.value === "read" && s.pushQueue) s.pushQueue = s.pushQueue.filter(q => !a.ids!.includes(q.noticeId));
    return s;
  }
  if (a.type === "readConversation") {
    const messages = s.messages || [];
    const end = messages.findIndex(message => message.id === a.value && message.threadId === a.key && canReadMessage(s, m, message));
    if (end < 0) throw new Error("Conversation is no longer available");
    const ids = new Set(messages.slice(0, end + 1).filter(message => message.threadId === a.key && canReadMessage(s, m, message)).map(message => message.id));
    s.notifications.filter(n => n.userId === m.id && n.messageId && ids.has(n.messageId)).forEach(n => { n.read = true; });
    return s;
  }
  if (a.type === "read") {
    s.notifications
      .filter((n) => n.userId === m.id && (!a.key || n.id === a.key))
      .forEach((n) => (n.read = true));
    return s;
  }
  if (a.type === "refresh") return s;
  if (["editTask", "archiveTask", "restoreTask"].includes(a.type)) {
    const task = s.tasks.find(t => t.id === a.taskId);
    assert(task, "Task not found");
    const t = task!;
    assert(canManageTask(t, m), "Only the task assigner or owners may edit, delete or restore this task");
    assert(a.taskVersion === taskVersion(t), "This task changed while you were working. Reopen it to review the latest details and try again.");
    const client = s.clients.find(c => c.id === t.clientId);
    const previousClientId = t.clientId;
    const previousAssignee = t.assignee;
    if (a.type === "restoreTask") {
      assert(t.archivedAt, "Task is not archived");
      assert(!t.clientId || client, "The task's client is no longer available");
      if (t.status !== "done" && client) {
        assert(client.stage !== "Closed", "This client's work is closed; the task remains in Archive");
        if (t.kind !== "custom") {
          const stage = t.kind === "edit" ? (t.status === "review" ? "In review" : "Editing") : t.kind === "campaign" ? "Campaign setup" : "Active";
          assert(client.stage === stage, "The client has moved on. This workflow task must stay in Archive");
          assert(!s.tasks.some(other => other.id !== t.id && other.clientId === t.clientId && other.kind === t.kind && !other.archivedAt && other.status !== "done"), "Another task is already active for this step. Archive it before restoring this one");
          assert(s.members.some(member => member.id === t.assignee && canAssignTask(t, member)), "The assignee's role has changed; update their team role before restoring this workflow task");
        }
      }
      delete t.archivedAt; delete t.archivedBy;
      // Restoring completed work gives it a fresh window in Completed.
      if (t.status === "done") t.retentionStartedAt = iso(now);
      t.cycle++;
    } else {
      assert(!t.archivedAt, "Restore this task from Archive before changing it");
      if (a.type === "archiveTask") {
        t.archivedAt = iso(now); t.archivedBy = m.id;
        // Stop old task alerts and pending deliveries, retaining their history.
        const notices = new Set(s.notifications.filter(n => n.taskId === t.id).map(n => { n.read = true; return n.id; }));
        if (s.pushQueue) s.pushQueue = s.pushQueue.filter(q => !notices.has(q.noticeId));
        // Skip this occurrence instead of instantly recreating a deleted recurring task.
        if (client?.stage === "Active" && t.kind === "update" && t.status !== "done" && (!client.nextUpdate || Date.parse(client.nextUpdate) <= now)) client.nextUpdate = iso(now + hours(84));
      } else {
        const data = a.task;
        // Omitted client IDs from older edit forms preserve the existing link.
        const clientId = a.clientId === undefined ? t.clientId : a.clientId;
        assert(typeof clientId === "string", "Choose a valid client or General team task");
        if (clientId !== t.clientId) {
          assert(canChangeTaskClient(t), "Workflow tasks must stay linked to their original client");
          assert(!clientId || s.clients.some(c => c.id === clientId && c.stage !== "Closed"), "Choose an accessible client that is not closed");
        }
        assert(data && typeof data.title === "string" && data.title.trim() && data.title.trim().length <= 160, "Enter a task title (up to 160 characters)");
        assert(typeof data?.notes === "string" && data.notes.length <= 4000, "Task notes must be at most 4000 characters");
        assert(s.members.some(member => member.id === data?.assignee && (data.assignee === t.assignee || canAssignTask(t, member))), "Choose a team member with the matching role");
        const deadline = data?.dueAt;
        assert(deadline === null || typeof deadline === "string" && Number.isFinite(Date.parse(deadline)), "Choose a valid deadline or leave it empty");
        const dueAt = deadline ? iso(Date.parse(deadline)) : null;
        assert(dueAt === t.dueAt || dueAt === null || Date.parse(dueAt) > now, "Choose a future deadline or keep the existing one");
        assert(t.status !== "done" || data!.assignee === t.assignee, "Completed tasks keep their assignee");
        assert(t.status === "open" || dueAt === t.dueAt, "Completed tasks and tasks awaiting approval keep their deadline");
        if (t.dueAt !== dueAt || t.assignee !== data!.assignee) t.cycle++;
        t.title = data!.title.trim(); t.notes = data!.notes!.trim();
        if (data!.category !== undefined) {
          assert(typeof data!.category === "string" && data!.category.length <= 80, "Category must be at most 80 characters");
          t.category = data!.category.trim();
        }
        t.assignee = data!.assignee; t.dueAt = dueAt;
        t.clientId = clientId;
      }
    }
    t.updatedAt = iso(now); t.updatedBy = m.id; t.revision = (t.revision || 0) + 1;
    const verb = a.type === "editTask" ? "updated" : a.type === "archiveTask" ? "archived" : "restored";
    for (const id of new Set([t.createdBy, t.assignee, previousAssignee])) {
      if (id && id !== m.id) notice(s, id, t.clientId, `${m.name} ${verb}: ${t.title}`, now, undefined, t.id);
    }
    const moved = previousClientId !== t.clientId;
    const clientName = (id: string) => s.clients.find(c => c.id === id)?.name || "General team task";
    const text = moved
      ? `${m.name} moved task: ${t.title} — ${clientName(previousClientId)} → ${clientName(t.clientId)}`
      : `${m.name} ${verb} task: ${t.title}`;
    for (const clientId of new Set(moved ? [previousClientId, t.clientId] : [t.clientId])) {
      s.events.push({ id: crypto.randomUUID(), clientId, text, at: iso(now) });
    }
    return s;
  }
  if (["createTask", "reassignTask", "completeTask", "reopenTask"].includes(a.type)) {
    let task = s.tasks.find(t => t.id === a.taskId);
    if (a.type === "createTask") {
      const data = a.task;
      assert(data && typeof data.title === "string" && data.title.trim() && data.title.trim().length <= 160, "Enter a task title (up to 160 characters)");
      assert(data?.notes === undefined || (typeof data.notes === "string" && data.notes.length <= 4000), "Task notes must be at most 4000 characters");
      assert(s.members.some(u => u.id === data?.assignee), "Choose a team member");
      assert(data?.dueAt === undefined || data.dueAt === null || (typeof data.dueAt === "string" && Number.isFinite(Date.parse(data.dueAt)) && Date.parse(data.dueAt) > now), "Choose a future deadline or leave it empty");
      const clientId = a.clientId || "";
      assert(typeof clientId === "string" && (!clientId || s.clients.some(c => c.id === clientId && c.stage !== "Closed")), "Choose an accessible active client");
      assert(data!.category === undefined || typeof data!.category === "string" && data!.category.length <= 80, "Category must be at most 80 characters");
      task = { id: crypto.randomUUID(), clientId, kind: "custom", title: data!.title.trim(), assignee: data!.assignee,
        createdBy: m.id, notes: data!.notes?.trim() || "", status: "open", createdAt: iso(now),
        dueAt: data!.dueAt ? iso(Date.parse(data!.dueAt)) : null, cycle: 0 };
      s.tasks.push(task);
      task.category = data!.category?.trim() || "";
      notice(s, task.assignee, clientId, `${m.name} assigned you: ${task.title}`, now, undefined, task.id);
    } else {
      assert(task?.kind === "custom", "Task not found");
      assert(isOwner(m) || task!.assignee === m.id || task!.createdBy === m.id, "Only task participants may manage this task");
      assert(!task!.archivedAt, "Restore this task from Archive before changing it");
      if (a.type === "reassignTask") {
        assert(canManageTask(task!, m), "Only the task assigner or owners may reassign this task");
        assert(task!.status === "open", "Reopen the task before reassigning it");
        assert(s.members.some(u => u.id === a.value), "Choose a team member");
        if (task!.assignee === a.value) return s;
        const previous = task!.assignee;
        task!.assignee = a.value!;
        task!.cycle++;
        notice(s, task!.assignee, task!.clientId, `${m.name} assigned you: ${task!.title}`, now, undefined, task!.id);
        notice(s, previous, task!.clientId, `${m.name} reassigned: ${task!.title}`, now, undefined, task!.id);
      } else {
        const complete = a.type === "completeTask";
        assert(task!.status === (complete ? "open" : "done"), complete ? "Task is already complete" : "Task is already open");
        task!.status = complete ? "done" : "open";
        task!.completedAt = complete ? iso(now) : undefined;
        delete task!.retentionStartedAt;
        if (!complete) task!.cycle++;
        for (const id of new Set([task!.createdBy, task!.assignee])) {
          if (id && id !== m.id) notice(s, id, task!.clientId, `${m.name} ${complete ? "completed" : "reopened"}: ${task!.title}`, now, undefined, task!.id);
        }
      }
    }
    s.events.push({ id: crypto.randomUUID(), clientId: task!.clientId, text: `${m.name}: ${a.type} — ${task!.title}`, at: iso(now) });
    return s;
  }
  if (a.type === "member") {
    assert(isOwner(m), "Owners only");
    const u = a.member;
    assert(
      u && typeof u.id === "string" && u.id.trim() && typeof u.name === "string" && u.name.trim() && u.name.length <= 100 && ["manager", "editor", "campaign"].includes(u.role),
      "Invalid member",
    );
    assert(
      !s.members.some((x) => x.id === u!.id.trim() && x.role === "approver"),
      "Approver is configured by the administrator",
    );
    const i = s.members.findIndex((x) => x.id === u!.id.trim());
    const normalized = { id: u!.id.trim(), name: u!.name.trim(), role: u!.role };
    const username = normalized.name.split(/\s+/)[0].toLowerCase();
    assert(!s.members.some(x => x.id !== normalized.id && x.name.trim().split(/\s+/)[0].toLowerCase() === username), "Choose a unique first name for username sign-in");
    assert(!s.clients.some(c => c.owner === normalized.id) || isOwner(normalized), "Reassign this member's clients before changing their role");
    assert(!s.tasks.some(t => t.assignee === normalized.id && t.status !== "done" && t.kind !== "custom" && (t.kind === "update" ? !isOwner(normalized) : normalized.role !== (t.kind === "edit" ? "editor" : "campaign"))), "Reassign open tasks before changing this member's role");
    if (i >= 0) s.members[i] = normalized;
    else s.members.push(normalized);
    return s;
  }
  const c = s.clients.find((c) => c.id === a.clientId);
  assert(c, "Client not found");
  const client = c!;
  const t = s.tasks.find((t) => t.id === a.taskId && t.clientId === client.id);
  assert(!t?.archivedAt, "Restore this task from Archive before changing it");
  const own = () => assert(isOwner(m), "Owners only");
  const assigned = () =>
    assert(
      t && t.assignee === m.id,
      "Only the assigned team member may submit this task",
    );
  switch (a.type) {
    case "saveTemplate":
    case "deleteTemplate": {
      own();
      assert(a.templateRevision === (client.templateRevision || 0), "Templates changed. Reopen this form and try again.");
      if (a.type === "deleteTemplate") {
        assert(client.taskTemplates?.some(t => t.id === a.key), "Template not found");
        client.taskTemplates = client.taskTemplates!.filter(t => t.id !== a.key);
      } else {
        const t = a.template;
        assert(t && typeof t.id === "string" && /^[\w-]{1,80}$/.test(t.id) && typeof t.title === "string" && t.title.trim() && t.title.length <= 160 && typeof t.category === "string" && t.category.length <= 80 && typeof t.notes === "string" && t.notes.length <= 4000, "Enter a valid template title, category and instructions");
        const others = (client.taskTemplates || []).filter(x => x.id !== t!.id);
        assert(others.length < 50, "Use up to 50 templates per client");
        client.taskTemplates = [...others, {id: t!.id, title: t!.title.trim(), category: t!.category.trim(), notes: t!.notes.trim()}];
      }
      client.templateRevision = (client.templateRevision || 0) + 1;
      break;
    }
    case "setTrial": {
      own();
      assert(a.pipelineVersion === pipelineVersion(s, client), "The client changed. Reopen trial dates and review the latest details.");
      const trial = a.trial;
      assert(trial && typeof trial.start === "string" && typeof trial.end === "string" && Number.isFinite(Date.parse(trial.start)) && Number.isFinite(Date.parse(trial.end)) && Date.parse(trial.end) > Date.parse(trial.start) && typeof trial.paymentPending === "boolean", "Choose valid trial dates; the end must follow the start");
      assert(typeof a.reason === "string" && a.reason.trim() && a.reason.length <= 2000, "Add a reason (up to 2000 characters)");
      const previous = client.stage;
      const affected = s.tasks.filter(t => t.clientId === client.id && t.kind !== "custom" && !t.archivedAt && t.status !== "done");
      for (const t of affected) {t.archivedAt = iso(now); t.archivedBy = m.id; t.revision = (t.revision || 0) + 1;}
      const obsolete = new Set(s.notifications.filter(n => n.clientId === client.id && !n.messageId && (!n.taskId || affected.some(t => t.id === n.taskId))).map(n => {n.read = true; return n.id;}));
      if (s.pushQueue) s.pushQueue = s.pushQueue.filter(q => !obsolete.has(q.noticeId));
      client.stage = "Trial"; client.trialStartedAt = iso(Date.parse(trial!.start)); client.trialEnd = iso(Date.parse(trial!.end));
      client.trialPaymentPending = trial!.paymentPending;
      client.pipelineRevision = (client.pipelineRevision || 0) + 1;
      delete client.nextUpdate;
      const text = `${m.name} set ${client.name}'s trial: ${client.trialStartedAt} to ${client.trialEnd}${trial!.paymentPending ? " (payment pending)" : ""}. Previous stage: ${previous}. ${a.reason!.trim()}`;
      s.events.push({id: crypto.randomUUID(), clientId: client.id, text, at: iso(now)});
      for (const id of new Set([...owners(s).map(u => u.id), ...affected.map(t => t.assignee)])) if (id !== m.id) notice(s, id, client.id, text, now);
      return s;
    }
    case "movePipeline": {
      assert(m.role === "approver", "Only the ad approver may move the pipeline");
      assert(a.pipelineVersion === pipelineVersion(s, client), "The pipeline changed. Close this form and reopen it to review the latest work.");
      assert(stages.includes(a.value as Stage) && a.value !== client.stage, "Choose a different pipeline stage");
      assert(typeof a.reason === "string" && a.reason.trim() && a.reason.length <= 2000, "Add a reason (up to 2000 characters)");
      const target = a.value as Stage, previous = client.stage;
      const link = parseDriveLink(a.driveUrl || client.driveUrl);
      if (["In review", "Campaign setup"].includes(target)) assert(link, "Add the Google Drive folder or file containing the edited videos first");
      if (target === "Filming") assert(checklist.every(k => client.onboarding[k]), "Complete onboarding before moving to Filming");
      if (target === "Trial") assert(client.launchCall && client.paymentConfirmed, "Confirm launch call and external payment setup in Ready to launch first");
      const affected = s.tasks.filter(task => task.clientId === client.id && !task.archivedAt && task.status !== "done" &&
        (target === "Closed" || task.kind !== "custom" || !!task.campaignTaskId && stages.indexOf(target) < stages.indexOf("Ready to launch")));
      // Superseded work remains recoverable, with its original comments and status.
      for (const task of affected) {
        task.archivedAt = iso(now); task.archivedBy = m.id;
        task.updatedAt = iso(now); task.updatedBy = m.id; task.revision = (task.revision || 0) + 1;
      }
      // Old stage alerts must not be delivered after this correction. Chat alerts remain.
      const obsolete = new Set(s.notifications.filter(n => n.clientId === client.id && !n.messageId &&
        (!n.taskId || affected.some(task => task.id === n.taskId))).map(n => {n.read = true; return n.id;}));
      if (s.pushQueue) s.pushQueue = s.pushQueue.filter(q => !obsolete.has(q.noticeId));
      client.stage = target; client.pipelineRevision = (client.pipelineRevision || 0) + 1;
      delete client.nextUpdate;
      if (target !== "Trial") delete client.trialEnd;
      if (stages.indexOf(target) < stages.indexOf("Ready to launch")) {
        client.launchCall = false; client.paymentConfirmed = false;
      }
      let nextTask: Task | undefined;
      if (target === "Editing" || target === "In review") {
        nextTask = assign(s, client, "edit", now, m.id);
        nextTask.notes = a.reason!.trim();
        if (target === "In review") {nextTask.status = "review"; nextTask.dueAt = null;}
      } else if (target === "Campaign setup") {
        nextTask = assign(s, client, "campaign", now, m.id);
        nextTask.notes = a.reason!.trim();
      } else if (target === "Ready to launch") {
        // A correction may skip the campaign task UI; retain its normal notified handoff.
        const existing = client.closebotCompletedAt || s.tasks.some(task => task.clientId === client.id && task.campaignTaskId && !task.archivedAt);
        if (!existing) {
          const candidates = s.members.filter(u => u.name.trim().split(/\s+/)[0].toLowerCase() === "yaniv");
          assert(candidates.length === 1, "Configure one team member named Yaniv before moving to Ready to launch.");
          nextTask = {id: crypto.randomUUID(), clientId: client.id, kind: "custom", campaignTaskId: `pipeline:${client.id}:${client.pipelineRevision}`,
            title: "Integrate Closebot with GHL and Facebook", createdBy: client.owner, assignee: candidates[0].id,
            notes: "Connect Closebot to this client's GHL subaccount and Facebook account. Verify both connections and the lead flow, then mark this task complete.",
            status: "open", createdAt: iso(now), dueAt: null, cycle: 0};
          s.tasks.push(nextTask);
          notice(s, nextTask.assignee, client.id, `${client.name}: ${nextTask.title}`, now, undefined, nextTask.id);
        }
      } else if (target === "Trial") {
        client.launchedAt = iso(now); client.trialEnd = iso(now + hours(24 * 14));
        client.trialStartedAt = iso(now); client.trialPaymentPending = true;
      } else if (target === "Active") client.nextUpdate = iso(now + hours(60));
      if (["In review", "Campaign setup"].includes(target)) client.driveUrl = link!.url;
      const text = `${m.name} moved ${client.name}: ${previous} → ${target}. ${a.reason!.trim()}`;
      for (const id of new Set([...owners(s).map(u => u.id), ...affected.map(task => task.assignee)])) {
        if (id !== m.id) notice(s, id, client.id, text, now, undefined, affected.find(task => task.assignee === id)?.id);
      }
      s.events.push({id: crypto.randomUUID(), clientId: client.id, text, at: iso(now)});
      return s;
    }
    case "reassign":
      own();
      assert(t && t.kind !== "custom" && t.status !== "done", "Choose an open workflow task");
      assert(
        s.members.some(
          (u) =>
            u.id === a.value &&
            (t!.kind === "update"
              ? isOwner(u)
              : u.role === (t!.kind === "edit" ? "editor" : "campaign")),
        ),
        "Choose a team member with the matching role",
      );
      if (t!.assignee === a.value) return s;
      t!.assignee = a.value!;
      t!.cycle++;
      notice(
        s,
        t!.assignee,
        client.id,
        `${client.name}: assigned ${t!.title}. Deadline unchanged.`,
        now,
      );
      break;
    case "profile":
      own();
      for (const k of ["offer", "phone", "closebot", "person", "email", "location"] as const)
        if (typeof a.profile?.[k] === "string") client[k] = a.profile[k]!;
      break;
    case "owner":
      own();
      assert(
        s.members.some((u) => u.id === a.value && isOwner(u)),
        "Choose an owner",
      );
      client.owner = a.value!;
      s.tasks
        .filter(
          (t) =>
            t.clientId === client.id &&
            t.kind === "update" &&
            !t.archivedAt &&
            t.status !== "done",
        )
        .forEach((t) => {
          if (t.assignee === client.owner) return;
          t.assignee = client.owner;
          notice(s, t.assignee, client.id, `${client.name}: assigned ${t.title}. Deadline unchanged.`, now);
        });
      break;
    case "check":
      own();
      assert(
        client.stage === "Onboarding" && checklist.includes(a.key!),
        "Invalid checklist item",
      );
      client.onboarding[a.key!] = !client.onboarding[a.key!];
      break;
    case "onboard":
      own();
      assert(
        client.stage === "Onboarding" &&
          checklist.every((k) => client.onboarding[k]),
        "Complete all onboarding items first",
      );
      client.stage = "Filming";
      for (const u of owners(s))
        notice(
          s,
          u.id,
          client.id,
          `${client.name}: onboarding complete. Ready to film.`,
          now,
        );
      break;
    case "raw":
      own();
      assert(client.stage === "Filming", "Client must be ready for filming");
      assert(a.files?.length, "Upload footage first");
      client.rawFiles = [...new Map([...client.rawFiles, ...a.files!].map(file => [file.path, file])).values()];
      client.stage = "Editing";
      assign(s, client, "edit", now, m.id);
      break;
    case "submit":
      assigned();
      assert(
        t?.kind === "edit" && t.status === "open" && client.stage === "Editing",
        "Editing is not open",
      );
      const submittedLink = parseDriveLink(a.value);
      assert(submittedLink, "Use a Google Drive folder or file link");
      client.driveUrl = submittedLink!.url;
      client.stage = "In review";
      t!.status = "review";
      t!.dueAt = null;
      for (const u of s.members.filter((u) => u.role === "approver"))
        notice(
          s,
          u.id,
          client.id,
          `${client.name}: ${submittedLink!.kind === "folder" ? "edited video folder" : "video"} ready for approval`,
          now,
        );
      break;
    case "revise":
      assert(m.role === "approver", "Only the ad approver may review");
      assert(
        client.stage === "In review" &&
          t?.kind === "edit" &&
          t.status === "review",
        "No edit awaiting review",
      );
      assert(a.value?.trim(), "Add revision instructions");
      client.stage = "Editing";
      t!.status = "open";
      t!.notes = a.value;
      t!.createdAt = iso(now);
      t!.dueAt = iso(now + hours(6));
      t!.cycle++;
      notice(
        s,
        t!.assignee,
        client.id,
        `${client.name}: revisions requested. Due in 6 hours.`,
        now,
      );
      break;
    case "approve":
      assert(m.role === "approver", "Only the ad approver may approve");
      assert(
        client.stage === "In review" &&
          t?.kind === "edit" &&
          t.status === "review",
        "No edit awaiting review",
      );
      t!.status = "done";
      t!.completedAt = iso(now);
      client.stage = "Campaign setup";
      assign(s, client, "campaign", now, m.id);
      break;
    case "campaign":
      assigned();
      assert(
        client.stage === "Campaign setup" &&
          t?.kind === "campaign" &&
          t.status === "open",
        "Campaign setup is not open",
      );
      t!.status = "done";
      t!.completedAt = iso(now);
      t!.dueAt = null;
      client.stage = "Ready to launch";
      if (!s.tasks.some(task => task.campaignTaskId === t!.id)) {
        const candidates = s.members.filter(u => u.name.trim().split(/\s+/)[0].toLowerCase() === "yaniv");
        assert(candidates.length === 1, "Configure one team member named Yaniv before completing campaign setup.");
        const integration: Task = {
          id: crypto.randomUUID(), clientId: client.id, kind: "custom",
          campaignTaskId: t!.id, createdBy: client.owner, assignee: candidates[0].id,
          title: "Integrate Closebot with GHL and Facebook",
          notes: "Connect Closebot to this client's GHL subaccount and Facebook account. Verify both connections and the lead flow, then mark this task complete.",
          status: "open", createdAt: iso(now), dueAt: null, cycle: 0,
        };
        s.tasks.push(integration);
        notice(s, integration.assignee, client.id, `${client.name}: ${integration.title}`, now,
          `campaign-closebot:${t!.id}`, integration.id);
      }
      for (const u of owners(s))
        notice(
          s,
          u.id,
          client.id,
          `${client.name}: campaign ready. Complete the launch call.`,
          now,
        );
      break;
    case "launchCheck":
      own();
      assert(
        client.stage === "Ready to launch" &&
          ["launchCall", "paymentConfirmed"].includes(a.key!),
        "Invalid launch check",
      );
      if (a.key === "launchCall") client.launchCall = !client.launchCall;
      else client.paymentConfirmed = !client.paymentConfirmed;
      break;
    case "launch":
      own();
      assert(
        client.stage === "Ready to launch" &&
          client.launchCall &&
          client.paymentConfirmed,
        "Confirm launch call and external payment setup first",
      );
      client.stage = "Trial";
      client.launchedAt = iso(now);
      client.trialEnd = iso(now + hours(24 * 14));
      client.trialStartedAt = iso(now); client.trialPaymentPending = true;
      break;
    case "continue":
      own();
      assert(client.stage === "Trial", "Client is not in trial");
      client.stage = "Active";
      client.trialPaymentPending = false;
      client.nextUpdate = iso(now + hours(60));
      break;
    case "close":
      own();
      assert(
        ["Trial", "Active"].includes(client.stage),
        "Only a trial or active client can be closed",
      );
      client.stage = "Closed";
      s.tasks
        .filter((t) => t.clientId === client.id && !t.archivedAt)
        .forEach((t) => {
          if (t.status !== "done") t.completedAt = iso(now);
          t.status = "done";
          t.dueAt = null;
        });
      break;
    case "update":
      assigned();
      assert(t?.kind === "update" && t.status === "open", "Update is not open");
      assert(a.value?.trim(), "Record a short update summary");
      t!.status = "done";
      t!.completedAt = iso(now);
      t!.dueAt = null;
      t!.notes = a.value;
      break;
    default:
      throw new Error("Unknown action");
  }
  s.events.push({
    id: crypto.randomUUID(),
    clientId: client.id,
    text: `${m.name}: ${a.type}${a.type === "revise" ? ` — ${a.value}` : ""}`,
    at: iso(now),
  });
  return s;
}
export function importClient(
  s: State,
  p: {
    sourceId: string;
    name: string;
    person: string;
    email: string;
    location: string;
    phone?: string;
    offer?: string;
    historical?: boolean;
  },
  now = Date.now(),
) {
  assert(
    p.sourceId.trim() && p.name.trim(),
    "Submission ID and business name are required",
  );
  const existing = s.clients.find((c) => c.sourceId === p.sourceId);
  if (existing) {
    // Refresh source fields without resetting work or erasing manually completed contacts.
    existing.name = p.name;
    existing.location = p.location;
    if (p.phone !== undefined) existing.phone = p.phone;
    if (p.offer !== undefined) existing.offer = p.offer;
    if (p.person.trim()) existing.person = p.person;
    if (p.email.trim()) existing.email = p.email;
    return s;
  }
  assert(
    !s.clients.some(
      (c) =>
        ((Boolean(p.email.trim()) && c.email.toLowerCase() === p.email.toLowerCase()) ||
          (Boolean(p.phone?.trim()) && c.phone === p.phone)) &&
        c.name.toLowerCase() === p.name.toLowerCase(),
    ),
    "Potential duplicate: review the existing business before importing",
  );
  const owner = s.members.find((m) => m.role === "approver");
  assert(owner, "Configure the approver first");
  const c: Client = {
    id: crypto.randomUUID(),
    sourceId: p.sourceId,
    name: p.name,
    person: p.person,
    email: p.email,
    location: p.location,
    owner: owner!.id,
    stage: "Onboarding",
    createdAt: iso(now),
    onboarding: Object.fromEntries(checklist.map((k) => [k, false])),
    offer: p.offer || "",
    phone: p.phone || "",
    closebot: "",
    rawFiles: [],
    launchCall: false,
    paymentConfirmed: false,
  };
  s.clients.push(c);
  if (!p.historical)
    for (const m of owners(s))
      notice(
        s,
        m.id,
        c.id,
        `${c.name}: form received. Complete onboarding.`,
        now,
      );
  return s;
}
