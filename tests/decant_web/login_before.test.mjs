// Before the decant project's schema asks for logins (dec_whoami without
// "member"), a phone that never signed in syncs as it always did: merging the
// app ahead of the schema locks no one out.
import assert from 'node:assert/strict';
import test from 'node:test';

const mem = new Map();
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
globalThis.window = { VRIDDHI_DECANT_CONFIG: { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'k' }, addEventListener() {} };
globalThis.document = { addEventListener() {}, visibilityState: 'visible' };
globalThis.indexedDB = { deleteDatabase() {} };
const realInterval = globalThis.setInterval;
globalThis.setInterval = (f, ms) => { const h = realInterval(f, ms); h.unref?.(); return h; };
globalThis.DECANT_TEST_SUPABASE_JS = new URL('./fixtures/mock-supabase.js', import.meta.url).href;

const { db, ctl, auth } = await import('./fixtures/mock-supabase.js');
const S = await import('../../decant/js/store.js');
ctl.latency = 5;
auth.before = true;
db.dec_invoices.set('INV1', { invoice_no: 'INV1', tt_no: 'OD01A0001', created_at: new Date().toISOString(), updated_at: new Date().toISOString() });

test('the schema from before logins: no sign-in asked, the phone syncs', async () => {
  await S.initStore();
  assert.equal(S.state.login.needed, false);
  assert.equal(S.state.cloud, 'live');
  assert.equal(S.state.invoices.length, 1);
});

test('the owner signing out there: still no sign-in asked, the phone keeps syncing', async () => {
  await S.ownerSignIn('owner@example.com', 'pw');
  assert.equal(S.state.owner.ok, true);
  await S.ownerSignOut();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(S.state.owner.ok, false);
  assert.equal(S.state.login.needed, false);
  assert.equal(S.state.cloud, 'live');
});
