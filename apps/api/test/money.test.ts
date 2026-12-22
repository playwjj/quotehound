import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyDiscountPct, computeTotals, formatMoney, splitTerms, toUnits } from '@quotehound/shared';

const total = (o: Partial<Parameters<typeof computeTotals>[0]>) => computeTotals({ currency: 'USD', taxInclusive: false, lines: [], ...o });

test('no float drift: 3 x 0.1 is 0.30', () => {
  assert.equal(total({ lines: [{ qty: 3, unitPrice: '0.1' }] }).total, '0.3000');
  assert.equal(total({ lines: [{ qty: 100_000_000, unitPrice: '99.9999' }] }).total, '9999990000.0000');
});

test('four-decimal unit prices round per line, half up', () => {
  assert.equal(total({ lines: [{ qty: 1, unitPrice: '1.0050' }] }).total, '1.0100');
  assert.equal(total({ lines: [{ qty: 3, unitPrice: '0.0333' }] }).total, '0.1000');
});

test('tax-exclusive adds tax, tax-inclusive only reports it', () => {
  const lines = [{ qty: 10, unitPrice: '11.30', taxRate: '13' }];
  const ex = total({ lines });
  assert.deepEqual([ex.tax, ex.total], ['14.6900', '127.6900']);
  const inc = total({ lines, taxInclusive: true });
  assert.deepEqual([inc.tax, inc.total], ['13.0000', '113.0000']);
});

test('order discount is taxed pro rata and freight and duty stay untaxed', () => {
  const t = total({
    lines: [{ qty: 1, unitPrice: '100', taxRate: '10' }, { qty: 1, unitPrice: '100', taxRate: '0' }],
    discount: '20', freight: '15', duty: '5',
  });
  assert.equal(t.tax, '9.0000'); // 10% of 90
  assert.equal(t.total, '209.0000');
});

test('currencies without cents round to whole units', () => {
  assert.equal(total({ currency: 'JPY', lines: [{ qty: 3, unitPrice: '33.5' }] }).total, '101.0000');
  assert.equal(formatMoney('1234567.0000', 'JPY'), 'JPY 1,234,567');
  assert.equal(formatMoney('1234.5000', 'USD'), 'USD 1,234.50');
  assert.equal(formatMoney('0.1255', 'USD'), 'USD 0.1255');
});

test('impossible amounts are refused', () => {
  assert.throws(() => total({ lines: [{ qty: 1, unitPrice: '5', discount: '6' }] }), RangeError);
  assert.throws(() => total({ lines: [{ qty: 1, unitPrice: '5' }], discount: '6' }), RangeError);
  assert.throws(() => total({ lines: [{ qty: 1.5, unitPrice: '5' }] }), RangeError);
  assert.throws(() => toUnits('1e3'), RangeError);
  assert.throws(() => toUnits('1.00001'), RangeError);
});

test('payment terms always add up to the total', () => {
  const pct = (value: string) => ({ label: 'x', kind: 'percent' as const, value });
  assert.deepEqual(splitTerms('100.0100', 'USD', [pct('30'), pct('70')]), ['30.0000', '70.0100']);
  assert.deepEqual(splitTerms('100', 'USD', [pct('33.333'), pct('33.333'), pct('33.334')]).reduce((s, v) => s + toUnits(v), 0n), toUnits('100'));
  assert.deepEqual(splitTerms('100', 'USD', [{ label: 'd', kind: 'amount', value: '25' }, { label: 'b', kind: 'balance' }]), ['25.0000', '75.0000']);
  assert.throws(() => splitTerms('100', 'USD', [pct('30'), pct('60')]), /add up/);
  assert.throws(() => splitTerms('100', 'USD', [{ label: 'd', kind: 'amount', value: '100' }, { label: 'b', kind: 'balance' }]), /greater than zero/);
});

test('percentage discounts', () => {
  assert.equal(applyDiscountPct('12.3450', '7'), '11.4809');
});
