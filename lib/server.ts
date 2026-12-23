import { createClient } from "@supabase/supabase-js";
import { Member, State } from "./workflow";
import { pushConfigured, queueNotices } from "./push-state";
export function admin() {
  if (
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    !process.env.SUPABASE_SERVICE_ROLE_KEY
  )
    throw new Error("Private workspace is not configured");
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
}
export async function identity(req: Request) {
  const token = req.headers.get("authorization")?.replace(/^Bearer /, "");
  if (!token) throw new Error("Sign in required");
  const db = admin();
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) throw new Error("Sign in required");
  return data.user.id;
}
// The last workspace this server read or saved. Screens refresh every few seconds, so asking only
// for a different version keeps an unchanged workspace from being downloaded each time. Every save
// raises the version; manual database edits must raise it too.
let latest: { source: string; version: number; json: string } | null = null;
export async function readState() {
  const source = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  const known = latest?.source === source ? latest : null;
  const query = admin().from("workspace").select("data,version").eq("id", 1);
  const { data, error } = await (known ? query.neq("version", known.version) : query).maybeSingle();
  if (error || (!data && !known)) throw new Error("Workspace database is not initialized");
  if (!data) return { state: JSON.parse(known!.json) as State, version: known!.version };
  latest = { source, version: data.version as number, json: JSON.stringify(data.data) };
  return { state: data.data as State, version: data.version as number };
}
export async function mutate(fn: (s: State) => State, deliverPush = true) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { state, version } = await readState();
    const before = JSON.stringify(state);
    const notices = new Set(state.notifications.map(n => n.id));
    const next = fn(state);
    if (deliverPush && pushConfigured()) queueNotices(next, notices);
    const saved = JSON.stringify(next);
    if (saved === before) { if (deliverPush) await dispatchPush(); return next; }
    const { data, error } = await admin()
      .from("workspace")
      .update({ data: next, version: version + 1 })
      .eq("id", 1)
      .eq("version", version)
      .select("version");
    if (error) throw new Error("Could not save changes");
    if (data?.length) latest = { source: process.env.NEXT_PUBLIC_SUPABASE_URL || "", version: version + 1, json: saved };
    if (data?.length) { if (deliverPush) await dispatchPush(); return next; }
  }
  throw new Error("Workspace changed. Please retry.");
}
async function dispatchPush() {
  if (!pushConfigured()) return;
  try { await (await import("./push-server")).flushPush(); }
  catch { console.error("Push delivery deferred; saved workspace changes are intact."); }
}
export function member(s: State, id: string): Member {
  const m = s.members.find((x) => x.id === id);
  if (!m) throw new Error("Your account is not on this team");
  return m;
}
export function failure(e: unknown) {
  const message = e instanceof Error ? e.message : "Request failed";
  return Response.json(
    { error: message },
    {
      status: /Sign in/.test(message)
        ? 401
        : /Unauthorized|Only|Owners|not on this team/.test(message)
          ? 403
          : 400,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
