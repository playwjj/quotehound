// Answers like the Anthropic API, with fixed texts, so tests cost nothing.
import { createServer } from 'node:http';

export const startAiStub = (port) => new Promise((listening) => {
createServer((q, r) => { let b = ''; q.on('data', (c) => (b += c)).on('end', () => {
  const body = JSON.parse(b), s = body.system, input = JSON.parse(body.messages[0].content);
  const json = s.startsWith('You draft') ? { subject: 'About your inquiry', body: 'Dear Ann,\n\nThank you. Which packaging do you need?\n\nNingbo Fasteners' }
    : s.startsWith('Translate') ? { items: input.map((x) => ({ key: x.key, text: `译：${x.text}` })) }
    : s.startsWith('You suggest') ? { lines: input.lines.map((l) => ({ lineId: l.lineId, unitPrice: '2.15', reason: '同一客户上次以 2.2 成交，本次数量更大。' })) }
    : { isInquiry: true, kind: 'bulk', language: 'en', name: 'Ann', company: 'Acme GmbH', country: 'Germany', phone: null, deliveryRequest: 'March', incoterm: 'CIF', destination: 'Hamburg', items: [{ description: 'widget', sku: 'DEMO-001', qty: 5000, unit: 'pcs' }] };
  r.setHeader('Content-Type', 'application/json'); r.end(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: JSON.stringify(json) }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }));
}); }).listen(port, '127.0.0.1', listening);
});
