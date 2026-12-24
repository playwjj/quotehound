import assert from 'node:assert/strict';
import { createServer as createHttp, type Server } from 'node:http';
import { createServer as createTcp, type AddressInfo, type Server as TcpServer } from 'node:net';
import { after, before, beforeEach, test } from 'node:test';
import { product, setupAdmin, startApp, type Client } from './helpers';

let ctx: Awaited<ReturnType<typeof startApp>>;
let admin: Client;
let guest: Client;

// ---- Anthropic API stand-in: answers with whatever `answer` returns.
const calls: any[] = [];
let answer: (body: any) => { status?: number; json?: unknown; stop?: string };
const ai: Server = createHttp((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c)).on('end', () => {
    const body = JSON.parse(raw);
    calls.push(body);
    const a = answer(body);
    res.writeHead(a.status ?? 200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(a.status
      ? { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }
      : { id: 'msg_1', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: JSON.stringify(a.json) }], stop_reason: a.stop ?? 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }));
  });
});

// ---- Small read-only IMAP server.
const box = { uidValidity: 1, uidNext: 1, mails: [] as Array<{ uid: number; raw: string }>, commands: [] as string[] };
const deliver = (raw: string) => box.mails.push({ uid: box.uidNext++, raw: raw.replace(/\n/g, '\r\n') });
const imap: TcpServer = createTcp((s) => {
  s.on('error', () => undefined);
  s.write('* OK [CAPABILITY IMAP4rev1] ready\r\n');
  let buf = '';
  s.on('data', (d) => {
    buf += d.toString();
    for (let i = buf.indexOf('\r\n'); i >= 0; i = buf.indexOf('\r\n')) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const [, tag, cmd] = /^(\S+) (.*)$/.exec(line)!;
      box.commands.push(cmd!);
      const ok = () => s.write(`${tag} OK done\r\n`);
      if (/^CAPABILITY/i.test(cmd!)) s.write('* CAPABILITY IMAP4rev1\r\n');
      else if (/^LOGIN/i.test(cmd!) && !/pa ss/.test(cmd!)) { s.write(`${tag} NO [AUTHENTICATIONFAILED] bad\r\n`); continue; }
      else if (/^(LIST|LSUB)/i.test(cmd!)) s.write('* LIST (\\HasNoChildren) "/" INBOX\r\n');
      else if (/^(EXAMINE|SELECT)/i.test(cmd!)) s.write(`* ${box.mails.length} EXISTS\r\n* 0 RECENT\r\n* FLAGS (\\Seen)\r\n* OK [UIDVALIDITY ${box.uidValidity}] ok\r\n* OK [UIDNEXT ${box.uidNext}] ok\r\n`);
      else if (/^UID SEARCH/i.test(cmd!)) {
        const from = Number(/UID (\d+):\*/i.exec(cmd!.slice(10))?.[1] ?? 0);
        const hit = box.mails.filter((m) => m.uid >= from);
        // "n:*" always includes the newest mail, as real servers do.
        s.write(`* SEARCH ${(hit.length ? hit : box.mails.slice(-1)).map((m) => m.uid).join(' ')}\r\n`);
      } else if (/^UID FETCH/i.test(cmd!)) {
        const m = box.mails.find((x) => x.uid === Number(/^UID FETCH (\d+)/i.exec(cmd!)![1]));
        if (m) s.write(`* ${box.mails.indexOf(m) + 1} FETCH (UID ${m.uid} BODY[]<0> {${Buffer.byteLength(m.raw)}}\r\n${m.raw})\r\n`);
      } else if (/^LOGOUT/i.test(cmd!)) { s.write(`* BYE\r\n`); ok(); s.end(); continue; }
      ok();
    }
  });
});
const mail = (o: { from: string; subject: string; id: string; body?: string; extra?: string }) =>
  `From: ${o.from}\nTo: sales@shop.test\nSubject: ${o.subject}\nMessage-ID: <${o.id}>\nDate: Mon, 21 Dec 2026 10:00:00 +0000\n${o.extra ?? ''}Content-Type: text/plain; charset=utf-8\n\n${o.body ?? 'Hello'}\n`;

