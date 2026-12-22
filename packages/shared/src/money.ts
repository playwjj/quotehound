// Fixed-point money arithmetic. Amounts travel as decimal strings and are
// computed as BigInt in 1/10000 units, matching DECIMAL(14,4). No floats.

export type Money = string;

const SCALE = 10_000n;
const PATTERN = /^(-?)(\d{1,12})(?:\.(\d{1,4}))?$/;
/** Largest value DECIMAL(14,4) can hold. */
export const MAX_UNITS = 9_999_999_999_9999n;

const ZERO_DECIMAL = new Set(['JPY', 'KRW', 'VND', 'CLP', 'ISK', 'XAF', 'XOF', 'UGX', 'PYG']);

/** Minor-unit digits used when rounding document amounts. */
export function currencyDecimals(currency: string): number {
  return ZERO_DECIMAL.has(currency.toUpperCase()) ? 0 : 2;
}

export function isMoney(value: unknown): value is Money {
  return typeof value === 'string' && PATTERN.test(value.trim());
}

export function toUnits(value: Money | null | undefined): bigint {
  if (value === null || value === undefined || value === '') return 0n;
  const m = PATTERN.exec(String(value).trim());
  if (!m) throw new RangeError(`Not a decimal amount: ${value}`);
  const units = BigInt(m[2]!) * SCALE + BigInt((m[3] ?? '').padEnd(4, '0'));
  return m[1] ? -units : units;
}

export function fromUnits(units: bigint): Money {
  const neg = units < 0n;
  const abs = neg ? -units : units;
  return `${neg ? '-' : ''}${abs / SCALE}.${String(abs % SCALE).padStart(4, '0')}`;
}

/** a * b / c, rounded half away from zero. */
export function mulDiv(a: bigint, b: bigint, c: bigint): bigint {
  const n = a * b;
  const neg = n < 0n !== c < 0n;
  const an = n < 0n ? -n : n;
  const ac = c < 0n ? -c : c;
  const q = (an * 2n + ac) / (ac * 2n);
  return neg ? -q : q;
}

/** Round to the currency's minor unit. */
export function roundUnits(units: bigint, currency: string): bigint {
  const step = 10n ** BigInt(4 - currencyDecimals(currency));
  return mulDiv(units, 1n, step) * step;
}

export function addMoney(...values: Array<Money | null | undefined>): Money {
  return fromUnits(values.reduce((sum, v) => sum + toUnits(v), 0n));
}

export function subMoney(a: Money, b: Money): Money {
  return fromUnits(toUnits(a) - toUnits(b));
}

export function compareMoney(a: Money, b: Money): number {
  const d = toUnits(a) - toUnits(b);
  return d === 0n ? 0 : d > 0n ? 1 : -1;
}

/** `price` less `pct` percent, kept at four decimals. */
export function applyDiscountPct(price: Money, pct: string): Money {
  return fromUnits(mulDiv(toUnits(price), 100n * SCALE - toUnits(pct), 100n * SCALE));
}

/** "1234.5000" -> "1,234.50": minor units at least, extra digits only when used. */
export function formatAmount(value: Money | null | undefined, currency: string): string {
  const units = toUnits(value);
  const [int, frac] = fromUnits(units < 0n ? -units : units).split('.') as [string, string];
  const digits = frac.replace(/0+$/, '').padEnd(currencyDecimals(currency), '0');
  return `${units < 0n ? '-' : ''}${int.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${digits ? `.${digits}` : ''}`;
}

export function formatMoney(value: Money | null | undefined, currency: string): string {
  return `${currency} ${formatAmount(value, currency)}`;
}

export interface TotalsLineInput {
  qty: number;
  unitPrice: Money;
  /** Amount taken off the whole line. */
  discount?: Money | null;
  /** Percent, e.g. "13.000". */
  taxRate?: string | null;
}

export interface TotalsInput {
  currency: string;
  /** true: line prices already contain tax. */
  taxInclusive: boolean;
  lines: TotalsLineInput[];
  discount?: Money | null;
  freight?: Money | null;
  duty?: Money | null;
  /** Sample fee already paid, taken off the final total. */
  credit?: Money | null;
}

export interface Totals {
  lines: Array<{ amount: Money; tax: Money }>;
  subtotal: Money;
  discount: Money;
  tax: Money;
  freight: Money;
  duty: Money;
  /** Present only when a sample fee is credited. */
  credit?: Money;
  total: Money;
}

