import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { after, before, test } from 'node:test';
import type { AddressInfo } from 'node:net';
import type { ContactsService } from '../src/customers/contacts.service';
import type { FollowUpsService } from '../src/quotes/follow-ups.service';
import { product, setupAdmin, startApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof startApp>>;
let admin: Client;
let guest: Client;
let contacts: ContactsService;
let followUps: FollowUpsService;
let provider: Server;
/** What the mail provider received. */
const delivered: any[] = [];
before(async () => {
  provider = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d)).on('end', () => { delivered.push(JSON.parse(body)); res.end('{}'); });
  });
  await new Promise<void>((r) => provider.listen(0, '127.0.0.1', r));
  ctx = await startApp('contacts', { MAIL_FROM: 'shop@shop.test', RESEND_API_KEY: 'test', RESEND_API_URL: `http://127.0.0.1:${(provider.address() as AddressInfo).port}` });
  admin = await setupAdmin(ctx.client());
  guest = ctx.client();
  await admin.ok('POST', '/api/admin/products', product());
  contacts = ctx.app.get((await import('../src/customers/contacts.service')).ContactsService);
  followUps = ctx.app.get((await import('../src/quotes/follow-ups.service')).FollowUpsService);
});
after(async () => {
  provider?.close();
  await ctx?.stop();
  delete process.env.RESEND_API_KEY;
});

const DAY = 86_400_000;
const at = (days: number) => new Date(Math.floor(Date.now() / 1000) * 1000 + days * DAY);
/** By the calendar of the shop. */
const date = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(at(days));

async function inquire(email: string, days = 0, by = guest) {
  const { number, token } = await by.ok('POST', '/api/inquiries', { email, items: [{ slug: 'steel-bolt', qty: 100 }] });
  const { id } = (await admin.ok('GET', `/api/admin/quotes?q=${number}`)).data[0];
  if (days) await ctx.db.updateTable('quote_requests').set({ created_at: at(days) }).where('id', '=', id).execute();
  return { id: id as number, token: token as string };
}
/** Orders placed so many days ago. */
async function ordered(email: string, ...days: number[]) {
  for (const d of days) {
    const q = await inquire(email, d - 1);
    const v = await admin.ok('GET', `/api/admin/quotes/${q.id}`);
    await admin.ok('PUT', `/api/admin/quotes/${q.id}`, { ...v, discount: null, freight: null, duty: null, validUntil: '2099-01-01', lines: v.lines.map((l: any) => ({ ...l, unitPrice: '1', discount: '0' })), send: true });
    await guest.ok('POST', `/api/quotes/${q.token}/accept`, { revision: 1 });
    await ctx.db.updateTable('quote_events').set({ created_at: at(d) }).where('quote_request_id', '=', q.id).where('type', '=', 'accepted').execute();
  }
}
const all = async (more = '') => (await admin.ok('GET', `/api/admin/customers/all?pageSize=200${more}`)).data as any[];
const one = async (email: string) => (await all()).find((c) => c.email === email);
const note = (email: string) => admin.ok('POST', '/api/admin/customers/notes', { email, note: 'Called' });
const overview = (email: string) => admin.ok('GET', `/api/admin/customers/overview?email=${email}`);
const digests = () => ctx.db.selectFrom('emails').selectAll().where('recipient', '=', 'boss@shop.test').where('subject', 'like', '%Customers to contact%').orderBy('id').execute();

test('stages follow the days since the last inquiry or order', async () => {
  await inquire('new@acme.test');
  await inquire('active@acme.test', -40);
  await inquire('active@acme.test', -3);
  await inquire('quiet@acme.test', -89);
  await inquire('dormant@acme.test', -90);
  await inquire('gone@acme.test', -180);
  await ctx.client().ok('POST', '/api/auth/register', { email: 'idle@acme.test', password: 'long enough 1' });
  const stage = async (e: string) => (await one(e)).stage;
  for (const [e, s] of [['new', 'new'], ['active', 'active'], ['quiet', 'new'], ['dormant', 'dormant'], ['gone', 'lost'], ['idle', null]] as const) assert.equal(await stage(`${e}@acme.test`), s, e);
  assert.deepEqual((await all('&stage=dormant')).map((c) => c.email), ['dormant@acme.test']);
  assert.equal((await one('dormant@acme.test')).reason, null, 'never ordered, so no reminder');
  assert.deepEqual((await all('&kind=registered')).map((c) => c.email), ['idle@acme.test']);
  assert.deepEqual((await all('&approval=pending')).map((c) => c.email), ['idle@acme.test']);
  await admin.ok('PUT', '/api/admin/settings', { dormantDays: 30, lostDays: 60 });
  assert.equal(await stage('quiet@acme.test'), 'lost');
  await admin.ok('PUT', '/api/admin/settings', { dormantDays: 90, lostDays: 180 });
});

