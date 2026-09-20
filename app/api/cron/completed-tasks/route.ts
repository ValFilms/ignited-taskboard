import { mutate } from "../../../../lib/server";
import { cleanupCompletedTasks } from "../../../../lib/task-retention";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

export async function GET(req: Request) {
  if (!process.env.CRON_SECRET || req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`)
    return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  try {
    // Retention only: do not create reminders or send unrelated queued pushes.
    await mutate(state => cleanupCompletedTasks(state), false);
    return Response.json({ ok: true }, { headers });
  } catch {
    console.error("Completed task cleanup failed");
    return Response.json({ error: "Completed task cleanup failed" }, { status: 500, headers });
  }
}
