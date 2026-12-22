/** RFC 4180 with the separators Excel uses (comma, semicolon, tab). Returns rows with their line in the file. */
export function parseCsv(input: string): Array<{ line: number; cells: string[] }> {
  const text = input.replace(/^\uFEFF/, '');
  const head = text.slice(0, text.search(/[\r\n]|$/));
  const separator = [',', ';', '\t'].reduce((a, b) => (head.split(b).length > head.split(a).length ? b : a));
  const rows: Array<{ line: number; cells: string[] }> = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let start = 1;
  const endRow = () => {
    cells.push(cell);
    if (cells.some((c) => c.trim())) rows.push({ line: start, cells: cells.map((c) => c.trim()) });
    cells = [];
    cell = '';
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '\n') line++;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (c === '"' && !cell.trim()) {
      quoted = true;
      cell = '';
    } else if (c === separator) {
      cells.push(cell);
      cell = '';
    } else if (c === '\n') {
      endRow();
      start = line;
    } else if (c !== '\r') cell += c;
  }
  if (quoted) throw new RangeError(`Line ${start}: a quoted cell is not closed`);
  endRow();
  return rows;
}

/** With a byte order mark, so Excel reads it as UTF-8. */
export const toCsv = (rows: Array<Array<string | number | null>>): string =>
  `\uFEFF${rows.map((r) => r.map((v) => (/[",;\t\r\n]/.test(String(v ?? '')) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? ''))).join(',')).join('\r\n')}\r\n`;

/** Column titles -> field names; reports what it does not know, so a typo is not silently ignored. */
export function readTable<K extends string>(csv: string, titles: Record<K, string[]>, extra?: (title: string) => string | null) {
  const [head, ...rows] = parseCsv(csv);
  if (!head) throw new RangeError('The file is empty');
  if (rows.length > 5000) throw new RangeError('At most 5000 rows per file');
  const key = (s: string) => s.toLowerCase().replace(/[\s_*]+/g, '');
  const unknown: string[] = [];
  const columns = head.cells.map((title) => {
    const found = (Object.keys(titles) as K[]).find((k) => key(k) === key(title) || titles[k].some((t) => key(t) === key(title)));
    const name = found ?? extra?.(title) ?? null;
    if (!name && title) unknown.push(title);
    return name;
  });
  const twice = columns.find((c, i) => c && columns.indexOf(c) !== i);
  if (twice) throw new RangeError(`The column "${twice}" appears twice`);
  if (unknown.length) throw new RangeError(`Unknown columns: ${unknown.join(', ')}`);
  return {
    has: (k: K) => columns.includes(k),
    rows: rows.map(({ line, cells }) => ({ line, values: Object.fromEntries(columns.flatMap((c, i) => (c && cells[i] ? [[c, cells[i]!]] : []))) as Record<K, string | undefined> & Record<string, string | undefined> })),
  };
}