test('the next order is expected by the average interval of at least three orders', async () => {
  await ordered('rhythm@acme.test', -115, -80, -55);
  const c = await one('rhythm@acme.test');
  assert.deepEqual([c.orders, c.lastOrderOn, c.cycleDays, c.nextOrderOn, c.reason], [3, date(-55), 30, date(-25), 'reorder']);
  await ordered('twice@acme.test', -60, -30);
  await ordered('often@acme.test', -12, -8, -4);
  for (const e of ['twice@acme.test', 'often@acme.test']) assert.deepEqual([(await one(e)).cycleDays, (await one(e)).reason], [null, null], e);
  await ordered('early@acme.test', -82, -52, -22);
  assert.equal((await one('early@acme.test')).reason, null, 'eight days to go');
  await admin.ok('PUT', '/api/admin/settings', { reorderReminderDays: 8 });
  assert.equal((await one('early@acme.test')).reason, 'reorder');
  await admin.ok('PUT', '/api/admin/settings', { reorderReminderDays: 0 });
  assert.equal((await one('rhythm@acme.test')).reason, null, 'switched off');
  await admin.ok('PUT', '/api/admin/settings', { reorderReminderDays: 7 });

  const { id } = await inquire('rhythm@acme.test');
  assert.equal((await one('rhythm@acme.test')).reason, null, 'they asked already');
  await admin.ok('POST', `/api/admin/quotes/${id}/mark`, { answer: 'declined' });
  assert.equal((await one('rhythm@acme.test')).reason, null, 'and we answered');
});

test('who orders twice a year is not dormant after three months', async () => {
  await ordered('halfyear@acme.test', -470, -290, -110);
  const c = await one('halfyear@acme.test');
  assert.deepEqual([c.cycleDays, c.stage, c.reason], [180, 'active', null]);
});

test('former customers who went quiet are listed until somebody contacts them', async () => {
  await ordered('former@acme.test', -100);
  await ordered('former2@acme.test', -120);
  await ordered('lost@acme.test', -400);
  assert.deepEqual((await all('&view=contact')).map((c) => [c.email, c.reason]), [['former@acme.test', 'dormant'], ['former2@acme.test', 'dormant']]);
  await ctx.db.insertInto('customer_activities').values({ email: 'former@acme.test', actor: 'merchant', admin_id: null, admin_name: null, type: 'note', note: 'Long ago', data: null, created_at: at(-50) } as never).execute();
  assert.equal((await one('former@acme.test')).reason, 'dormant', 'a note from before does not count');
  await note('former@acme.test');
  assert.equal((await one('former@acme.test')).reason, null);
  assert.equal((await admin.ok('GET', '/api/admin/customers/all?stage=new')).contact, 1, 'counted whatever the filter');
  await admin.ok('PUT', '/api/admin/settings', { dormantReminder: false });
  assert.equal((await one('former2@acme.test')).reason, null);
  await admin.ok('PUT', '/api/admin/settings', { dormantReminder: true });
});

test('the daily mail names each customer once per occasion', async () => {
  assert.equal(await followUps.sendDigest() > 0, true);
  const first = (await digests()).at(-1)!;
  assert.ok(first.html.includes('former2@acme.test') && first.html.includes('customers/view?email=former2%40acme.test'));
  assert.ok(!first.html.includes('former@acme.test'));
  const count = (await digests()).length;
  assert.equal(await followUps.sendDigest(), 0);
  assert.equal((await digests()).length, count);
  await followUps.sendDigest(at(2));
  const later = (await digests()).at(-1)!;
  assert.equal((await digests()).length, count + 1);
  assert.ok(later.html.includes('early@acme.test') && !later.html.includes('former2@acme.test'), 'only what is new');
});

test('tags: set, filter, count, export', async () => {
  await admin.ok('PUT', '/api/admin/customers/tags', { email: 'New@acme.test', tags: ['South America', 'VIP', 'vip'] });
  await admin.ok('PUT', '/api/admin/customers/tags', { email: 'idle@acme.test', tags: ['VIP'] });
  assert.deepEqual((await one('new@acme.test')).tags, ['South America', 'vip']);
  assert.deepEqual((await all('&tag=vip')).map((c) => c.email).sort(), ['idle@acme.test', 'new@acme.test']);
  assert.deepEqual((await admin.ok('GET', '/api/admin/customers/tags')).map((t: any) => [t.tag.toLowerCase(), t.count]), [['south america', 1], ['vip', 2]]);
  assert.deepEqual((await overview('new@acme.test')).tags, ['South America', 'vip']);
  const [entry] = (await admin.ok('GET', '/api/admin/audit?q=customers/tags')).data;
  assert.deepEqual([entry.action, entry.changes[0].item, entry.changes[0].to], ['PUT customers/tags', 'idle@acme.test', 'VIP']);
  assert.equal((await admin.req('PUT', '/api/admin/customers/tags', { email: 'nobody@acme.test', tags: ['x'] })).status, 404);

  const csv = (await admin.req('GET', '/api/admin/exports/customers.csv?tag=VIP&lang=zh')).bytes.toString();
  assert.equal(csv.trim().split(/\r?\n/).length, 3);
  assert.ok(csv.includes('标签') && csv.includes('新客户') && csv.includes('South America, vip'));
  await admin.ok('PUT', '/api/admin/customers/tags', { email: 'idle@acme.test', tags: [] });
  assert.deepEqual((await one('idle@acme.test')).tags, []);
});

