import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCsvContent } from '../src/store/erpStore';

test('buildCsvContent writes BOM, headers and rows', () => {
  assert.equal(buildCsvContent(['الاسم', 'السعر'], [['صنف', 100]]), '\uFEFFالاسم,السعر\nصنف,100');
});

test('buildCsvContent quotes commas, quotes and newlines', () => {
  assert.equal(
    buildCsvContent(['a'], [['x,y'], ['say "hi"'], ['line1\nline2'], ['line1\rline2']]),
    '\uFEFFa\n"x,y"\n"say ""hi"""\n"line1\nline2"\n"line1\rline2"'
  );
});

test('buildCsvContent neutralizes spreadsheet formula injection in text', () => {
  const csv = buildCsvContent(['v'], [['=SUM(A1:A2)'], ['+cmd'], ['-cmd'], ['@cmd'], ['  =cmd']]);
  assert.equal(csv, "\uFEFFv\n'=SUM(A1:A2)\n'+cmd\n'-cmd\n'@cmd\n'  =cmd");
});

test('buildCsvContent keeps numeric cells numeric, including negatives', () => {
  assert.equal(buildCsvContent(['v'], [[-250.5], [0], [1000]]), '\uFEFFv\n-250.5\n0\n1000');
});
