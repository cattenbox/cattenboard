import 'dotenv/config';
import { defaultAttributionService } from '../server/lib/attribution';

const rawDays = Number(process.argv[2] ?? process.env.ATTRIBUTION_DAYS ?? '30');
const days = Number.isFinite(rawDays) && rawDays > 0 ? Math.floor(rawDays) : 30;

const report = await defaultAttributionService.getSummary(days);

console.log(`\nCattenbox Channel Attribution & Activation Funnel (last ${report.windowDays} days)`);
console.log(`Generated at: ${report.generatedAt}\n`);

const headers = [
  'Channel (ref)',
  'Visits',
  'Unique',
  'Signups',
  'Conv %',
  '1st Board',
  '1st AI',
  '24h Activ',
  '1st Collab',
  'API Token',
];

const rows = [
  ...report.channels.map((c) => [
    c.ref,
    String(c.visits),
    String(c.uniqueVisitors),
    String(c.signups),
    `${c.signupConversionRate.toFixed(1)}%`,
    String(c.firstBoard),
    String(c.firstAi),
    String(c.activated24h),
    String(c.firstCollab),
    String(c.firstApiToken),
  ]),
  [
    'TOTAL',
    String(report.totals.visits),
    String(report.totals.uniqueVisitors),
    String(report.totals.signups),
    `${report.totals.signupConversionRate.toFixed(1)}%`,
    String(report.totals.firstBoard),
    String(report.totals.firstAi),
    String(report.totals.activated24h),
    String(report.totals.firstCollab),
    String(report.totals.firstApiToken),
  ],
];

const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i]!.length)));
const fmt = (cols: string[]) =>
  cols.map((val, i) => (i === 0 ? val.padEnd(widths[i]!) : val.padStart(widths[i]!))).join('  ');

console.log(fmt(headers));
console.log(widths.map((w) => '-'.repeat(w)).join('  '));
for (const row of rows) {
  if (row[0] === 'TOTAL') {
    console.log(widths.map((w) => '-'.repeat(w)).join('  '));
  }
  console.log(fmt(row));
}
console.log('');
process.exit(0);
