// Looks up each medicine in NAFDAC's Greenbook by its NAFDAC number.
//   node scripts/greenbook.ts           refresh data/greenbook-snapshot.json
//   node scripts/greenbook.ts --check   compare the live register with the snapshot
// One request at a time, with a pause: it is a public service, not our API.
import { readFileSync, writeFileSync } from 'node:fs';

const REGISTER = 'https://greenbook.nafdac.gov.ng/';
const SNAPSHOT = new URL('../data/greenbook-snapshot.json', import.meta.url);
const CATEGORY: Record<number, string> = { 2: 'Over-the-counter (OTC)' };

interface Row {
  product_id: number; product_name: string; NAFDAC: string; marketing_category_id: number;
  status: string; approval_date: string; expiry_date: string; strength: string; smpc: string | null;
  ingredient_name: string; form_name: string; composition: string;
}

export async function lookup(nafdacNumber: string): Promise<Row[]> {
  const query = new URLSearchParams({
    draw: '1', start: '0', length: '20',
    'columns[0][data]': 'NAFDAC', 'columns[0][name]': 'NAFDAC',
    'columns[0][searchable]': 'true', 'columns[0][search][value]': nafdacNumber,
  });
  const res = await fetch(`${REGISTER}?${query}`, {
    headers: { 'X-Requested-With': 'XMLHttpRequest' }, signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Greenbook answered ${res.status}`);
  const body = (await res.json()) as { data: Row[] };
  // The register matches part of a number, so keep exact matches only.
  return body.data.filter((r) => r.NAFDAC.trim() === nafdacNumber);
}

const { medicines } = JSON.parse(readFileSync(new URL('../data/medicines.json', import.meta.url), 'utf8')) as {
  medicines: { id: string; source: { productId: number; nafdacNumber: string } }[];
};

const products = [];
for (const m of medicines) {
  const row = (await lookup(m.source.nafdacNumber)).find((r) => r.product_id === m.source.productId);
  if (!row) throw new Error(`${m.id}: ${m.source.nafdacNumber} is not in the register`);
  products.push({
    medicineId: m.id, productId: row.product_id, productName: row.product_name.replace(/[#*_]/g, '').trim(),
    nafdacNumber: row.NAFDAC.trim(), marketingCategoryId: row.marketing_category_id,
    marketingCategory: CATEGORY[row.marketing_category_id] ?? 'not OTC', status: row.status,
    approvalDate: row.approval_date, expiryDate: row.expiry_date, ingredient: row.ingredient_name,
    form: row.form_name, strength: row.strength, labelDocument: row.smpc,
  });
  await new Promise((r) => setTimeout(r, 1000));
}

if (process.argv.includes('--check')) {
  const saved = JSON.parse(readFileSync(SNAPSHOT, 'utf8')) as { products: typeof products };
  let changed = 0;
  for (const now of products) {
    const then = saved.products.find((p) => p.medicineId === now.medicineId);
    const same = JSON.stringify(then) === JSON.stringify(now);
    if (!same) changed += 1;
    console.log(`${same ? 'same   ' : 'CHANGED'} ${now.nafdacNumber.padEnd(12)} ${now.status.padEnd(16)} ${now.marketingCategory}  ${now.productName}`);
  }
  process.exitCode = changed ? 1 : 0;
} else {
  writeFileSync(SNAPSHOT, `${JSON.stringify({
    source: REGISTER, publisher: 'National Agency for Food and Drug Administration and Control (NAFDAC)',
    retrieved: new Date().toISOString().slice(0, 10), products,
  }, null, 2)}\n`);
  console.log(`Saved ${products.length} products`);
}
