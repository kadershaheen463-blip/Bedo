import { Fragment, useMemo, useState } from 'react';
import { Banknote, CheckCircle2, Edit3, FileText, Package, Plus, Printer, Receipt, Search, ShieldAlert, Trash2, Users, X } from 'lucide-react';
import { formatMoney, getNextDocNumber, getSearchMatchRank, normalizeSearchText, todayISO, uid } from '../store/erpStore';
import { Account, AccountType, ErpDatabase, TreasuryVoucher, WorkspaceTabType } from '../types/erp';
import { calcAccountStatement, calcAccountTotals } from '../lib/accounts';
import { remainingAsDiscount, round2 } from '../lib/settlement';
import { VoucherEditModal } from './VoucherEditModal';

interface AccountsViewProps {
  db: ErpDatabase;
  onUpdateDb: (updater: (prev: ErpDatabase) => ErpDatabase) => void;
  onOpenTab: (type: WorkspaceTabType, title: string) => void;
}

export function AccountsView({ db, onUpdateDb, onOpenTab }: AccountsViewProps) {
  const [filterType, setFilterType] = useState<'all' | AccountType>('all');
  const [search, setSearch] = useState('');
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<Account | null>(null);
  const [statementAccountId, setStatementAccountId] = useState<string | null>(null);
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState<Account | null>(null);
  const [deleteErrorMsg, setDeleteErrorMsg] = useState('');
  const [settleAccount, setSettleAccount] = useState<Account | null>(null);
  const [settleAmount, setSettleAmount] = useState('');
  const [settleDiscount, setSettleDiscount] = useState('0');
  const [editVoucher, setEditVoucher] = useState<TreasuryVoucher | null>(null);
  const [refundAccount, setRefundAccount] = useState<Account | null>(null);
  const [refundAmount, setRefundAmount] = useState('');
  const [settleDate, setSettleDate] = useState(() => todayISO());
  const [settleTreasuryId, setSettleTreasuryId] = useState(
    () => db.treasuryAccounts[0]?.id || ''
  );
  const [settleNotes, setSettleNotes] = useState('');
  const [settleFeedback, setSettleFeedback] = useState('');
  const [stmtFromDate, setStmtFromDate] = useState('');
  const [stmtToDate, setStmtToDate] = useState('');
  const [showItemDetails, setShowItemDetails] = useState(true);
  const [stmtPrintMode, setStmtPrintMode] = useState<'a4' | 'thermal'>('a4');

  const statementAccount = useMemo(
    () => (statementAccountId ? db.accounts.find((a) => a.id === statementAccountId) || null : null),
    [statementAccountId, db.accounts]
  );

  const [name, setName] = useState('');
  const [type, setType] = useState<AccountType>('customer');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [openingBalance, setOpeningBalance] = useState('0');
  const [notes, setNotes] = useState('');

  const filteredAccounts = useMemo(() => {
    const q = normalizeSearchText(search);
    const byType = db.accounts.filter((acc) => filterType === 'all' || acc.type === filterType);
    if (!q) return byType;
    return byType
      .map((acc) => ({
        acc,
        rank: getSearchMatchRank(q, acc.name, [acc.phone, acc.address]),
      }))
      .filter((entry) => entry.rank !== -1)
      .sort((a, b) => a.rank - b.rank)
      .map((entry) => entry.acc);
  }, [db.accounts, filterType, search]);

  const totals = useMemo(() => calcAccountTotals(db.accounts), [db.accounts]);

  function openCreate(defaultType: AccountType = 'customer') {
    setEditingAccount(null);
    setName('');
    setType(defaultType);
    setPhone('');
    setAddress('');
    setOpeningBalance('0');
    setNotes('');
    setIsFormOpen(true);
  }

  function openEdit(acc: Account) {
    setEditingAccount(acc);
    setName(acc.name);
    setType(acc.type);
    setPhone(acc.phone);
    setAddress(acc.address);
    setOpeningBalance(String(acc.openingBalance));
    setNotes(acc.notes);
    setIsFormOpen(true);
  }

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    const openBal = Number(openingBalance) || 0;

    onUpdateDb((prev) => {
      if (editingAccount) {
        const diff = openBal - editingAccount.openingBalance;
        return {
          ...prev,
          accounts: prev.accounts.map((a) =>
            a.id === editingAccount.id
              ? {
                  ...a,
                  name: name.trim(),
                  type,
                  phone: phone.trim() || '-',
                  address: address.trim(),
                  openingBalance: openBal,
                  balance: a.balance + diff,
                  notes: notes.trim(),
                }
              : a
          ),
        };
      }
      const newAcc: Account = {
        id: uid('acc'),
        name: name.trim(),
        type,
        phone: phone.trim() || '-',
        address: address.trim(),
        openingBalance: openBal,
        balance: openBal,
        notes: notes.trim(),
        createdAt: new Date().toISOString().slice(0, 10),
      };
      return {
        ...prev,
        accounts: [newAcc, ...prev.accounts],
      };
    });
    setIsFormOpen(false);
  }

  function requestDeleteAccount(acc: Account) {
    if (acc.id === 'acc_cash_cust') return;
    const reasons: string[] = [];
    if (Math.abs(acc.balance) > 0.001) {
      reasons.push(`له رصيد حالي (${formatMoney(acc.balance, db.settings.currency)})`);
    }
    const invCount = db.invoices.filter((i) => i.accountId === acc.id).length;
    if (invCount > 0) {
      reasons.push(`مرتبط بعدد ${invCount} فاتورة/مستند`);
    }
    const vchCount = db.vouchers.filter((v) => v.accountId === acc.id).length;
    if (vchCount > 0) {
      reasons.push(`مرتبط بعدد ${vchCount} سند خزينة`);
    }
    const planCount = db.installmentPlans.filter((p) => p.customerId === acc.id).length;
    if (planCount > 0) {
      reasons.push(`مرتبط بعدد ${planCount} خطة تقسيط`);
    }
    if (reasons.length > 0) {
      setDeleteErrorMsg(`لا يمكن حذف حساب "${acc.name}" لأنه: ${reasons.join('، ')}.`);
      return;
    }
    setDeleteErrorMsg('');
    setConfirmDeleteAccount(acc);
  }

  function handleConfirmDelete() {
    if (!confirmDeleteAccount || confirmDeleteAccount.id === 'acc_cash_cust') return;
    const targetId = confirmDeleteAccount.id;
    onUpdateDb((prev) => ({
      ...prev,
      accounts: prev.accounts.filter((a) => a.id !== targetId),
    }));
    setConfirmDeleteAccount(null);
  }

  function openStatement(acc: Account) {
    setStmtFromDate('');
    setStmtToDate('');
    setShowItemDetails(true);
    setStmtPrintMode('a4');
    setStatementAccountId(acc.id);
  }

  function openSettle(acc: Account) {
    if (acc.balance <= 0.009) return;
    setSettleAccount(acc);
    setSettleAmount(String(Math.round(acc.balance * 100) / 100));
    setSettleDiscount('0');
    setSettleDate(todayISO());
    setSettleTreasuryId(db.treasuryAccounts[0]?.id || '');
    setSettleNotes(acc.type === 'customer' ? 'سداد حساب' : 'سداد مستحقات للمورد');
  }

  function handleConfirmSettle(e: React.FormEvent) {
    e.preventDefault();
    if (!settleAccount) return;
    const amt = Math.round((Number(settleAmount) || 0) * 100) / 100;
    const disc = Math.max(0, round2(Number(settleDiscount) || 0));
    if (amt < 0 || amt + disc <= 0) return;

    const target = settleAccount;
    const isCustomer = target.type === 'customer';
    const voucherType = isCustomer ? 'receipt' : 'payment';
    const trsAcc =
      db.treasuryAccounts.find((t) => t.id === settleTreasuryId) || db.treasuryAccounts[0];

    onUpdateDb((prev) => {
      const vchNum = getNextDocNumber(prev, isCustomer ? 'R' : 'E', 'voucher');
      const newVoucher: TreasuryVoucher = {
        id: uid('vch'),
        number: vchNum,
        type: voucherType,
        date: settleDate || todayISO(),
        amount: amt,
        settlementDiscount: disc,
        treasuryAccountId: trsAcc?.id,
        treasuryAccountName: trsAcc?.name,
        accountId: target.id,
        accountName: target.name,
        category: isCustomer ? 'تحصيل من عميل' : 'سداد لمورد',
        notes: settleNotes.trim() || (isCustomer ? `تحصيل من حساب ${target.name}` : `سداد لحساب ${target.name}`),
        createdAt: todayISO(),
      };
      return {
        ...prev,
        vouchers: [newVoucher, ...prev.vouchers],
        accounts: prev.accounts.map((a) =>
          a.id === target.id
            ? { ...a, balance: Math.round((a.balance - amt - disc) * 100) / 100 }
            : a
        ),
      };
    });

    setSettleAccount(null);
    setSettleFeedback(
      isCustomer
        ? `تم تحصيل ${formatMoney(amt, db.settings.currency)} من "${target.name}"${disc > 0 ? ` وخصم مسموح به ${formatMoney(disc, db.settings.currency)}` : ''} بنجاح.`
        : `تم سداد ${formatMoney(amt, db.settings.currency)} للمورد "${target.name}"${disc > 0 ? ` وخصم مكتسب ${formatMoney(disc, db.settings.currency)}` : ''} بنجاح.`
    );
    setTimeout(() => setSettleFeedback(''), 4000);
  }

  function handleConfirmRefund(e: React.FormEvent) {
    e.preventDefault();
    if (!refundAccount) return;
    const amt = round2(Number(refundAmount) || 0);
    if (amt <= 0) return;
    const target = refundAccount;
    const isCustomer = target.type === 'customer';
    const trsAcc = db.treasuryAccounts[0];
    onUpdateDb((prev) => {
      const vch: TreasuryVoucher = {
        id: uid('vch'),
        number: getNextDocNumber(prev, isCustomer ? 'E' : 'R', 'voucher'),
        type: isCustomer ? 'payment' : 'receipt',
        date: todayISO(),
        amount: amt,
        treasuryAccountId: trsAcc?.id,
        treasuryAccountName: trsAcc?.name,
        accountId: target.id,
        accountName: target.name,
        category: isCustomer ? 'رد مبلغ لعميل' : 'استرداد من مورد',
        notes: isCustomer ? `رد مبلغ للعميل ${target.name}` : `استرداد مبلغ من المورد ${target.name}`,
        createdAt: todayISO(),
      };
      return {
        ...prev,
        vouchers: [vch, ...prev.vouchers],
        accounts: prev.accounts.map((a) =>
          a.id === target.id ? { ...a, balance: round2(a.balance + amt) } : a
        ),
      };
    });
    setRefundAccount(null);
    setRefundAmount('');
  }

  function handleQuickPrintStatement(acc: Account, mode: 'a4' | 'thermal' = 'a4') {
    setStmtFromDate('');
    setStmtToDate('');
    setShowItemDetails(true);
    setStmtPrintMode(mode);
    setStatementAccountId(acc.id);
    setTimeout(() => window.print(), 120);
  }

  function handlePrintStatement(mode: 'a4' | 'thermal') {
    setStmtPrintMode(mode);
    setTimeout(() => window.print(), 80);
  }

  const statementData = useMemo(
    () => calcAccountStatement(statementAccount, db.invoices, db.vouchers, stmtFromDate, stmtToDate),
    [statementAccount, db.invoices, db.vouchers, stmtFromDate, stmtToDate]
  );

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-5 space-y-5">
      {/* Header */}
      <div className={`flex flex-wrap items-center justify-between gap-4 bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-4 ${statementAccount ? 'no-print' : ''}`}>
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white">
            حسابات العملاء والموردين
          </h2>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-zinc-400 mt-1">
            <span>مستحقات على العملاء:</span>
            <span className="font-mono-num font-semibold text-amber-700 dark:text-amber-400">
              {formatMoney(totals.customerReceivables, db.settings.currency)}
            </span>
            <span aria-hidden="true">·</span>
            <span>مستحقات للموردين:</span>
            <span className="font-mono-num font-semibold text-rose-700 dark:text-rose-400">
              {formatMoney(totals.supplierPayables, db.settings.currency)}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onOpenTab('voucher_receipt', 'سند قبض')}
            className="px-3.5 py-2 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-800 dark:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/5 whitespace-nowrap cursor-pointer"
          >
            سند قبض
          </button>
          <button
            type="button"
            onClick={() => onOpenTab('voucher_payment', 'سند صرف')}
            className="px-3.5 py-2 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-800 dark:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/5 whitespace-nowrap cursor-pointer"
          >
            سند صرف
          </button>
          <button
            type="button"
            onClick={() => openCreate('customer')}
            className="px-4 py-2 text-xs font-semibold bg-[#C9A227] hover:bg-[#A16207] text-slate-950 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            إضافة حساب جديد
          </button>
        </div>
      </div>

      {settleFeedback && (
        <div className="flex items-center justify-between gap-3 bg-emerald-500/15 border border-emerald-500/35 px-4 py-2.5 text-xs font-bold text-emerald-800 dark:text-emerald-300 no-print">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-[#1E3A8A]" />
            <span>{settleFeedback}</span>
          </div>
          <button
            type="button"
            onClick={() => setSettleFeedback('')}
            className="p-0.5 hover:opacity-75 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {deleteErrorMsg && (
        <div className="flex items-center justify-between gap-3 bg-rose-500/10 border border-rose-500/30 px-4 py-2.5 text-xs font-semibold text-rose-800 dark:text-rose-300 no-print">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <span>{deleteErrorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setDeleteErrorMsg('')}
            className="p-0.5 hover:opacity-75 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Filters */}
      <div className={`flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-3.5 ${statementAccount ? 'no-print' : ''}`}>
        <div className="flex items-center gap-1 bg-slate-100 dark:bg-zinc-800 p-1">
          <button
            type="button"
            onClick={() => setFilterType('all')}
            className={`px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
              filterType === 'all'
                ? 'bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-zinc-400'
            }`}
          >
            الكل ({db.accounts.length})
          </button>
          <button
            type="button"
            onClick={() => setFilterType('customer')}
            className={`px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
              filterType === 'customer'
                ? 'bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-zinc-400'
            }`}
          >
            العملاء ({db.accounts.filter((a) => a.type === 'customer').length})
          </button>
          <button
            type="button"
            onClick={() => setFilterType('supplier')}
            className={`px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
              filterType === 'supplier'
                ? 'bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-zinc-400'
            }`}
          >
            الموردين ({db.accounts.filter((a) => a.type === 'supplier').length})
          </button>
        </div>

        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث بالاسم أو الهاتف أو العنوان..."
            className="w-full pr-9 pl-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:border-[#1E3A8A]"
          />
        </div>
      </div>

      {/* Accounts Table */}
      <div className={`bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 overflow-x-auto ${statementAccount ? 'no-print' : ''}`}>
        {filteredAccounts.length === 0 ? (
          <div className="py-16 text-center space-y-3">
            <Users className="w-10 h-10 mx-auto text-slate-400" />
            <p className="text-sm text-slate-600 dark:text-zinc-400">لا توجد حسابات مطابقة.</p>
          </div>
        ) : (
          <table className="w-full text-sm text-right border-collapse">
            <thead>
              <tr className="border-b border-black/10 dark:border-white/10 bg-slate-50 dark:bg-zinc-800/70 text-xs text-slate-600 dark:text-zinc-400">
                <th className="py-3 px-4 font-semibold">اسم الحساب</th>
                <th className="py-3 px-4 font-semibold">النوع</th>
                <th className="py-3 px-4 font-semibold">الهاتف</th>
                <th className="py-3 px-4 font-semibold">العنوان</th>
                <th className="py-3 px-4 font-semibold text-left">الرصيد الحالي</th>
                <th className="py-3 px-4 font-semibold">الحالة المالية</th>
                <th className="py-3 px-4 font-semibold text-center">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/5 dark:divide-white/5">
              {filteredAccounts.map((acc) => {
                const statusText =
                  acc.balance === 0
                    ? 'متزن'
                    : acc.type === 'customer'
                      ? acc.balance > 0
                        ? 'مدين (عليه للشركة)'
                        : 'دائن (له رصيد)'
                      : acc.balance > 0
                        ? 'دائن (مستحق للمورد)'
                        : 'مدين (دفعة مقدمة)';
                return (
                  <tr
                    key={acc.id}
                    onClick={() => openStatement(acc)}
                    title="اضغط لعرض كشف الحساب بالبضاعة والأسعار"
                    className="hover:bg-emerald-50/60 dark:hover:bg-white/[0.05] cursor-pointer transition-colors"
                  >
                    <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-white underline-offset-4 hover:underline">
                      {acc.name}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 dark:text-zinc-300">
                      {acc.type === 'customer' ? 'عميل' : 'مورد'}
                    </td>
                    <td className="py-2.5 px-4 font-mono-num text-xs text-slate-600 dark:text-zinc-300">
                      {acc.phone}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 dark:text-zinc-300">
                      {acc.address || '-'}
                    </td>
                    <td className="py-2.5 px-4 font-mono-num text-left font-bold text-slate-900 dark:text-white">
                      {formatMoney(Math.abs(acc.balance), db.settings.currency)}
                    </td>
                    <td className="py-2.5 px-4 text-xs font-semibold">
                      <span
                        className={
                          acc.balance === 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : acc.type === 'customer' && acc.balance > 0
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-rose-700 dark:text-rose-400'
                        }
                      >
                        {statusText}
                      </span>
                    </td>
                    <td
                      className="py-2.5 px-4 text-center"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-1.5">
                        {acc.balance > 0.009 && (
                          <button
                            type="button"
                            onClick={() => openSettle(acc)}
                            className={`px-2.5 py-1 text-xs font-bold text-white inline-flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                              acc.type === 'customer'
                                ? 'bg-[#1E3A8A] hover:bg-[#162C66]'
                                : 'bg-[#D93B2B] hover:bg-[#c23123]'
                            }`}
                          >
                            <Banknote className="w-3.5 h-3.5" />
                            {acc.type === 'customer' ? 'تحصيل' : 'سداد'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openStatement(acc)}
                          className="px-2.5 py-1 text-xs font-semibold bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          كشف حساب
                        </button>
                        <button
                          type="button"
                          onClick={() => handleQuickPrintStatement(acc, 'a4')}
                          title="طباعة كشف الحساب بالبضاعة والأسعار"
                          className="p-1.5 text-slate-600 dark:text-zinc-300 hover:text-emerald-600 cursor-pointer"
                        >
                          <Printer className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(acc)}
                          title="تعديل"
                          className="p-1.5 text-slate-500 hover:text-[#A16207] cursor-pointer"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        {acc.id !== 'acc_cash_cust' && (
                          <button
                            type="button"
                            onClick={() => requestDeleteAccount(acc)}
                            title="حذف"
                            className="p-1.5 text-slate-500 hover:text-rose-500 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Add/Edit Account Modal */}
      {isFormOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-black/10 dark:border-white/10 pb-3">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                {editingAccount ? 'تعديل حساب' : 'إضافة حساب جديد'}
              </h3>
              <button
                type="button"
                onClick={() => setIsFormOpen(false)}
                className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                  نوع الحساب
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setType('customer')}
                    className={`py-2 text-xs font-semibold border cursor-pointer ${
                      type === 'customer'
                        ? 'bg-[#1E3A8A] text-white border-[#1E3A8A]'
                        : 'bg-slate-50 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 border-black/10 dark:border-white/10'
                    }`}
                  >
                    عميل
                  </button>
                  <button
                    type="button"
                    onClick={() => setType('supplier')}
                    className={`py-2 text-xs font-semibold border cursor-pointer ${
                      type === 'supplier'
                        ? 'bg-[#D93B2B] text-white border-[#D93B2B]'
                        : 'bg-slate-50 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 border-black/10 dark:border-white/10'
                    }`}
                  >
                    مورد
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                  الاسم الكامل / اسم الشركة
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                    رقم الهاتف
                  </label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                    الرصيد الافتتاحي
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={openingBalance}
                    onChange={(e) => setOpeningBalance(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                  العنوان
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                  ملاحظات
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-black/10 dark:border-white/10">
                <button
                  type="button"
                  onClick={() => setIsFormOpen(false)}
                  className="px-4 py-2 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-700 dark:text-zinc-300 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 text-xs font-semibold bg-[#1E3A8A] hover:bg-[#162C66] text-white cursor-pointer"
                >
                  حفظ الحساب
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirm Delete Account Modal */}
      {confirmDeleteAccount && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 no-print"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setConfirmDeleteAccount(null);
          }}
        >
          <div className="w-full max-w-md bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  تأكيد حذف الحساب
                </h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                  {confirmDeleteAccount.type === 'customer' ? 'عميل' : 'مورد'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConfirmDeleteAccount(null)}
                className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs leading-relaxed text-slate-700 dark:text-zinc-300 bg-rose-500/10 border border-rose-500/25 p-3">
              هل أنت متأكد من حذف حساب <strong>{confirmDeleteAccount.name}</strong>؟ (الرصيد صفر ولا توجد حركات أو مستندات مرتبطة به).
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteAccount(null)}
                className="px-4 py-2 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-700 dark:text-zinc-200 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-4 py-2 text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white cursor-pointer"
              >
                تأكيد الحذف
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Statement Modal */}
      {statementAccount && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 print:static print:bg-white print:p-0">
          <div className={`w-full max-w-4xl bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 p-6 space-y-4 max-h-[88vh] overflow-y-auto print:border-0 print:max-w-none print:max-h-none print:overflow-visible print:text-black print:bg-white ${stmtPrintMode === 'thermal' ? 'print:hidden' : ''}`}>
            {/* Print-only company header */}
            <div className="hidden print:flex justify-between items-start border-b border-black pb-3">
              <div>
                <h1 className="text-xl font-bold">{db.settings.companyName}</h1>
                <p className="text-xs">
                  {db.settings.address} · {db.settings.phone}
                </p>
              </div>
              <div className="text-left text-xs font-mono-num">
                <div className="font-bold text-sm">كشف حساب تفصيلي</div>
                <div>تاريخ الطباعة: {todayISO()}</div>
              </div>
            </div>

            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-black/10 dark:border-white/10 print:border-black pb-3">
              <div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white print:text-black">
                  كشف حساب: {statementAccount.name}
                </h3>
                <div className="text-xs text-slate-500 dark:text-zinc-400 print:text-gray-700 mt-0.5 flex flex-wrap items-center gap-2">
                  <span>{statementAccount.type === 'customer' ? 'عميل' : 'مورد'}</span>
                  <span>·</span>
                  <span>
                    الرصيد الحالي الإجمالي:{' '}
                    <strong className="font-mono-num text-slate-900 dark:text-white print:text-black">
                      {formatMoney(statementAccount.balance, db.settings.currency)}
                    </strong>
                  </span>
                  {(stmtFromDate || stmtToDate) && (
                    <>
                      <span>·</span>
                      <span className="font-mono-num">
                        الفترة: {stmtFromDate || 'البداية'} إلى {stmtToDate || 'اليوم'}
                      </span>
                    </>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 no-print">
                {statementAccount.balance > 0.009 && (
                  <button
                    type="button"
                    onClick={() => openSettle(statementAccount)}
                    className={`px-3 py-1.5 text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer ${
                      statementAccount.type === 'customer'
                        ? 'bg-[#1E3A8A] hover:bg-[#162C66]'
                        : 'bg-[#D93B2B] hover:bg-[#c23123]'
                    }`}
                  >
                    <Banknote className="w-3.5 h-3.5" />
                    {statementAccount.type === 'customer' ? 'تحصيل من العميل' : 'سداد للمورد'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handlePrintStatement('a4')}
                  className="px-3 py-1.5 text-xs font-semibold bg-[#1E3A8A] hover:bg-[#162C66] text-white inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  طباعة A4
                </button>
                <button
                  type="button"
                  onClick={() => handlePrintStatement('thermal')}
                  className="px-3 py-1.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 dark:bg-zinc-700 dark:hover:bg-zinc-600 text-white inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Receipt className="w-3.5 h-3.5" />
                  ريسيت 80 مم
                </button>
                <button
                  type="button"
                  onClick={() => setStatementAccountId(null)}
                  className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Date range filter */}
            <div className="flex flex-wrap items-end gap-3 bg-slate-50 dark:bg-zinc-800/60 border border-black/10 dark:border-white/10 p-3 no-print">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                  من تاريخ
                </label>
                <input
                  type="date"
                  value={stmtFromDate}
                  onChange={(e) => setStmtFromDate(e.target.value)}
                  className="px-2.5 py-1.5 text-xs font-mono-num bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                  إلى تاريخ
                </label>
                <input
                  type="date"
                  value={stmtToDate}
                  onChange={(e) => setStmtToDate(e.target.value)}
                  className="px-2.5 py-1.5 text-xs font-mono-num bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white"
                />
              </div>
              {(stmtFromDate || stmtToDate) && (
                <button
                  type="button"
                  onClick={() => {
                    setStmtFromDate('');
                    setStmtToDate('');
                  }}
                  className="px-3 py-1.5 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-700 dark:text-zinc-200 hover:bg-slate-200/60 dark:hover:bg-zinc-700 cursor-pointer"
                >
                  عرض الكل
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowItemDetails((v) => !v)}
                className={`px-3 py-1.5 text-xs font-semibold border inline-flex items-center gap-1.5 cursor-pointer ${
                  showItemDetails
                    ? 'bg-[#1E3A8A] text-white border-[#1E3A8A]'
                    : 'bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-200 border-black/15 dark:border-white/15'
                }`}
              >
                <Package className="w-3.5 h-3.5" />
                {showItemDetails ? 'إخفاء الأصناف والأسعار' : 'إظهار الأصناف والأسعار'}
              </button>
              <button type="button" onClick={() => { setRefundAccount(statementAccount); setRefundAmount(''); }} className="px-3 py-1.5 text-xs font-bold bg-amber-600 text-white cursor-pointer">
                {statementAccount.type === 'customer' ? 'رد مبلغ للعميل' : 'استرداد من المورد'}
              </button>
              <div className="mr-auto text-xs text-slate-600 dark:text-zinc-300 font-mono-num">
                عدد الحركات: <strong>{statementData.rows.length}</strong>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm text-right border-collapse border border-black/10 dark:border-white/10 print:border-black">
                <thead>
                  <tr className="border-b border-black/10 dark:border-white/10 print:border-black bg-slate-50 dark:bg-zinc-800 print:bg-gray-100 text-xs text-slate-600 dark:text-zinc-300 print:text-black">
                    <th className="py-2 px-3">التاريخ</th>
                    <th className="py-2 px-3">رقم المستند</th>
                    <th className="py-2 px-3">البيان</th>
                    <th className="py-2 px-3 text-left">
                      {statementAccount.type === 'customer' ? 'مدين (عليه)' : 'له (مستحق)'}
                    </th>
                    <th className="py-2 px-3 text-left">
                      {statementAccount.type === 'customer' ? 'دائن (سداد/مرتجع)' : 'عليه (مسدد/مرتجع)'}
                    </th>
                    <th className="py-2 px-3 text-left">الرصيد التراكمي</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/5 dark:divide-white/5 print:divide-gray-300">
                  <tr className="bg-slate-50/70 dark:bg-zinc-800/40 print:bg-gray-50 font-semibold">
                    <td className="py-2 px-3 font-mono-num text-xs">{stmtFromDate || '-'}</td>
                    <td className="py-2 px-3 font-mono-num text-xs">-</td>
                    <td className="py-2 px-3">
                      {stmtFromDate ? 'رصيد ما قبل الفترة' : 'الرصيد الافتتاحي'}
                    </td>
                    <td className="py-2 px-3 font-mono-num text-left">-</td>
                    <td className="py-2 px-3 font-mono-num text-left">-</td>
                    <td className="py-2 px-3 font-mono-num text-left font-bold">
                      {formatMoney(statementData.periodOpeningBalance, db.settings.currency)}
                    </td>
                  </tr>
                  {statementData.rows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="py-8 text-center text-sm text-slate-500 dark:text-zinc-400"
                      >
                        لا توجد حركات مسجلة ضمن الفترة المحددة.
                      </td>
                    </tr>
                  ) : (
                    statementData.rows.map((row) => {
                      const hasItems = showItemDetails && row.lines && row.lines.length > 0;
                      return (
                        <Fragment key={row.id}>
                          <tr className={hasItems ? 'bg-slate-50/90 dark:bg-zinc-800/60 print:bg-gray-100 font-semibold' : ''}>
                            <td className="py-2 px-3 font-mono-num text-xs whitespace-nowrap">{row.date}</td>
                            <td className="py-2 px-3 font-mono-num text-xs font-semibold whitespace-nowrap">
                              {row.number}
                            </td>
                            <td className="py-2 px-3 text-xs">
                              {row.label}
                              {row.warehouseName && (
                                <span className="text-[11px] font-normal text-slate-500 dark:text-zinc-400 print:text-gray-700">
                                  {' '}· {row.warehouseName}
                                </span>
                              )}
                              {row.voucherId && (
                                <button type="button" onClick={() => { const v = db.vouchers.find((x) => x.id === row.voucherId); if (v) setEditVoucher(v); }} className="no-print mr-2 px-2 py-0.5 text-[11px] font-bold border border-[#1E3A8A] text-[#1E3A8A] dark:text-amber-400 cursor-pointer">تعديل / إرجاع</button>
                              )}
                            </td>
                            <td className="py-2 px-3 font-mono-num text-left text-amber-700 dark:text-amber-400 print:text-black">
                              {row.increase > 0 ? formatMoney(row.increase, db.settings.currency) : '-'}
                            </td>
                            <td className="py-2 px-3 font-mono-num text-left text-emerald-700 dark:text-emerald-400 print:text-black">
                              {row.decrease > 0 ? formatMoney(row.decrease, db.settings.currency) : '-'}
                            </td>
                            <td className="py-2 px-3 font-mono-num text-left font-bold text-slate-900 dark:text-white print:text-black">
                              {formatMoney(row.balanceAfter, db.settings.currency)}
                            </td>
                          </tr>
                          {hasItems && row.lines && (
                            <tr className="bg-white dark:bg-zinc-900/60 print:bg-white">
                              <td colSpan={6} className="px-4 py-2.5">
                                <div className="border border-black/10 dark:border-white/10 print:border-gray-400 overflow-x-auto">
                                  <table className="w-full text-[11px] sm:text-xs text-right border-collapse">
                                    <thead>
                                      <tr className="bg-slate-100/80 dark:bg-zinc-800/80 print:bg-gray-50 text-slate-600 dark:text-zinc-300 print:text-black border-b border-black/10 dark:border-white/10 print:border-gray-300">
                                        <th className="py-1.5 px-2.5 text-center w-8">#</th>
                                        <th className="py-1.5 px-2.5">الصنف (البضاعة)</th>
                                        <th className="py-1.5 px-2.5 text-center">الكمية</th>
                                        <th className="py-1.5 px-2.5 text-center">السعر</th>
                                        <th className="py-1.5 px-2.5 text-center">الخصم</th>
                                        <th className="py-1.5 px-2.5 text-left">الإجمالي</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-black/5 dark:divide-white/5 print:divide-gray-200">
                                      {row.lines.map((line, idx) => (
                                        <tr key={`${row.id}_${line.itemId}_${idx}`}>
                                          <td className="py-1 px-2.5 text-center font-mono-num text-slate-400">
                                            {idx + 1}
                                          </td>
                                          <td className="py-1 px-2.5 font-medium text-slate-800 dark:text-zinc-100 print:text-black">
                                            {line.itemName}
                                            {line.unit ? (
                                              <span className="text-slate-400 print:text-gray-600">
                                                {' '}({line.unit})
                                              </span>
                                            ) : null}
                                          </td>
                                          <td className="py-1 px-2.5 text-center font-mono-num">
                                            {line.qty}
                                          </td>
                                          <td className="py-1 px-2.5 text-center font-mono-num">
                                            {formatMoney(line.price, db.settings.currency)}
                                          </td>
                                          <td className="py-1 px-2.5 text-center font-mono-num text-rose-600 dark:text-rose-400 print:text-black">
                                            {line.discount > 0
                                              ? `${formatMoney(line.discount, db.settings.currency)}${line.discountPercent ? ` (${line.discountPercent}%)` : ''}`
                                              : '-'}
                                          </td>
                                          <td className="py-1 px-2.5 text-left font-mono-num font-semibold text-slate-900 dark:text-white print:text-black">
                                            {formatMoney(line.total, db.settings.currency)}
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                  {((row.discountTotal ?? 0) > 0 || (row.taxAmount ?? 0) > 0) && (
                                    <div className="flex flex-wrap items-center justify-end gap-4 px-2.5 py-1.5 bg-slate-50 dark:bg-zinc-800/40 print:bg-gray-50 border-t border-black/10 dark:border-white/10 print:border-gray-300 text-[11px] font-mono-num text-slate-600 dark:text-zinc-300 print:text-black">
                                      <span>
                                        قبل الخصم: {formatMoney(row.subtotal ?? 0, db.settings.currency)}
                                      </span>
                                      {(row.discountTotal ?? 0) > 0 && (
                                        <span>
                                          إجمالي الخصم: -{formatMoney(row.discountTotal ?? 0, db.settings.currency)}
                                        </span>
                                      )}
                                      {(row.taxAmount ?? 0) > 0 && (
                                        <span>
                                          الضريبة ({row.taxRate ?? 0}%): {formatMoney(row.taxAmount ?? 0, db.settings.currency)}
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })
                  )}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-black/15 dark:border-white/15 print:border-black bg-slate-100 dark:bg-zinc-800 print:bg-gray-100 font-bold text-xs">
                    <td colSpan={3} className="py-2.5 px-3">
                      إجمالي الفترة والرصيد الختامي
                    </td>
                    <td className="py-2.5 px-3 font-mono-num text-left">
                      {formatMoney(statementData.totalIncrease, db.settings.currency)}
                    </td>
                    <td className="py-2.5 px-3 font-mono-num text-left text-emerald-700 dark:text-emerald-400 print:text-black">
                      {formatMoney(statementData.totalDecrease, db.settings.currency)}
                    </td>
                    <td className="py-2.5 px-3 font-mono-num text-left text-sm">
                      {formatMoney(statementData.closingBalance, db.settings.currency)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            <p className="hidden print:block text-[11px] text-center pt-4 border-t border-gray-300">
              {db.settings.invoiceFooter}
            </p>
          </div>

          {/* Print-only Thermal 80mm statement layout */}
          {stmtPrintMode === 'thermal' && (
            <div className="hidden print:block mx-auto w-[76mm] p-2 text-black bg-white text-[11px] space-y-2">
              <div className="text-center border-b border-dashed border-black pb-2">
                <div className="text-base font-bold">{db.settings.companyName}</div>
                <div className="text-[10px]">{db.settings.phone}</div>
                <div className="font-bold mt-1">كشف حساب: {statementAccount.name}</div>
                <div className="font-mono-num text-[10px]">
                  {statementAccount.type === 'customer' ? 'عميل' : 'مورد'} · {todayISO()}
                </div>
                {(stmtFromDate || stmtToDate) && (
                  <div className="font-mono-num text-[10px]">
                    {stmtFromDate || 'البداية'} - {stmtToDate || 'اليوم'}
                  </div>
                )}
              </div>

              <div className="flex justify-between border-b border-dotted border-gray-400 pb-1 font-semibold">
                <span>{stmtFromDate ? 'رصيد ما قبل الفترة:' : 'الرصيد الافتتاحي:'}</span>
                <span className="font-mono-num">
                  {formatMoney(statementData.periodOpeningBalance, db.settings.currency)}
                </span>
              </div>

              <div className="space-y-2">
                {statementData.rows.map((row) => (
                  <div key={row.id} className="border-b border-dashed border-gray-400 pb-1.5 space-y-1">
                    <div className="flex justify-between font-bold text-[10px]">
                      <span>{row.number} · {row.date}</span>
                      <span className="font-mono-num">
                        {formatMoney(row.balanceAfter, db.settings.currency)}
                      </span>
                    </div>
                    <div className="text-[10px]">{row.label}</div>
                    {showItemDetails && row.lines && row.lines.length > 0 && (
                      <table className="w-full text-[10px] border-collapse">
                        <tbody>
                          {row.lines.map((line, idx) => (
                            <tr key={`${row.id}_${line.itemId}_${idx}`}>
                              <td className="py-0.5">{line.itemName}</td>
                              <td className="py-0.5 text-center font-mono-num whitespace-nowrap px-1">
                                {line.qty}×{line.price}
                              </td>
                              <td className="py-0.5 text-left font-mono-num font-semibold whitespace-nowrap">
                                {line.total}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                    <div className="flex justify-between text-[10px] font-mono-num">
                      <span>{row.increase > 0 ? `+ ${formatMoney(row.increase, db.settings.currency)}` : ''}</span>
                      <span>{row.decrease > 0 ? `- ${formatMoney(row.decrease, db.settings.currency)}` : ''}</span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="border-t border-dashed border-black pt-2 space-y-0.5 font-bold">
                <div className="flex justify-between">
                  <span>إجمالي عليه/له:</span>
                  <span className="font-mono-num">
                    {formatMoney(statementData.totalIncrease, db.settings.currency)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>إجمالي سداد/مرتجع:</span>
                  <span className="font-mono-num">
                    {formatMoney(statementData.totalDecrease, db.settings.currency)}
                  </span>
                </div>
                <div className="flex justify-between text-xs pt-1 border-t border-dotted border-gray-400">
                  <span>الرصيد النهائي:</span>
                  <span className="font-mono-num">
                    {formatMoney(statementData.closingBalance, db.settings.currency)}
                  </span>
                </div>
              </div>

              <div className="text-[10px] text-center pt-2 border-t border-dashed border-black">
                {db.settings.invoiceFooter}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Quick Settle / Pay Balance Modal */}
      {settleAccount && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 no-print"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSettleAccount(null);
          }}
        >
          <form
            onSubmit={handleConfirmSettle}
            className="w-full max-w-md bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 p-5 space-y-4"
          >
            <div className="flex items-start justify-between gap-3 border-b border-black/10 dark:border-white/10 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Banknote className={`w-5 h-5 ${settleAccount.type === 'customer' ? 'text-[#1E3A8A]' : 'text-[#D93B2B]'}`} />
                  {settleAccount.type === 'customer' ? 'تحصيل من عميل' : 'سداد مستحقات لمورد'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                  {settleAccount.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSettleAccount(null)}
                className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center justify-between bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 px-3 py-2 text-xs">
              <span className="text-slate-600 dark:text-zinc-300">
                {settleAccount.type === 'customer' ? 'إجمالي المبلغ المستحق عليه:' : 'إجمالي المبلغ المستحق له:'}
              </span>
              <strong className="font-mono-num text-sm text-amber-700 dark:text-amber-400">
                {formatMoney(settleAccount.balance, db.settings.currency)}
              </strong>
            </div>

            <div className="space-y-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-slate-600 dark:text-zinc-300">
                    المبلغ المدفوع الآن
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setSettleAmount(String(Math.round(settleAccount.balance * 100) / 100))
                    }
                    className="text-[11px] font-bold text-[#A16207] hover:underline cursor-pointer"
                  >
                    سداد كامل الرصيد
                  </button>
                </div>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={settleAmount}
                  onChange={(e) => setSettleAmount(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-num font-bold bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white"
                  autoFocus
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-slate-600 dark:text-zinc-300">
                    {settleAccount.type === 'customer' ? 'خصم مسموح به للعميل' : 'خصم مكتسب من المورد'}
                  </label>
                  <button type="button" onClick={() => setSettleDiscount(String(remainingAsDiscount(settleAccount.balance, Number(settleAmount) || 0)))} className="text-[11px] font-bold text-[#A16207] hover:underline cursor-pointer">الباقي خصم</button>
                </div>
                <input type="number" min="0" step="0.01" value={settleDiscount} onChange={(e) => setSettleDiscount(e.target.value)} className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white" />
                <p className="text-[11px] text-slate-500 mt-1">الخصم يُخصم من رصيد الحساب، ويدخل/يخرج من الخزينة النقدي فقط.</p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                    الخزينة / الحساب
                  </label>
                  <select
                    value={settleTreasuryId}
                    onChange={(e) => setSettleTreasuryId(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white"
                  >
                    {db.treasuryAccounts.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                    التاريخ
                  </label>
                  <input
                    type="date"
                    value={settleDate}
                    onChange={(e) => setSettleDate(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                  ملاحظات (اختياري)
                </label>
                <input
                  type="text"
                  value={settleNotes}
                  onChange={(e) => setSettleNotes(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-black/10 dark:border-white/10">
              <button
                type="button"
                onClick={() => setSettleAccount(null)}
                className="px-4 py-2 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-700 dark:text-zinc-200 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                className={`px-5 py-2 text-xs font-bold text-white cursor-pointer ${
                  settleAccount.type === 'customer'
                    ? 'bg-[#1E3A8A] hover:bg-[#162C66]'
                    : 'bg-[#D93B2B] hover:bg-[#c23123]'
                }`}
              >
                {settleAccount.type === 'customer' ? 'تأكيد التحصيل' : 'تأكيد السداد'}
              </button>
            </div>
          </form>
        </div>
      )}

      {editVoucher && (
        <VoucherEditModal db={db} voucher={editVoucher} onUpdateDb={onUpdateDb} onClose={() => setEditVoucher(null)} />
      )}

      {refundAccount && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 no-print" role="dialog" aria-modal="true">
          <form onSubmit={handleConfirmRefund} className="w-full max-w-sm bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 p-5 space-y-4">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">{refundAccount.type === 'customer' ? 'رد مبلغ للعميل' : 'استرداد من المورد'} — {refundAccount.name}</h3>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">المبلغ</label>
              <input type="number" min="0.01" step="0.01" value={refundAmount} onChange={(e) => setRefundAmount(e.target.value)} required autoFocus className="w-full px-3 py-2 text-sm font-mono-num font-bold bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRefundAccount(null)} className="px-4 py-2 text-xs font-semibold border border-black/15 dark:border-white/15 cursor-pointer">إلغاء</button>
              <button type="submit" className="px-5 py-2 text-xs font-bold bg-amber-600 text-white cursor-pointer">تأكيد</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
