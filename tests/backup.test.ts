import assert from 'node:assert/strict';
import test from 'node:test';
import { createBackup, parseBackup } from '../src/lib/backup.ts';
import type { ErpDatabase } from '../src/types/erp.ts';

const fallback = {
  settings: { companyName: 'fallback' },
  users: [{ id: 'u1' }],
  treasuryAccounts: [{ id: 't1' }],
  warehouses: [{ id: 'w1' }],
  items: [], accounts: [], invoices: [], vouchers: [], warehouseOps: [], installmentPlans: [],
} as unknown as ErpDatabase;

const db = {
  ...fallback,
  items: [{ id: 'i1' }, { id: 'i2' }],
  accounts: [{ id: 'a1' }],
  invoices: [{ id: 'inv1' }],
  vouchers: [{ id: 'v1' }],
} as unknown as ErpDatabase;

test('round-trips a versioned backup with summary', () => {
  const r = parseBackup(JSON.stringify(createBackup(db, '2026-12-26T00:00:00Z')), fallback);
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.legacy, false);
    assert.equal(r.exportedAt, '2026-12-26T00:00:00Z');
    assert.deepEqual(r.summary, { items: 2, accounts: 1, invoices: 1, vouchers: 1, installmentPlans: 0 });
  }
});

test('accepts legacy raw database backups', () => {
  const r = parseBackup(JSON.stringify(db), fallback);
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(r.legacy, true);
});

test('rejects foreign, unsupported and malformed files', () => {
  assert.equal(parseBackup('not json', fallback).ok, false);
  assert.equal(parseBackup(JSON.stringify({ app: 'other', version: 1, database: db }), fallback).ok, false);
  assert.equal(parseBackup(JSON.stringify({ app: 'saqr-erp', version: 99, database: db }), fallback).ok, false);
  assert.equal(parseBackup(JSON.stringify({ items: {} }), fallback).ok, false);
});

test('rejects duplicate ids and records without ids', () => {
  const dup = { ...db, items: [{ id: 'i1' }, { id: 'i1' }] };
  assert.equal(parseBackup(JSON.stringify(dup), fallback).ok, false);
  const noId = { ...db, accounts: [{ name: 'x' }] };
  assert.equal(parseBackup(JSON.stringify(noId), fallback).ok, false);
});

test('empty optional collections fall back safely', () => {
  const r = parseBackup(JSON.stringify({ items: [], accounts: [], invoices: [] }), fallback);
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(r.db.users[0].id, 'u1');
});
