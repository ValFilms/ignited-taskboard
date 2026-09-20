# Ignited team workspace

## Staged v13 changes

- Personal chats have an **Assign task** button with the conversation partner preselected.
- Karl (campaign specialist) can view the full delivery pipeline and Active clients,
  with stage/owner filters and progress summaries. Owner controls remain restricted.
- Owners can open any client and choose **Start or record a trial**, including
  Active or Closed clients. Set the actual start/end, payment-pending status and
  reason. Existing 14-day / three-day reminder defaults remain. This records
  trial status independently of launch/payment setup and preserves prior history.
- **My work** supports selecting up to 100 custom tasks and confirming completion
  together. Automatic workflow tasks retain their specific approval steps.
- **Inbox** supports selection, mark read/unread, and mark all read.
- New/edit custom tasks can choose any non-closed client from a minimal directory.
  Owners can save client-specific templates with categories and instructions in
  New task; teammates can apply them without seeing private contact/payment data.
- Mobile chat follows both the visual viewport's height and its offset when the
  keyboard opens. Chat supports attachments and locally previewed voice memos;
  see [chat storage setup and acceptance checks](docs/CHAT-FILES.md).

These changes require preview testing and the owner's go-live instruction before
publication. Chat uploads additionally require a configured private test bucket.

Next.js app for Ignited Content Co. See [SPEC.md](SPEC.md) for workflow and access rules.

## Working together

Before every new task or resumed task, Codex and Claude Code must fetch the latest
GitHub updates, review changes and current project instructions, and safely bring
ongoing work up to date before editing. They report what they found and stop edits
if the update check fails. This also applies to small fixes and rule changes.

Describe changes to Codex. It announces **Staging vN** before editing and provides
a preview link for you to test. Say **go live** after testing to publish that exact
version, or **revert to vN** to restore a saved app version. The shared
[agent instructions](AGENTS.md) handle version numbers, branches, attribution,
checks, and Vercel releases. See [Staging and version history](docs/COLLABORATION.md)
for the two-person workflow. No partner approval is required.
`npm run versions -- history` lists the numbered versions and checks the live version.

