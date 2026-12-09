import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { MockGuideFixtureSchema } from '@/lib/guide-schema';

const dir = path.resolve(__dirname, '../mock-guides');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));

describe('mock guide fixtures', () => {
  it('has fixtures', () => expect(files.length).toBeGreaterThan(0));
  for (const f of files) {
    it(`${f} validates against MockGuideFixtureSchema`, () => {
      const data = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      const parsed = MockGuideFixtureSchema.parse(data);
      for (const lec of parsed.lectures) {
        expect(lec.objectives.length).toBeGreaterThan(0);
        for (const t of [...lec.keyTables, ...(parsed.cover ? [parsed.cover.table] : [])]) {
          for (const row of t.rows) expect(row.length).toBe(t.columns.length);
        }
        for (const q of lec.mcqs) {
          expect(q.distractors.length).toBe(3);
          expect(q.distractors.map((d) => d.toLowerCase())).not.toContain(q.correct.toLowerCase());
        }
      }
    });
  }
});
