import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript';

const root = join(__dirname, '../../..');
const load = <T>(file: string): T => {
  const js = transpileModule(readFileSync(join(root, 'apps/admin/src', file), 'utf8'), { compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  new Function('exports', js)(exports);
  return exports as T;
};
const admin = load<{ translate(m: string): string | undefined; errorText(m: string): string }>('errors.ts');

test('every error text of the API has a Chinese translation in the admin', () => {
  const src = join(root, 'apps/api/src');
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts') && !/^(cli|db)\//.test(f)).map((f) => join(src, f));
  const missing: string[] = [];
  let found = 0;
  for (const file of [...files, join(root, 'packages/shared/src/money.ts')]) {
    const code = readFileSync(file, 'utf8');
    // Texts of exceptions, and of the checks on request fields.
    for (const m of code.matchAll(/(?:new (?:\w+Exception|RangeError)\(\s*(?:\{\s*message:\s*)?|\b(?:refine|regex|min)\([^\n]*?, )(`(?:[^`\\]|\\.)*`|'(?:[^'\\]|\\.)+')/g)) {
      const text = m[1]!.slice(1, -1).replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, '1').replace(/\\'/g, "'");
      found++;
      if (!admin.translate(text)) missing.push(`${file.slice(root.length + 1)}: ${text}`);
    }
  }
  assert.ok(found > 100, `only ${found} texts found; the search no longer fits the code`);
  assert.deepEqual(missing, []);
});

test('field errors name the row and the field', () => {
  assert.equal(admin.errorText('lines.1.qty: Too small: expected number to be >0; validUntil: must be YYYY-MM-DD'), '第 2 行 数量：必须大于 0；有效期：日期格式应为 YYYY-MM-DD');
  assert.equal(admin.errorText('email: Invalid email address'), '邮箱：邮箱格式不正确');
  assert.equal(admin.errorText('This quotation is declined and can no longer be answered'), '此报价单已拒绝，不能再答复');
  assert.equal(admin.errorText('Something new'), 'Something new', 'unknown texts stay readable');
});

test('every text of the admin is in the English dictionary', () => {
  const { EN } = load<{ EN: Record<string, string> }>('en.ts');
  const src = join(root, 'apps/admin/src');
  // Errors arrive in English; content.ts holds texts for buyers.
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => /\.(vue|ts)$/.test(f) && !['errors.ts', 'en.ts', 'content.ts'].includes(f));
  const used = new Set<string>();
  const problems: string[] = [];
  for (const file of files) {
    const code = readFileSync(join(src, file), 'utf8').replaceAll('&quot;', '"');
    const rest = code.replace(/\btr\(\s*'((?:[^'\\]|\\.)*)'/g, (_, raw: string) => {
      const text = raw.replace(/\\n/g, '\n').replace(/\\(.)/g, '$1');
      used.add(text);
      if (!EN[text]) problems.push(`${file}: no English for ${text}`);
      return '';
    });
    // The language switch names the other language in its own words.
    for (const line of rest.replaceAll("'中文'", '').split('\n')) if (/[\u4e00-\u9fff]/.test(line)) problems.push(`${file}: not translatable: ${line.trim().slice(0, 100)}`);
  }
  assert.deepEqual(problems, []);
  assert.deepEqual(Object.keys(EN).filter((k) => !used.has(k)), [], 'texts that are no longer used');
  const marks = (s: string) => [...new Set(s.match(/\{\d\}/g))].sort();
  for (const [zh, en] of Object.entries(EN)) assert.deepEqual(marks(en), marks(zh), zh);
  assert.ok(used.size > 600);
});

test('the admin keeps to one English word per thing', () => {
  const { EN } = load<{ EN: Record<string, string> }>('en.ts');
  // The list of words is at the top of en.ts.
  const avoid = /\b(buyers?|shop|revision|two-step|confirmed|(?<!to )quote|partly|(incl|excl)\. tax)\b/i;
  assert.deepEqual(Object.values(EN).filter((text) => avoid.test(text)), []);
  const api = readFileSync(join(root, 'apps/admin/src/errors.ts'), 'utf8').match(/^ {2}'(?:[^'\\]|\\.)*'(?=:)/gm)!;
  assert.deepEqual(api.filter((text) => avoid.test(text)), [], 'error texts of the API');
});