This project's authorized GitHub account is **ValFilms**. Run
`npm run github -- setup` once per clone and after helper updates, then use
`git github ...` for GitHub commands. The local helper pins Git fetch/push and new
commit identity to that account without changing another project's or Claude's
shared login. `git github identity` verifies it. See [account setup](docs/COLLABORATION.md#project-specific-github-account).

## Run

Node 24, npm. `npm ci`, `npm run dev`. `npm run check` runs tests, TypeScript
validation, and a production build. GitHub Actions runs this same command on
pushes and pull requests. `npm test` checks permissions and state transitions;
`npm run build` includes TypeScript validation.

## Activate the private workspace

1. Create a dedicated Supabase project. Run `supabase/schema.sql`. Storage bucket `raw-footage` must remain private with no public read policies. Check your plan's maximum upload size; the current Free-plan configuration caps individual files at 50 MB. Larger raw videos require a storage plan change and matching app/bucket limits.
2. Disable public Auth signup. Create the primary owner's Auth account without sending an unsolicited invitation; provision passwords securely outside chat. Insert that user's UUID/name as `approver` using the example SQL. Create Yaniv, John and Carl's actual accounts, then add their UUIDs in Team settings as manager, editor and campaign specialist. Team settings save existing membership only; they do not create Auth users or send mail.
3. Add the five keys from `.env.example` to Vercel. The two NEXT_PUBLIC values are public project credentials. `SUPABASE_SERVICE_ROLE_KEY`, `FORM_WEBHOOK_SECRET`, and `CRON_SECRET` are server-only. Generate independent long random secrets for webhook and scheduler. Never commit `.env` files. Redeploy after setting public values.
4. Verify unauthorized requests to `/api/workspace` and `/api/files` fail, team users see only their own work, and database access with anon/authenticated credentials returns no rows. Verify actual upload/download with both owner and assigned editor accounts. Live integration tests require your project and are not implied by the unit tests.
5. Configure an external scheduler to GET `/api/cron` every five minutes, with `Authorization: Bearer CRON_SECRET`. Alternatively use a Vercel plan that supports this cadence and add the cron definition. **No once-daily Hobby cron is substituted for five-minute deadlines.** Cron creates in-app notices and delivers queued push when configured. Email is not implemented. Check successful HTTP responses and scheduler failures.
6. Connect the actual Google Form via the Apps Script below. Review field mapping using a real test response. Use a stable Google Forms response ID. Confirm duplicate replays do not add clients. Backfill explicitly with `historical: true`; inspect a small batch before importing the full history.

## Automatic sync for the connected response sheet

`integrations/google-intake.gs` is the connector for Mobile Detailing (Responses). Install it in a **private standalone** Apps Script project; the shared sheet's bound project must not hold the webhook secret. Set `FORM_WEBHOOK_SECRET` in that project's Script Properties to match Vercel production, create the taskboard approver account, then run `installSync` and authorize the Google permissions. Confirm both triggers exist and a successful execution before treating sync as active.

The form-submit trigger processes new responses; a five-minute timer catches edits and retries failed requests while browsers are closed. Google controls actual trigger timing. Only changed rows are sent, and only successful responses are acknowledged. Reinstalling does not duplicate triggers. Existing rows are tagged as historical before the first run and produce no old onboarding notifications.

Response IDs use the sheet ID, tab ID and original timestamp, so sorting rows and changing business details retain the same client. **Do not alter original response timestamps.** Duplicate timestamps stop the run for review. Deleting a sheet row does not delete its client or work history. Source details update in place; blank contact names/emails preserve any contact information filled in by an owner. Task assignments, stage, deadlines and approval history remain unchanged.

The Form's **Business owner name** column supplies the client's contact name
(`person`) during onboarding. Matching tolerates capitalization and extra spaces
in that column heading. A nonblank business owner name takes priority over the
legacy **Person name** column; older responses can still use that legacy field.
If both are blank, an existing contact name entered in the app is preserved.
Email remains optional in the connected sheet mapping.

This mapping runs in the existing private Apps Script project. Publishing the
Next.js website does not update that Google script. Apply the focused change from
`integrations/google-intake.gs` to the current script, preserving its other code,
Script Properties, baseline, sync fingerprints and installed triggers. Do not
create a second sync project or rerun initial setup just to change this mapping.
Verify the next normal submission records the business owner as the contact and
that the existing sync execution succeeds.

Use Apps Script Executions and Script Properties `LAST_SUCCESS_AT` / `LAST_ERROR` to inspect sync health. A maximum of 50 changed rows is attempted per run; outstanding rows retry at the next interval. The separate `/api/cron` reminder scheduler is still configured independently.

## Alternative Google Forms trigger

Use a **form-bound** Apps Script project and an installable `onFormSubmit` trigger. Set script properties `APP_URL` and `FORM_WEBHOOK_SECRET` privately. The example deliberately expects named questions; adapt these names to the real form. This trigger does not read a Sheet and does not mark onboarding complete.

```javascript
function onFormSubmit(e) {
  const props = PropertiesService.getScriptProperties();
  const answers = Object.fromEntries(e.response.getItemResponses().map(r =>
    [r.getItem().getTitle(), String(r.getResponse()).trim()]));
  const ownerNameTitle = Object.keys(answers).find(title =>
    title.trim().replace(/\s+/g, ' ').toLowerCase() === 'business owner name');
  const person = ((ownerNameTitle && answers[ownerNameTitle]) || answers['Person name'] || '').trim();
  const required = ['Business name', 'Email', 'General location'];
  required.forEach(k => { if (!answers[k]) throw new Error('Missing mapped field: ' + k); });
  if (!person) throw new Error('Missing business owner name');
  const response = UrlFetchApp.fetch(props.getProperty('APP_URL') + '/api/form', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: {Authorization: 'Bearer ' + props.getProperty('FORM_WEBHOOK_SECRET')},
    payload: JSON.stringify({sourceId: e.response.getId(), name: answers['Business name'],
      person, email: answers['Email'], location: answers['General location']})
  });
  if (response.getResponseCode() !== 200) throw new Error('Intake failed: ' + response.getResponseCode());
}
```

For existing responses, use the same stable IDs and add `historical: true`. Do not automatically rerun all old form triggers or send retroactive notifications. Submission failures must be reviewed in Apps Script executions; the endpoint is idempotent for safe retries.

## Notifications and mobile

While the app is visible, authenticated refreshes check deadlines and update the inbox every 15 seconds. New unread notices appear as dismissible pop-ups; opening one marks only that notice read. Existing inbox entries do not replay as pop-ups at sign-in. Browser/PWA push is implemented with per-device opt-in and private VAPID configuration; see [push setup and validation](docs/PUSH.md). A server scheduler is still needed for unattended deadlines and retries. iPhone/iPad web push requires Home Screen installation on iOS/iPadOS 16.4+ and permission granted from a button tap. The demo does not send real notifications. No email provider or offline cache is included.

Official setup references: [Vercel cron limits](https://vercel.com/docs/cron-jobs/usage-and-pricing), [Apple web push](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/), [Supabase Auth](https://supabase.com/docs/guides/auth), [private Storage](https://supabase.com/docs/guides/storage/security/access-control).

## Operational notes

- Raw uploads bypass Vercel body limits via signed Supabase upload URLs. Failed/unsubmitted uploads may leave orphan files; owners can clean those from storage after confirming they are not referenced.
- The server uses a service credential, so all access must continue to pass through the checked API. No direct database policies for client reads should be added without a security review.
- John submits the Google Drive folder containing the edits. Reviewers open that folder from the task, then approve or request revisions in Ignited. Individual file links remain supported. Google Drive permissions are separate; John must share the folder/files with the reviewers. The app does not change sharing permissions or automatically sync folder contents.
- For first activation, verify SQL, storage, login, form trigger, reminders and roles with test records before using real clients. No team invitations have been sent.
- No live Supabase, Google Form, scheduler, email or push credentials are supplied in this repository.

## Team account setup

Teammates enter the workspace directly after sign-in. The automatic tutorial and
Settings replay entry have been removed. Password changes and device notification
setup remain available independently in Settings. Existing tutorial completion
metadata is retained for compatibility and has no effect on access.

## Team messenger

Open Chat for the shared team conversation or select a teammate for private text messages. On phones, a conversation opens full-screen; use the back arrow to return to the list. Task details and client drawers include task comments with @mentions, including completed work. Inbox links open the relevant conversation. Messages use the existing authenticated workspace API and configured push sender, so no additional server or migration is needed.

Chat updates every five seconds while visible. Demo messages stay in that browser session and never notify real teammates. The first messaging version supports text only; see SPEC.md for access rules and limits.

## Edit tasks and use Archive

Open a task and choose **Edit task** to change its title, instructions, assignee,
client or deadline. Tasks you create manually can switch from **General team task**
to a client, between clients, or back to general, including after completion.
Choose an accessible client that is not closed. The task keeps its comments,
assignee, deadline and completion status. Automatic workflow tasks keep their
original client. For a client workflow task, open the client and choose **Edit or
delete task**. The person who assigned the task, Yaniv and Val can edit, delete
and restore it. Task recipients can still complete their work and add comments.

**Delete task** moves it to **My work → Archive** after confirmation. Search the
archive, open a task and choose **Restore task** to bring it back with its original
details and comments. Archived tasks stop reminders and leave active task lists;
their comments stay readable. Workflow restoration checks the current client step
to avoid duplicate work. If someone changes a task while its edit form is open,
the app asks you to review the newer details before saving.

### Automatic cleanup of Completed

Tasks in **My work → Completed** are permanently removed after 30 elapsed days
from completion, including their comments, attachment references, task notices
and queued notifications. Active tasks, tasks awaiting approval and everything
in **Archive** are excluded. Move a completed task to Archive if it must be kept.
Reopening cancels its countdown; completing it again starts a new 30 days.
Restoring a completed task from Archive also grants 30 new days. Editing a task
or commenting on it does not extend its countdown. The task details show the
earliest deletion time.

All completion paths now record `completedAt`. Older completed tasks without a
usable completion date get a one-time 30-day window from the first cleanup;
their creation date is never treated as a completion date. Existing tasks with
a known completion date at least 30 days ago are eligible on the first run.

`vercel.json` schedules `/api/cron/completed-tasks` daily at 04:00 UTC, using the
existing production `CRON_SECRET`. It runs only after production deployment and
does not require an open browser. The exact invocation time can vary; deletion
happens on a cleanup run at or after the cutoff. Normal authenticated refreshes
and the existing reminder cron also run cleanup. This separate daily job does
not replace the external five-minute reminder scheduler. See
[Vercel cron setup](https://vercel.com/docs/cron-jobs/quickstart).

Cleanup uses the normal database version checks and retries, rechecking each
task's latest status so concurrent reopen/archive operations are preserved.
Client stages, activity history, client files, team chat and direct messages
remain. A minimal client completion marker prevents cleared Closebot handoffs
from being recreated by pipeline corrections. Private chat attachment objects
are not deleted from storage, but their removed task comments can no longer
issue download links. Raw footage and external Drive files are untouched.
This is permanent task removal, not Archive: restoring an older app version
does not restore deleted task data.

Release checks: confirm the production cron is enabled after go-live and inspect
its executions for successful responses. Preview uses fictional data and never
runs the production schedule. Test clock boundaries, concurrent updates and
repeat runs with `tests/task-retention.test.ts` and `tests/api.test.ts`; do not
invoke production cleanup just to test it on real client data.

## Move work forward or back

Val (the ad approver) can open a client and use **Move pipeline → Move back,
Move forward, or Choose stage**. Review the effects, add a reason/instructions,
and confirm the destination. This is an explicit owner correction; moving to
Campaign setup records approval of the linked edits, and moving to Ready to
launch confirms campaign readiness. Editors and managers retain their normal
workflow controls without this override.

Unfinished workflow tasks move to Archive with their comments and original
status preserved. New Editing/Campaign setup tasks get 24 hours; In review has
no running deadline and requires a Drive link. Filming requires completed
onboarding. Earlier stages clear launch confirmations and archive unfinished
automatic Closebot tasks. Ready to launch creates Yaniv's notified integration
task if one is not already saved outside Archive. Trial requires the existing
launch checks and records a new launch time/14-day trial; Active schedules the
first update in 60 hours. Closed archives all unfinished client tasks. Other
manual tasks remain independent. Uploaded footage and Drive links are retained;
new refilm uploads add to the footage history.

Use **Mark complete / Reopen task** for custom team tasks. For workflow tasks,
**Open client workflow → Move pipeline** starts fresh work at the chosen stage
while preserving client activity history. Completed tasks follow the 30-day cleanup
rule. Changes are recorded in client activity and
notified to affected teammates. Stale forms must be reopened. These controls do
not move or stop ads in Facebook, change GHL, bill a client, or alter Drive files.
No database migration or server configuration is required.

## Browse active clients

The **Active** column in Client progress shows one **Active clients** card with a
client count. Open it to browse the active clients, search by name or location,
and filter by owner. Select a client for their usual details and tasks; closing
those details returns to the list. **Back to board** returns to the kanban.
Board search and owner filters carry into the list and can be cleared there.
Clients enter and leave the group automatically when their stage changes.

Voice memos can be sent without message text. The fictional demo sends audio locally
within the current browser session, including playback after switching preview roles;
it does not deliver to real teammates or persist recordings after reload. Other demo
file uploads remain unavailable. Real voice delivery still requires private chat storage.
