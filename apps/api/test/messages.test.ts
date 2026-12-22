import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript';

const root = join(__dirname, '../../..');
const admin: { translate(m: string): string | undefined; errorText(m: string): string } = (() => {
  const js = transpileModule(readFileSync(join(root, 'apps/admin/src/errors.ts'), 'utf8'), { compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  new Function('exports', js)(exports);
  return exports as never;
})();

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
