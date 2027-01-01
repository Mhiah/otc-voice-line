import { readFileSync } from 'node:fs';
import { describe, expect, test } from '../harness.ts';
import { CLINICALLY_REVIEWED, MEDICINES } from '../../src/safety/engine.ts';

const load = (name: string) => JSON.parse(readFileSync(new URL(`../../data/${name}`, import.meta.url), 'utf8'));
const snapshot = load('greenbook-snapshot.json') as {
  products: { medicineId: string; nafdacNumber: string; marketingCategoryId: number; ingredient: string; status: string; labelDocument: string | null }[];
};
const rejected = load('medicines.json').rejectedLabels as { nafdacNumber: string }[];

// Written by hand, not read from the data file.
const ALLOWED_INGREDIENTS = ['paracetamol', 'ibuprofen', 'loratadine', 'oral rehydration salts', 'sodium alginate; sodium bicarbonate; calcium carbonate'];

describe.each(MEDICINES.map((m) => [m.id, m] as const))('%s', (_id, medicine) => {
  const product = snapshot.products.find((p) => p.medicineId === medicine.id);

  test('is over-the-counter in the NAFDAC register', () => {
    expect(product?.nafdacNumber).toBe(medicine.source.nafdacNumber);
    expect(product?.marketingCategoryId).toBe(2);
    expect(['Active', 'Ongoing Renewal']).toContain(product?.status);
  });
  test('has a label document and an expected ingredient', () => {
    expect(product?.labelDocument).toMatch(/^https:\/\/admin\.greenbook\.nafdac\.gov\.ng\/.+\.pdf$/i);
    expect(ALLOWED_INGREDIENTS).toContain(product?.ingredient.toLowerCase());
  });
  test('age bands do not overlap', () => {
    const bands = [...medicine.doses].sort((a, b) => a.minAge - b.minAge);
    bands.forEach((b, i) => {
      expect(b.maxAgeExclusive).toBeGreaterThan(b.minAge);
      if (i > 0) expect(b.minAge).toBeGreaterThanOrEqual(bands[i - 1]!.maxAgeExclusive);
    });
  });
  test('the stated dose never breaks its own daily limit', () => {
    for (const d of medicine.doses) {
      expect(d.amountMin).toBeLessThanOrEqual(d.amountMax);
      if (d.maxPer24h !== null && d.timesPerDay !== null) {
        expect(d.amountMax * d.timesPerDay).toBeLessThanOrEqual(d.maxPer24h);
      }
    }
  });
});

test('labels that failed the cross-check are not used', () => {
  for (const r of rejected) expect(MEDICINES.map((m) => m.source.nafdacNumber)).not.toContain(r.nafdacNumber);
});

test('the rehydration sachet is always mixed in 1 litre', () => {
  const ors = MEDICINES.find((m) => m.id === 'ors-1-litre')!;
  expect(ors.warning.en).toContain('1 full litre');
  expect(ors.warning.pcm).toContain('1 full litre');
  expect(JSON.stringify(ors)).not.toMatch(/200 ?ml/i);
});

test('the data says plainly that no clinician has reviewed it', () => {
  // Change this only when a named pharmacist or doctor has signed the rules off.
  expect(CLINICALLY_REVIEWED).toBe(false);
});
