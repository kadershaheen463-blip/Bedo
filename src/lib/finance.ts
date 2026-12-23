import { InstallmentEntry } from '../types/erp';

/** Round to 2 decimal places (piasters), matching the app's money handling. */
export function roundMoney(amount: number): number {
  return Math.round(amount * 100) / 100;
}

/**
 * Split a financed amount into `count` monthly installment amounts.
 * Every installment is the rounded monthly share, and the last one absorbs
 * the rounding remainder so the amounts always sum back to `financed`.
 */
export function buildInstallmentAmounts(financed: number, count: number): number[] {
  const monthly = roundMoney(financed / count);
  return Array.from({ length: count }, (_, idx) =>
    idx === count - 1 ? roundMoney(financed - monthly * (count - 1)) : monthly
  );
}

/**
 * Build installment entries starting one month after `startDate`.
 * `makeId` is injected so this stays pure and testable.
 */
export function buildInstallmentEntries(
  financed: number,
  count: number,
  startDate: string,
  makeId: () => string
): InstallmentEntry[] {
  const amounts = buildInstallmentAmounts(financed, count);
  return amounts.map((amount, idx) => {
    const d = new Date(startDate);
    d.setMonth(d.getMonth() + idx + 1);
    return {
      id: makeId(),
      index: idx + 1,
      dueDate: d.toISOString().slice(0, 10),
      amount,
      paid: false,
    };
  });
}
