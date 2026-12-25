import { InstallmentEntry, InstallmentPlan } from '../types/erp';

/** ملخص خطة تقسيط: عدد المدفوع وقيمته والمتبقي، بنفس حساب شاشة الأقساط. */
export function calcPlanSummary(plan: InstallmentPlan) {
  const paidCount = plan.installments.filter((e) => e.paid).length;
  const paidVal = plan.installments
    .filter((e) => e.paid)
    .reduce((s, e) => s + e.amount, 0);
  const remainingVal = plan.installments
    .filter((e) => !e.paid)
    .reduce((s, e) => s + e.amount, 0);
  return { paidCount, paidVal, remainingVal };
}

/** القسط متأخر إذا لم يُدفع وتاريخ استحقاقه قبل اليوم. */
export function isInstallmentOverdue(entry: InstallmentEntry, todayStr: string): boolean {
  return !entry.paid && entry.dueDate < todayStr;
}
