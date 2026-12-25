import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calcPlanSummary, isInstallmentOverdue } from '../src/lib/installmentPlans';
import { InstallmentPlan } from '../src/types/erp';

const plan: InstallmentPlan = {
  id: 'p1', planNumber: 'INS-1', customerId: 'c1', customerName: 'عميل',
  totalAmount: 1300, downPayment: 100, months: 3, startDate: '2026-12-01',
  notes: '', createdAt: '',
  installments: [
    { id: 'e1', index: 1, dueDate: '2027-01-01', amount: 400, paid: true, paidDate: '2026-12-20' },
    { id: 'e2', index: 2, dueDate: '2027-02-01', amount: 400, paid: false },
    { id: 'e3', index: 3, dueDate: '2027-03-01', amount: 400, paid: false },
  ],
};

test('summary counts paid and sums paid/remaining', () => {
  assert.deepEqual(calcPlanSummary(plan), { paidCount: 1, paidVal: 400, remainingVal: 800 });
});
test('summary of fully paid and empty plans', () => {
  const done = { ...plan, installments: plan.installments.map((e) => ({ ...e, paid: true })) };
  assert.deepEqual(calcPlanSummary(done), { paidCount: 3, paidVal: 1200, remainingVal: 0 });
  assert.deepEqual(calcPlanSummary({ ...plan, installments: [] }), {
    paidCount: 0, paidVal: 0, remainingVal: 0,
  });
});
test('overdue only when unpaid and due before today', () => {
  const e = plan.installments[1];
  assert.equal(isInstallmentOverdue(e, '2027-02-02'), true);
  assert.equal(isInstallmentOverdue(e, '2027-02-01'), false);
  assert.equal(isInstallmentOverdue(e, '2027-01-15'), false);
  assert.equal(isInstallmentOverdue(plan.installments[0], '2027-06-01'), false);
});