/**
 * The one place document amounts are computed; quotation, proforma and
 * commercial invoice all carry its result. The order discount is spread over
 * the lines pro rata so tax is taken on the discounted amount. Freight and
 * duty are entered by the merchant and carry no tax.
 */
export function computeTotals(input: TotalsInput): Totals {
  const { currency, taxInclusive } = input;
  const round = (u: bigint) => roundUnits(u, currency);
  const amounts = input.lines.map((l, i) => {
    if (!Number.isInteger(l.qty) || l.qty <= 0) throw new RangeError(`Line ${i + 1}: quantity must be a positive integer`);
    const amount = round(BigInt(l.qty) * toUnits(l.unitPrice) - toUnits(l.discount));
    if (amount < 0n) throw new RangeError(`Line ${i + 1}: discount exceeds the line amount`);
    return amount;
  });
  const subtotal = amounts.reduce((a, b) => a + b, 0n);
  const discount = round(toUnits(input.discount));
  const freight = round(toUnits(input.freight));
  const duty = round(toUnits(input.duty));
  const credit = round(toUnits(input.credit));
  if (discount < 0n || freight < 0n || duty < 0n || credit < 0n) throw new RangeError('Discount, freight, duty and sample credit cannot be negative');
  if (discount > subtotal) throw new RangeError('Order discount exceeds the subtotal');

  let running = 0n;
  let allocated = 0n;
  const taxes = input.lines.map((l, i) => {
    running += amounts[i]!;
    const upTo = subtotal === 0n ? 0n : round(mulDiv(discount, running, subtotal));
    const net = amounts[i]! - (upTo - allocated);
    allocated = upTo;
    const rate = toUnits(l.taxRate);
    if (rate < 0n) throw new RangeError(`Line ${i + 1}: tax rate cannot be negative`);
    return round(mulDiv(net, rate, 100n * SCALE + (taxInclusive ? rate : 0n)));
  });
  const tax = taxes.reduce((a, b) => a + b, 0n);
  const total = subtotal - discount + (taxInclusive ? 0n : tax) + freight + duty - credit;
  if (total < 0n) throw new RangeError('The sample credit exceeds the total');
  if (total > MAX_UNITS) throw new RangeError('Total is too large');
  return {
    lines: amounts.map((a, i) => ({ amount: fromUnits(a), tax: fromUnits(taxes[i]!) })),
    subtotal: fromUnits(subtotal),
    discount: fromUnits(discount),
    tax: fromUnits(tax),
    freight: fromUnits(freight),
    duty: fromUnits(duty),
    ...(credit ? { credit: fromUnits(credit) } : {}),
    total: fromUnits(total),
  };
}

export type TermKind = 'percent' | 'amount' | 'balance';

export interface TermInput {
  label: string;
  kind: TermKind;
  /** Percent or amount; ignored for `balance`. */
  value?: string | null;
  dueDate?: string | null;
}

/** Turn a deposit/balance plan into amounts that add up to exactly `total`. */
export function splitTerms(total: Money, currency: string, terms: TermInput[]): Money[] {
  if (!terms.length) throw new RangeError('At least one payment term is required');
  if (terms.filter((t) => t.kind === 'balance').length > 1) throw new RangeError('Only one payment term can be the remainder');
  const totalUnits = toUnits(total);
  const units = terms.map((t) =>
    t.kind === 'balance'
      ? 0n
      : t.kind === 'percent'
        ? roundUnits(mulDiv(totalUnits, toUnits(t.value), 100n * SCALE), currency)
        : roundUnits(toUnits(t.value), currency),
  );
  const rest = totalUnits - units.reduce((a, b) => a + b, 0n);
  const balance = terms.findIndex((t) => t.kind === 'balance');
  const allPercent =
    terms.every((t) => t.kind === 'percent') && terms.reduce((s, t) => s + toUnits(t.value), 0n) === 100n * SCALE;
  if (balance >= 0) units[balance] = rest;
  else if (allPercent) units[units.length - 1]! += rest; // rounding remainder
  else if (rest !== 0n) throw new RangeError('Payment terms do not add up to the invoice total');
  if (units.some((u) => u <= 0n)) throw new RangeError('Every payment term must be greater than zero');
  return units.map(fromUnits);
}
