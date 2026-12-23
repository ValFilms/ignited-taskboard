import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoState } from '../lib/demo';
import { mutate, readState } from '../lib/server';

// Every open screen refreshes at least every 15 seconds, and the plan's database traffic is
// limited, so an unchanged workspace must not be downloaded again.
test('the workspace is downloaded only when its version has changed', async t => {
  const originalFetch = globalThis.fetch, env = { ...process.env };
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:9998', SUPABASE_SERVICE_ROLE_KEY: 'test-private' });
  for (const k of ['WEB_PUSH_PUBLIC_KEY', 'WEB_PUSH_PRIVATE_KEY', 'WEB_PUSH_SUBJECT']) delete process.env[k];
  let row: { data: any; version: number } | null = { data: demoState(), version: 7 };
  let downloads = 0, writes = 0, fail = false, beforeWrite: (() => void) | undefined;
  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    assert.ok(['127.0.0.1:9998', '127.0.0.1:9997'].includes(url.host), 'Tests must never contact production');
    if (fail) return Response.json({ message: 'unavailable' }, { status: 500 });
    if (init?.method === 'PATCH') {
      beforeWrite?.(); beforeWrite = undefined;
      if (url.searchParams.get('version') !== 'eq.' + row!.version) return Response.json([]);
      const body = JSON.parse(String(init.body)); row = { data: body.data, version: body.version }; writes++;
      return Response.json([{ version: row.version }]);
    }
    const known = url.searchParams.get('version');
    if (!row || known === 'neq.' + row.version) return Response.json([]);
    downloads++;
    return Response.json([structuredClone(row)]);
  };
  try {
    await t.test('repeated reads of an unchanged workspace download it once', async () => {
      const first = await readState(); assert.equal(first.version, 7); assert.equal(downloads, 1);
      for (let i = 0; i < 5; i++) assert.deepEqual(await readState(), first);
      assert.equal(downloads, 1);
    });
    await t.test('a caller editing what it read never affects later reads', async () => {
      const a = await readState(); a.state.clients.length = 0; a.state.members[0].name = 'Edited in memory';
      const b = await readState(); assert.ok(b.state.clients.length > 0); assert.notEqual(b.state.members[0].name, 'Edited in memory');
    });
    await t.test('a change saved by another server is picked up on the next read', async () => {
      row!.data.clients[0].offer = 'Changed elsewhere'; row!.version++; const before = downloads;
      const s = await readState(); assert.equal(s.state.clients[0].offer, 'Changed elsewhere'); assert.equal(s.version, 8); assert.equal(downloads, before + 1);
    });
    await t.test('saving keeps the change and does not download the workspace again', async () => {
      const before = downloads;
      await mutate(s => { s.clients[0].offer = 'Saved here'; return s; });
      assert.equal(row!.data.clients[0].offer, 'Saved here'); assert.equal(row!.version, 9);
      assert.equal((await readState()).state.clients[0].offer, 'Saved here'); assert.equal(downloads, before);
    });
    await t.test('a save that loses a race reloads and keeps both changes', async () => {
      beforeWrite = () => { row!.data.clients[0].offer = 'Theirs'; row!.version++; };
      const n = writes; await mutate(s => { s.clients[1].offer = 'Mine'; return s; });
      assert.equal(writes, n + 1); assert.equal(row!.data.clients[0].offer, 'Theirs'); assert.equal(row!.data.clients[1].offer, 'Mine');
    });
    await t.test('an idle refresh writes nothing and downloads nothing', async () => {
      const d = downloads, w = writes; await mutate(s => s); assert.equal(downloads, d); assert.equal(writes, w);
    });
    await t.test('a database error is reported, never hidden by the saved copy', async () => {
      fail = true; await assert.rejects(readState(), /not initialized/); await assert.rejects(mutate(s => s), /not initialized/); fail = false;
    });
    await t.test('another database never sees this copy', async () => {
      process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:9997'; const saved = row; row = null;
      await assert.rejects(readState(), /not initialized/); row = saved; process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:9998';
    });
  } finally { globalThis.fetch = originalFetch; for (const k of Object.keys(process.env)) if (!(k in env)) delete process.env[k]; Object.assign(process.env, env); }
});