test('a mail to one customer: draft, catalog, history, and a way out', async () => {
  const email = 'former2@acme.test';
  const draft = await admin.ok('GET', `/api/admin/customers/draft?email=${email}`);
  assert.ok(draft.subject && draft.body.includes('It has been a while'));
  await admin.ok('POST', '/api/admin/customers/message', { email, ...draft, body: 'Hello <Ann>\n\nNews', catalog: { tier: 'standard' } });
  assert.equal((await one(email)).reason, null, 'contacted');
  const [queued] = await ctx.db.selectFrom('emails').selectAll().where('recipient', '=', email).where('attachment', 'is not', null).execute();
  assert.equal(queued!.attachment!.subarray(0, 4).toString(), '%PDF');

  const { MailService } = await import('../src/mail/mail.service');
  for (let i = 0; i < 10 && !delivered.some((m) => m.attachments); i++) await ctx.app.get(MailService).flush();
  const mail = delivered.find((m) => m.attachments);
  assert.deepEqual([mail.to, mail.attachments[0].filename, mail.headers['List-Unsubscribe-Post']], [[email], 'catalog-en.pdf', 'List-Unsubscribe=One-Click']);
  assert.equal(Buffer.from(mail.attachments[0].content, 'base64').subarray(0, 4).toString(), '%PDF');
  assert.ok(mail.html.includes('Hello &#60;Ann&#62;') && mail.html.includes('/en/unsubscribe?token='));
  assert.ok(delivered.filter((m) => m !== mail).every((m) => !m.headers), 'other mails have no such header');
  assert.equal((await ctx.db.selectFrom('emails').selectAll().where('id', '=', queued!.id).executeTakeFirstOrThrow()).attachment, null, 'not kept after sending');

  const timeline = await admin.ok('GET', `/api/admin/customers/timeline?email=${email}`);
  assert.equal(timeline.data.find((e: any) => e.type === 'message_sent').data.attachment, 'catalog-en.pdf');
  assert.ok(timeline.data.some((e: any) => e.source === 'mail' && !e.quote));

  const [, path] = /^<http:\/\/shop\.test(.+)>$/.exec(mail.headers['List-Unsubscribe'])!;
  assert.ok(!JSON.stringify(timeline).includes(path!.split('/').at(-1)!), 'the link stays private');
  const opened = await guest.req('GET', path!);
  assert.equal(opened.status, 302);
  assert.match(opened.headers.get('location')!, /\/en\/unsubscribe\?token=/);
  assert.equal((await one(email)).unsubscribed, false, 'opening the link does nothing');
  const form = await fetch(ctx.base + path, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
  assert.equal(form.status, 200);
  await guest.ok('POST', path!);
  assert.equal((await overview(email)).unsubscribed, true);
  const again = { email, subject: 'Again', body: 'Hi' };
  assert.equal((await admin.req('POST', '/api/admin/customers/message', again)).status, 409);
  await guest.ok('POST', `${path}/undo`);
  await admin.ok('POST', '/api/admin/customers/message', again);
  const types = (await admin.ok('GET', `/api/admin/customers/timeline?email=${email}`)).data.map((e: any) => e.type);
  assert.deepEqual([types.filter((t: string) => t === 'unsubscribed').length, types.filter((t: string) => t === 'subscribed').length], [1, 1]);
  assert.equal((await guest.req('POST', '/api/unsubscribe/nonsense')).status, 404);
});

test('who may do it', async () => {
  const staff = async (role: string) => {
    const c = ctx.client();
    await admin.ok('POST', '/api/admin/admins', { email: `${role}@shop.test`, name: role, password: 'long enough 1', role });
    await c.ok('POST', '/api/admin/auth/login', { email: `${role}@shop.test`, password: 'long enough 1' });
    return c;
  };
  const [sales, finance] = [await staff('sales'), await staff('finance')];
  const tag = { email: 'new@acme.test', tags: ['a'] };
  assert.deepEqual([(await sales.req('PUT', '/api/admin/customers/tags', tag)).status, (await finance.req('PUT', '/api/admin/customers/tags', tag)).status], [200, 403]);
  assert.equal((await finance.req('POST', '/api/admin/customers/message', { email: 'new@acme.test', subject: 'x', body: 'x' })).status, 403);
  assert.equal((await guest.req('GET', '/api/admin/customers/all')).status, 401);
  assert.equal((await guest.req('GET', '/api/admin/exports/customers.csv')).status, 401);
  assert.equal((await sales.req('POST', '/api/admin/customers/message', { email: 'nobody@acme.test', subject: 'x', body: 'x' })).status, 404);
  assert.equal((await contacts.all()).filter((c) => c.reason).length, (await admin.ok('GET', '/api/admin/customers/all')).contact);
});
