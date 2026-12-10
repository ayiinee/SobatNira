import { expect, test } from 'vitest';
import { toCsv } from './csv';

test('toCsv escapes separators and neutralises formulas', () => {
  const csv = toCsv([{ a: 'x,y', b: 'say "hi"', c: '=SUM(A1)', d: null, e: 'baris\nbaru' }],
    ['a', 'b', 'c', 'd', 'e'].map((k) => ({ header: k, value: (r: any) => r[k] })));
  expect(csv).toBe('a,b,c,d,e\r\n"x,y","say ""hi""",\'=SUM(A1),,"baris\nbaru"');
});