const listen = (s: Server | TcpServer) => new Promise<number>((r) => s.listen(0, '127.0.0.1', () => r((s.address() as AddressInfo).port)));
before(async () => {
  const [aiPort, imapPort] = await Promise.all([listen(ai), listen(imap)]);
  ctx = await startApp('inbound', { ANTHROPIC_BASE_URL: `http://127.0.0.1:${aiPort}`, ANTHROPIC_API_KEY: '', AI_MODEL: '', IMAP_URL: `imap://box%40shop.test:pa%20ss@127.0.0.1:${imapPort}/INBOX` });
  guest = ctx.client();
  admin = await setupAdmin(ctx.client());
  await admin.ok('POST', '/api/admin/products', product());
});
beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = '';
  calls.length = 0;
});
after(async () => {
  await ctx?.stop();
  ai.close();
  ai.closeAllConnections();
  imap.close();
});
const inbox = (q = '') => admin.ok('GET', `/api/admin/inbound${q}`);

test('import starts with new mail, skips automatic mail and duplicates', async () => {
  deliver(mail({ from: 'old@x.test', subject: 'Before QuoteHound', id: 'old' }));
  assert.equal((await admin.ok('POST', '/api/admin/inbound/check')).imported, 0);
  deliver(mail({ from: 'Ann Lee <ann@acme.test>', subject: 'Price for bolt', id: 'a1', body: '您好 we need 5000 pcs of BOLT, not BOLTX.' }));
  deliver(mail({ from: 'list@news.test', subject: 'Newsletter', id: 'n1', extra: 'Precedence: bulk\n' }));
  deliver(mail({ from: 'x@y.test', subject: 'Out of office', id: 'n2', extra: 'Auto-Submitted: auto-replied\n' }));
  deliver(mail({ from: 'boss@shop.test', subject: 'Our own notice', id: 'n3' }));
  deliver(mail({ from: 'Ann Lee <ann@acme.test>', subject: 'Price for bolt', id: 'a1', body: 'same mail again' }));
  assert.equal((await admin.ok('POST', '/api/admin/inbound/check')).imported, 1);
  assert.equal((await admin.ok('POST', '/api/admin/inbound/check')).imported, 0);
  const list = await inbox();
  assert.deepEqual([list.total, list.waiting, list.data[0].from, list.data[0].fromName, list.imap.error], [1, 1, 'ann@acme.test', 'Ann Lee', null]);
  assert.ok(!box.commands.some((c) => /^SELECT|STORE|EXPUNGE|BODY\[\]/i.test(c) && !/PEEK/.test(c)), 'the mailbox is never modified');

  // Without AI: known SKUs become lines, the text is kept as the note.
  const { quoteId } = await admin.ok('POST', `/api/admin/inbound/${list.data[0].id}/convert`);
  const q = await admin.ok('GET', `/api/admin/quotes/${quoteId}`);
  assert.deepEqual([q.buyer.email, q.buyer.name, q.locale, q.sourcePage, q.lines.length, q.lines[0].sku], ['ann@acme.test', 'Ann Lee', 'zh', 'email', 1, 'BOLT']);
  assert.match(q.note, /5000 pcs of BOLT/);
  assert.equal((await admin.req('POST', `/api/admin/inbound/${list.data[0].id}/convert`)).status, 409);
  const mails = await admin.ok('GET', '/api/admin/emails');
  assert.ok(!mails.some((m: any) => m.recipient === 'ann@acme.test'), 'the sender gets no automatic mail');
});

test('a rebuilt mailbox is read again without duplicates', async () => {
  box.uidValidity = 2;
  deliver(mail({ from: 'bea@b.test', subject: 'Hi', id: 'b1' }));
  assert.equal((await admin.ok('POST', '/api/admin/inbound/check')).imported, 2, 'the new mail and the one never seen');
  assert.equal((await inbox('?q=ann@acme.test')).total, 1);
});

test('answers about a quotation are filed there, but only from its buyer', async () => {
  const { number } = await guest.ok('POST', '/api/inquiries', { email: 'cy@c.test', items: [{ slug: 'steel-bolt', qty: 100 }] });
  deliver(mail({ from: 'cy@c.test', subject: `Re: Your quotation ${number}`, id: 'c1', body: 'Can you do 2.10?' }));
  deliver(mail({ from: 'spoof@z.test', subject: `Re: ${number}`, id: 'c2' }));
  await admin.ok('POST', '/api/admin/inbound/check');
  const { data } = await inbox('?status=linked');
  assert.deepEqual(data.map((m: any) => [m.from, m.quoteNumber]), [['cy@c.test', number]]);
  const q = await admin.ok('GET', `/api/admin/quotes/${data[0].quoteId}`);
  assert.equal(q.events.at(-1).type, 'email_received');
  assert.equal((await admin.req('PUT', `/api/admin/inbound/${data[0].id}`, { ignored: true })).status, 400);
});

