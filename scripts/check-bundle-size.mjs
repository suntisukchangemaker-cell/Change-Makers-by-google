// Bundle size budget check. Run after `npm run build` (npm run check:sizes).
// Fails with exit code 1 when a chunk exceeds its gzip budget so the
// first-load payload cannot silently creep back up.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';

const BUDGETS_KB = [
  { pattern: /^index-.*\.js$/, label: 'index (app first load)', limitKb: 110 },
  { pattern: /^vendor-firebase-.*\.js$/, label: 'vendor-firebase', limitKb: 185 },
  { pattern: /^vendor-qr-.*\.js$/, label: 'vendor-qr (lazy)', limitKb: 70 },
];

const assetsDir = join(process.cwd(), 'dist', 'assets');
let failed = false;

for (const budget of BUDGETS_KB) {
  const file = readdirSync(assetsDir).find((name) => budget.pattern.test(name));
  if (!file) {
    console.error(`MISSING  ${budget.label}: no chunk matching ${budget.pattern}`);
    failed = true;
    continue;
  }
  const raw = readFileSync(join(assetsDir, file));
  const gzipKb = gzipSync(raw).length / 1024;
  const status = gzipKb <= budget.limitKb ? 'OK' : 'OVER BUDGET';
  if (status !== 'OK') failed = true;
  console.log(
    `${status.padEnd(10)} ${budget.label.padEnd(24)} ${gzipKb.toFixed(1).padStart(7)} KB gzip (budget ${budget.limitKb} KB)  ${file} (${(statSync(join(assetsDir, file)).size / 1024).toFixed(0)} KB raw)`,
  );
}

if (failed) {
  console.error('\nBundle size budget exceeded. Reduce the chunk or raise the budget deliberately in scripts/check-bundle-size.mjs.');
  process.exit(1);
}
console.log('\nAll bundle budgets OK.');
