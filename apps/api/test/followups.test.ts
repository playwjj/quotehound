import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { sql } from 'kysely';
import type { FollowUpsService } from '../src/quotes/follow-ups.service';
import { product, setupAdmin, startApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof startApp>>;
let admin: Client;
let guest: Client;
let followUps: FollowUpsService;
before(async () => {
  ctx = await startApp('followups', { MAIL_FROM: 'shop@shop.test', SMTP_URL: 'smtp://127.0.0.1:1' });
  admin = await setupAdmin(ctx.client());
  guest = ctx.client();
  await admin.ok('POST', '/api/admin/products', product({ sampleAvailable: true, samplePrice: '5' }));
  followUps = ctx.app.get((await import('../src/quotes/follow-ups.service')).FollowUpsService);
});
after(() => ctx?.stop());

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const date = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
const set = (id: number, values: Record<string, unknown>) => ctx.db.updateTable('quote_requests').set(values).where('id', '=', id).execute();
const reasons = async (id: number) => ((await admin.ok('GET', '/api/admin/quotes?view=followup&pageSize=200')).data.find((q: any) => q.id === id)?.followUps ?? []).map((x: any) => x.reason);
const mails = (to: string) => ctx.db.selectFrom('emails').selectAll().where('recipient', '=', to).orderBy('id').execute();
const digests = async () => (await mails('boss@shop.test')).filter((m) => m.subject.includes('Quotations to follow up'));

async function inquire(email: string, kind = 'bulk') {
  const r = await guest.ok('POST', '/api/inquiries', { email, kind, items: [{ slug: 'steel-bolt', qty: 100 }] });
  const { id } = (await admin.ok('GET', `/api/admin/quotes?q=${r.number}`)).data[0];
  return { ...r, id } as { id: number; number: string; token: string };
}
async function send(id: number, validUntil = date(60)) {
  const v = await admin.ok('GET', `/api/admin/quotes/${id}`);
  return admin.ok('PUT', `/api/admin/quotes/${id}`, { ...v, discount: null, freight: null, duty: null, validUntil, lines: v.lines.map((l: any) => ({ ...l, unitPrice: '2', discount: '0' })), send: true });
}
async function quoted(email: string, validUntil?: string) {
  const q = await inquire(email);
  await send(q.id, validUntil);
  return q;
}

test('not opened, then not answered', async () => {
  const q = await quoted('open@acme.test');
  assert.deepEqual(await reasons(q.id), []);
  await set(q.id, { quoted_at: ago(2.5) });
  assert.deepEqual(await reasons(q.id), ['unopened']);
  await guest.ok('POST', `/api/quotes/${q.token}/seen`, { revision: 1 });
  assert.deepEqual(await reasons(q.id), [], 'three days are not over');
  await set(q.id, { quoted_at: ago(4) });
  assert.deepEqual(await reasons(q.id), ['unanswered']);
  const mine = (await admin.ok('GET', '/api/admin/quotes')).data.find((x: any) => x.id === q.id);
  assert.deepEqual(mine.followUps, [{ reason: 'unanswered', detail: null }], 'in every list');

  await admin.ok('PUT', '/api/admin/settings', { unopenedReminderDays: 0 });
  await set(q.id, { view_count: 0 });
  assert.deepEqual(await reasons(q.id), ['unanswered'], 'without that rule it counts as not answered');
  await admin.ok('PUT', '/api/admin/settings', { unopenedReminderDays: 2 });
  await guest.ok('POST', `/api/quotes/${q.token}/counter`, { revision: 1, note: 'Cheaper?', lines: [] });
  assert.deepEqual(await reasons(q.id), ['counter'], 'our turn');
  await guest.ok('POST', `/api/quotes/${q.token}/accept`, { revision: 1 });
  assert.deepEqual(await reasons(q.id), []);
});

test('about to expire: staff always, the buyer once per version if wanted', async () => {
  const q = await quoted('expiry@acme.test', date(2));
  assert.deepEqual(await reasons(q.id), [], 'not on the day it was sent');
  await set(q.id, { quoted_at: ago(1.5) });
  assert.deepEqual(await reasons(q.id), ['expiring']);
  const toBuyer = async () => (await mails('expiry@acme.test')).filter((m) => m.subject.includes('expires soon'));
  const tomorrow = (n: number) => new Date(Date.now() + n * DAY);
  await admin.ok('PUT', '/api/admin/settings', { digestHour: 0 });
  assert.equal(await followUps.runDaily(), true);
  assert.equal((await toBuyer()).length, 0, 'off by default');

  await admin.ok('PUT', '/api/admin/settings', { expiryMailCustomer: true });
  await guest.ok('POST', `/api/quotes/${q.token}/counter`, { revision: 1, note: 'Cheaper?', lines: [] });
  await followUps.runDaily(tomorrow(1));
  assert.equal((await toBuyer()).length, 0, 'their counter-offer waits for us');
  await set(q.id, { counter_offer: null });
  await followUps.runDaily(tomorrow(2));
  await followUps.runDaily(tomorrow(2.0001));
  await followUps.runDaily(new Date(tomorrow(0).getTime() - 30 * DAY));
  const sent = await toBuyer();
  assert.equal(sent.length, 1);
  assert.ok(sent[0]!.html.includes(date(2)) && sent[0]!.html.includes(q.token));
  const events = (await admin.ok('GET', `/api/admin/quotes/${q.id}`)).events.map((e: any) => e.type);
  assert.equal(events.filter((t: string) => t === 'expiry_reminder').length, 1);
  await guest.ok('POST', `/api/quotes/${q.token}/decline`, { revision: 1 });
  await admin.ok('PUT', '/api/admin/settings', { expiryMailCustomer: false });
});

test('a sample without feedback, until something happens', async () => {
  const arrived = async (email: string) => {
    const q = await inquire(email, 'sample');
    await send(q.id);
    await guest.ok('POST', `/api/quotes/${q.token}/accept`, { revision: 1 });
    await admin.ok('PUT', `/api/admin/quotes/${q.id}/progress`, { stage: 'shipped', shipOn: date(-20), arriveOn: date(-3), carrier: null, trackingNumber: null, trackingUrl: null, notify: false });
    assert.deepEqual(await reasons(q.id), [], 'counts from the arrival');
    await set(q.id, { arrive_on: date(-10) });
    return q;
  };
  const [a, b, c] = [await arrived('s1@acme.test'), await arrived('s2@acme.test'), await arrived('s3@acme.test')];
  for (const q of [a, b, c]) assert.deepEqual(await reasons(q.id), ['sample']);
  await admin.ok('POST', '/api/admin/customers/notes', { email: 's1@acme.test', note: 'Likes it, orders in spring' });
  await inquire('s2@acme.test');
  await admin.ok('PUT', `/api/admin/quotes/${c.id}/progress`, { stage: 'completed', shipOn: date(-20), arriveOn: date(-10), carrier: null, trackingNumber: null, trackingUrl: null, notify: false });
  for (const q of [a, b, c]) assert.deepEqual(await reasons(q.id), []);
});

test('one mail a day, from the chosen hour, with news only', async () => {
  await admin.ok('PUT', '/api/admin/settings', { digestHour: 9 }); // Asia/Shanghai: 01:00 UTC
  await ctx.db.deleteFrom('settings').where('key', '=', 'follow_ups_sent_on').execute();
  await followUps.sendDigest();
  const before = (await digests()).length;
  const q = await inquire('daily@acme.test');
  await set(q.id, { created_at: ago(10), follow_up_on: date(-1), follow_up_note: 'Call <Ann>' });
  const base = new Date(Date.now() + DAY).toISOString().slice(0, 10);
  assert.equal(await followUps.runDaily(new Date(`${base}T00:50:00Z`)), false, '8:50 in Shanghai');
  assert.equal(await followUps.runDaily(new Date(`${base}T01:05:00Z`)), true);
  assert.equal(await followUps.runDaily(new Date(`${base}T05:00:00Z`)), false, 'done for today');
  const all = await digests();
  assert.equal(all.length, before + 1);
  const { html, quote_request_id } = all.at(-1)!;
  assert.ok(html.includes(q.number) && html.includes('Not quoted yet') && html.includes('Call &#60;Ann&#62;'), 'all reasons in one line');
  assert.equal(quote_request_id, null, 'not part of a customer history');

  await admin.ok('PUT', `/api/admin/quotes/${q.id}/follow-up`, { on: date(-1), note: 'Again' });
  assert.equal(await followUps.sendDigest(), 1, 'a date that was set again');
  assert.ok(!(await digests()).at(-1)!.html.includes('Not quoted yet'), 'what was reported is not repeated');
  assert.equal(await followUps.sendDigest(), 0);
});

test('payments due soon and overdue are in the same mail', async () => {
  const q = await quoted('pay@acme.test');
  await guest.ok('POST', `/api/quotes/${q.token}/accept`, { revision: 1 });
  await admin.ok('PUT', '/api/admin/settings', { bankAccounts: [{ label: 'Main', currency: 'USD', beneficiary: 'Shop', bankName: 'Big Bank', accountNumber: '1234567890', swift: '', bankAddress: '' }] });
  const pi = await admin.ok('POST', '/api/admin/invoices/proforma', { quoteId: q.id, bankAccounts: [0], terms: [{ label: 'Deposit', kind: 'amount', value: '50', dueDate: date(-2) }, { label: 'Balance', kind: 'balance', dueDate: date(2) }] });
  assert.deepEqual(await reasons(q.id), ['overdue'], 'nothing to do yet about the second');
  const total = (await mails('boss@shop.test')).length;
  const { InvoicesService } = await import('../src/invoices/invoices.service');
  assert.equal(await ctx.app.get(InvoicesService).sendReminders(), 2, 'to the buyer');
  assert.equal((await mails('boss@shop.test')).length, total);
  assert.equal(await followUps.sendDigest(), 1);
  const { html } = (await digests()).at(-1)!;
  assert.ok(html.includes('Payment overdue') && html.includes('Payment due soon') && html.includes('Deposit') && html.includes(pi.number ?? 'PI-'));
  assert.equal(await followUps.sendDigest(), 0);
});

test('buyers do not see why they are followed up', async () => {
  const c = ctx.client();
  await c.ok('POST', '/api/auth/register', { email: 'member@acme.test', password: 'long enough 1' });
  await c.ok('POST', '/api/inquiries', { email: 'member@acme.test', items: [{ slug: 'steel-bolt', qty: 100 }] });
  assert.ok(!('followUps' in (await c.ok('GET', '/api/account/quotes')).data[0]));
});

test('the update does not repeat reminders sent before', async () => {
  const late = await inquire('old1@acme.test');
  const silent = await quoted('old2@acme.test');
  const fresh = await inquire('old3@acme.test');
  await followUps.sendDigest();
  await set(late.id, { created_at: ago(9) });
  await set(silent.id, { quoted_at: ago(9) });
  await set(fresh.id, { created_at: ago(9) });
  // Back to 0.7.
  await sql`DROP TABLE follow_up_notices`.execute(ctx.db);
  await sql`ALTER TABLE quote_requests ADD COLUMN reminded_pending_at DATETIME NULL, ADD COLUMN reminded_quoted_at DATETIME NULL, ADD COLUMN reminded_follow_up_on DATE NULL, ADD COLUMN reminded_ship_on DATE NULL`.execute(ctx.db);
  await sql`UPDATE quote_requests SET reminded_pending_at = NOW(), reminded_quoted_at = NOW(), reminded_follow_up_on = follow_up_on, reminded_ship_on = ship_on WHERE id <> ${fresh.id}`.execute(ctx.db);
  await (await import('../src/db/migrations/009_follow_ups')).up(ctx.db as never);
  assert.equal(await followUps.sendDigest(), 1);
  assert.ok((await digests()).at(-1)!.html.includes(fresh.number));
});
