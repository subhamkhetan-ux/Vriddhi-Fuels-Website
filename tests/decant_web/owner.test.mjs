// The phone's login and the owner's (store.js): nothing syncs until the phone
// is signed in with a login on the members list (once: it stays signed in);
// the Log and Reports tabs wait for the owner's login, which signs in beside
// the phone's own.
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
db.dec_invoices.set('INV1', { invoice_no: 'INV1', tt_no: 'OD01A0001', created_at: new Date().toISOString(), updated_at: new Date().toISOString() });

test('a phone that never signed in asks for its login and syncs nothing', async () => {
  await S.initStore();
  assert.equal(S.state.cloud, 'signin');
  assert.equal(S.state.login.needed, true);
  assert.equal(S.state.invoices.length, 0);
  assert.equal(S.state.owner.ok, false);
});

test('a wrong password, or a login not on the members list, does not get in', async () => {
  await assert.rejects(S.appSignIn('pump', 'nope'), /Wrong username or password/);
  await assert.rejects(S.appSignIn('ramesh', 'pw'), /ramesh@vriddhi.local isn't on the app's members list.*dec_add_member\('ramesh@vriddhi.local'\)/);
  assert.equal(auth.session, null);                                       // signed straight out again
  assert.equal(S.state.login.needed, true);
  assert.equal(S.state.invoices.length, 0);
});

test('a member\'s login syncs, and stays signed in on the phone', async () => {
  await S.appSignIn('pump', 'pw');
  assert.equal(S.state.login.needed, false);
  assert.equal(S.state.login.email, 'pump@vriddhi.local');
  assert.equal(S.state.cloud, 'live');
  assert.equal(S.state.invoices.length, 1);
  assert.equal(auth.session.user.email, 'pump@vriddhi.local');
  assert.ok(localStorage.getItem('vriddhi-decant-auth'));
  assert.equal(S.state.owner.ok, false);                                  // a member, not the owner
});

test('the owner signs in beside the phone\'s login and out again; the phone keeps syncing', async () => {
  await assert.rejects(S.ownerSignIn('owner@example.com', 'nope'), /Wrong username or password/);
  await assert.rejects(S.ownerSignIn('pump', 'pw'), /pump@vriddhi.local isn't the owner's login.*dec_add_owner\('pump@vriddhi.local'\)/);
  assert.equal(S.state.owner.ok, false);
  await S.ownerSignIn('Owner@example.com', 'pw');
  assert.deepEqual(S.state.owner, { email: 'owner@example.com', ok: true });
  assert.equal(localStorage.getItem('vriddhi-decant-owner'), 'owner@example.com');
  assert.equal(auth.session.user.email, 'pump@vriddhi.local');           // the phone's own login, untouched
  await S.ownerSignOut();
  assert.equal(S.state.owner.ok, false);
  assert.equal(localStorage.getItem('vriddhi-decant-owner'), null);
  assert.equal(auth.session.user.email, 'pump@vriddhi.local');
  assert.equal(S.state.login.needed, false);
  assert.equal(S.state.cloud, 'live');
});

test('a phone signed in with the owner\'s own login: signing out asks for a login again', async () => {
  auth.sessions.set('vriddhi-decant-auth', { user: { email: 'owner@example.com' } });
  await S.appSignIn('owner@example.com', 'pw');
  S.refreshNow();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(S.state.owner.ok, true);                                   // the phone's login is the owner's
  await S.ownerSignOut();
  assert.equal(auth.session, null);
  assert.equal(S.state.login.needed, true);
  assert.equal(S.state.cloud, 'signin');
});