const extracted = (over: object = {}) => ({
  isInquiry: true, kind: 'bulk', language: 'en', name: 'Dan', company: 'D Ltd', country: 'Kenya', phone: null, deliveryRequest: null, incoterm: 'fob', destination: 'Mombasa',
  items: [{ description: 'steel bolts', sku: 'BOLT', qty: 3000, unit: 'pcs' }, { description: 'brass nuts M8', sku: null, qty: null, unit: null }], ...over,
});
test('with an AI key, inquiries are created at once and failures keep the mail', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-key';
  answer = (b) => {
    const { email } = JSON.parse(b.messages[0].content);
    if (/broken/.test(email.subject)) return { json: extracted(), stop: 'refusal' };
    return { json: extracted({ isInquiry: !/offer/.test(email.subject) }) };
  };
  deliver(mail({ from: 'dan@d.test', subject: 'Need bolts', id: 'd1' }));
  deliver(mail({ from: 'seo@spam.test', subject: 'offer', id: 'd2' }));
  deliver(mail({ from: 'eve@e.test', subject: 'broken', id: 'd3' }));
  await admin.ok('POST', '/api/admin/inbound/check');
  const byFrom = Object.fromEntries((await inbox('?pageSize=50')).data.map((m: any) => [m.from, m]));
  assert.deepEqual([byFrom['dan@d.test'].status, byFrom['seo@spam.test'].status, byFrom['seo@spam.test'].error, byFrom['eve@e.test'].status], ['converted', 'new', 'not_inquiry', 'new']);
  assert.match(byFrom['eve@e.test'].error, /refusal/);
  const q = await admin.ok('GET', `/api/admin/quotes/${byFrom['dan@d.test'].quoteId}`);
  assert.deepEqual([q.buyer.company, q.incoterm, q.destination, q.lines.map((l: any) => [l.sku, l.qty, !!l.productId])], ['D Ltd', 'FOB', 'Mombasa', [['BOLT', 3000, true], [null, 1, false]]]);
  assert.equal(calls[0].model, 'claude-opus-5-6');
  assert.equal(calls[0].output_config.format.type, 'json_schema');
});

test('reply drafts leave out unsent prices; translation and price ideas are checked', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-key';
  const { number } = await guest.ok('POST', '/api/inquiries', { email: 'fay@f.test', items: [{ slug: 'steel-bolt', qty: 100 }], note: 'Lead time?' });
  const id = (await admin.ok('GET', `/api/admin/quotes?q=${number}`)).data[0].id;
  let q = await admin.ok('GET', `/api/admin/quotes/${id}`);
  const body = (over: object) => ({ currency: 'USD', taxInclusive: false, revision: q.revision, lines: q.lines.map((l: any) => ({ ...l, unitPrice: '1.2345', discount: '0', taxRate: '0' })), ...over });
  q = await admin.ok('PUT', `/api/admin/quotes/${id}`, body({ send: false }));
  answer = () => ({ json: { subject: 'Hello', body: 'Hi' } });
  assert.deepEqual(await admin.ok('POST', `/api/admin/quotes/${id}/ai/reply`, { instructions: 'be kind' }), { subject: 'Hello', body: 'Hi' });
  const sent = calls.at(-1).messages[0].content;
  assert.ok(sent.includes('Lead time?') && !sent.includes('1.2345') && !sent.includes('fay@f.test'));

  answer = () => ({ json: { items: [{ key: 'name', text: '钢螺栓' }, { key: 'other', text: 'x' }] } });
  assert.deepEqual(await admin.ok('POST', '/api/admin/ai/translate', { target: 'zh', texts: { name: 'Steel Bolt' } }), { name: '钢螺栓' });

  answer = () => ({ json: { lines: [{ lineId: q.lines[0].id, unitPrice: '2.1', reason: 'ok' }, { lineId: 999999, unitPrice: '1', reason: '' }, { lineId: q.lines[0].id, unitPrice: 'free', reason: '' }] } });
  assert.deepEqual(await admin.ok('POST', `/api/admin/quotes/${id}/ai/prices`), [{ lineId: q.lines[0].id, unitPrice: '2.1', reason: 'ok' }]);

  answer = () => ({ status: 401 });
  const refused = await admin.req('POST', `/api/admin/quotes/${id}/ai/reply`, {});
  assert.deepEqual([refused.status, /AI key/.test(refused.body.message)], [400, true]);
  process.env.ANTHROPIC_API_KEY = '';
  assert.equal((await admin.req('POST', `/api/admin/quotes/${id}/ai/reply`, {})).status, 400);
  assert.equal((await admin.req('POST', `/api/admin/quotes/${id}/message`, { subject: 'Hi', body: 'Hi' })).status, 400, 'no mail provider');
});

test('price history and the dashboard follow the same quotations', async () => {
  const deal = async (price: string, action: 'accept' | 'decline', email = 'gus@g.test') => {
    const { number, token } = await guest.ok('POST', '/api/inquiries', { email, items: [{ slug: 'steel-bolt', qty: 200 }] });
    const id = (await admin.ok('GET', `/api/admin/quotes?q=${number}`)).data[0].id;
    const q = await admin.ok('GET', `/api/admin/quotes/${id}`);
    await admin.ok('PUT', `/api/admin/quotes/${id}`, { currency: 'USD', taxInclusive: false, send: true, revision: 0, lines: q.lines.map((l: any) => ({ ...l, unitPrice: price, discount: '20', taxRate: '0' })) });
    await guest.ok('POST', `/api/quotes/${token}/${action}`, { revision: 1 });
    return id;
  };
  const won = await deal('2', 'accept');
  await deal('3', 'decline', 'hal@h.test');
  const { number } = await guest.ok('POST', '/api/inquiries', { email: 'gus@g.test', items: [{ slug: 'steel-bolt', qty: 200 }] });
  const open = (await admin.ok('GET', `/api/admin/quotes?q=${number}`)).data[0].id;
  const [h] = await admin.ok('GET', `/api/admin/quotes/${open}/price-history`);
  assert.deepEqual(h.entries.map((e: any) => [e.unitPrice, e.accepted, e.sameBuyer]), [['2.9000', false, false], ['1.9000', true, true]]);

  await admin.ok('PUT', '/api/admin/settings', { bankAccounts: [{ label: 'USD', currency: 'USD', beneficiary: 'S', bankName: 'B', accountNumber: '1' }] });
  const { id: pi } = await admin.ok('POST', '/api/admin/invoices/proforma', { quoteId: won, bankAccounts: [0], terms: [{ label: 'Deposit', kind: 'percent', value: '50', dueDate: '2020-01-01' }, { label: 'Rest', kind: 'balance' }] });
  const inv = await admin.ok('GET', `/api/admin/invoices/${pi}`);
  await admin.ok('POST', `/api/admin/invoices/${pi}/payments`, { termId: inv.terms[0].id, amount: '100', currency: 'USD', paidAt: '2026-01-01' });

  for (const days of [30, 90, 365]) {
    const d = await admin.ok('GET', `/api/admin/dashboard?days=${days}`);
    const all = await admin.ok('GET', '/api/admin/quotes');
    assert.deepEqual([d.current.inquiries, d.current.quoted, d.current.accepted], [all.total, 2, 1]);
    assert.equal(d.trend.reduce((n: number, t: any) => n + t.inquiries, 0), all.total);
    assert.equal(d.trend.at(-1).to, d.to);
    assert.deepEqual(d.money, [{ currency: 'USD', invoiced: '380.0000', paid: '100.0000', overdue: '90.0000' }]);
    const [top] = (await admin.ok('GET', `/api/admin/dashboard/customers?days=${days}`)).data;
    assert.deepEqual([top.email, top.inquiries, top.amounts], ['gus@g.test', 2, [{ currency: 'USD', amount: '380.0000' }]]);
  }
});

test('a wrong mailbox password is reported, not swallowed', async () => {
  const good = process.env.IMAP_URL!;
  process.env.IMAP_URL = good.replace('pa%20ss', 'wrong');
  const r = await admin.req('POST', '/api/admin/inbound/check');
  assert.deepEqual([r.status, (await inbox()).imap.error], [400, 'The mailbox refused the user name or password']);
  process.env.IMAP_URL = good;
});
