import { useMemo, useState } from 'react';
import { ArrowLeftRight, CheckCircle2, ClipboardCheck, Search, SlidersVertical } from 'lucide-react';
import { getNextDocNumber, parseDecimalInput, roundQty, todayISO, uid } from '../store/erpStore';
import { ErpDatabase, WarehouseOpLine, WarehouseOpType, WarehouseOperation } from '../types/erp';

interface WarehouseOpsViewProps {
  db: ErpDatabase;
  opType: WarehouseOpType;
  onUpdateDb: (updater: (prev: ErpDatabase) => ErpDatabase) => void;
}

export function WarehouseOpsView({ db, opType, onUpdateDb }: WarehouseOpsViewProps) {
  const [warehouseId, setWarehouseId] = useState(db.warehouses[0]?.id || 'wh_main');
  const [targetWarehouseId, setTargetWarehouseId] = useState(
    db.warehouses[1]?.id || db.warehouses[0]?.id || 'wh_branch'
  );
  const [date, setDate] = useState(todayISO());
  const [notes, setNotes] = useState('');
  const [itemSearch, setItemSearch] = useState('');
  const [inputs, setInputs] = useState<Record<string, number>>({});
  const [rawInputs, setRawInputs] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState('');

  const filteredItems = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    if (!q) return db.items;
    return db.items.filter(
      (itm) =>
        itm.name.toLowerCase().includes(q) ||
        itm.sku.toLowerCase().includes(q) ||
        itm.category.toLowerCase().includes(q)
    );
  }, [db.items, itemSearch]);

  const meta = useMemo(() => {
    if (opType === 'stocktake') {
      return {
        title: 'جرد مخزن ومطابقة الأرصدة',
        subtitle: 'أدخل الكمية الفعلية المعدودة وسيتم تحديث رصيد المخزن تلقائياً بالزيادة أو العجز.',
        actionLabel: 'اعتماد الجرد الفعلي',
        color: 'bg-[#0B878F]',
      };
    }
    if (opType === 'transfer') {
      return {
        title: 'تحويل بضاعة بين المخازن',
        subtitle: 'اختر المخزن المصدر والمخزن المستلم وحدد الكميات المراد تحويلها.',
        actionLabel: 'تنفيذ التحويل المخزني',
        color: 'bg-[#0B878F]',
      };
    }
    return {
      title: 'تسوية مخزن',
      subtitle: 'تعديل رصيد المخزن بالزيادة (+) أو النقصان (-) لمعالجة التالف أو الهدايا.',
      actionLabel: 'حفظ التسوية المخزنية',
      color: 'bg-[#00A878]',
    };
  }, [opType]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (opType === 'transfer' && warehouseId === targetWarehouseId) {
      setFeedback('يرجى اختيار مخزن مستلم مختلف عن المخزن المصدر.');
      return;
    }

    const lines: WarehouseOpLine[] = [];
    db.items.forEach((itm) => {
      const sysQty = itm.stocks[warehouseId] ?? 0;
      const val = inputs[itm.id];
      if (val === undefined) return;

      if (opType === 'stocktake') {
        if (roundQty(val) !== roundQty(sysQty)) {
          lines.push({
            itemId: itm.id,
            itemName: itm.name,
            systemQty: roundQty(sysQty),
            actualQty: roundQty(val),
            diff: roundQty(val - sysQty),
          });
        }
      } else if (opType === 'transfer') {
        if (val > 0) {
          lines.push({
            itemId: itm.id,
            itemName: itm.name,
            systemQty: roundQty(sysQty),
            actualQty: roundQty(val),
            diff: roundQty(-val),
          });
        }
      } else {
        // adjust: val is adjustment delta (+ or -)
        if (val !== 0) {
          lines.push({
            itemId: itm.id,
            itemName: itm.name,
            systemQty: roundQty(sysQty),
            actualQty: roundQty(sysQty + val),
            diff: roundQty(val),
          });
        }
      }
    });

    if (lines.length === 0) {
      setFeedback('لم يتم تعديل أي كميات لتنفيذ العملية.');
      return;
    }

    onUpdateDb((prev) => {
      const whName = prev.warehouses.find((w) => w.id === warehouseId)?.name || '';
      const targetName =
        opType === 'transfer'
          ? prev.warehouses.find((w) => w.id === targetWarehouseId)?.name || ''
          : undefined;

      const op: WarehouseOperation = {
        id: uid('wop'),
        number: getNextDocNumber(
          prev,
          opType === 'stocktake' ? 'ST' : opType === 'transfer' ? 'TR' : 'AD',
          'op'
        ),
        type: opType,
        date,
        warehouseId,
        warehouseName: whName,
        targetWarehouseId: opType === 'transfer' ? targetWarehouseId : undefined,
        targetWarehouseName: targetName,
        lines,
        notes: notes.trim(),
        createdAt: todayISO(),
      };

      const nextItems = prev.items.map((itm) => {
        const line = lines.find((l) => l.itemId === itm.id);
        if (!line) return itm;
        const curr = itm.stocks[warehouseId] ?? 0;
        if (opType === 'stocktake') {
          return {
            ...itm,
            stocks: { ...itm.stocks, [warehouseId]: roundQty(line.actualQty) },
          };
        }
        if (opType === 'transfer') {
          const targetCurr = itm.stocks[targetWarehouseId] ?? 0;
          return {
            ...itm,
            stocks: {
              ...itm.stocks,
              [warehouseId]: roundQty(curr - line.actualQty),
              [targetWarehouseId]: roundQty(targetCurr + line.actualQty),
            },
          };
        }
        return {
          ...itm,
          stocks: { ...itm.stocks, [warehouseId]: roundQty(curr + line.diff) },
        };
      });

      return {
        ...prev,
        items: nextItems,
        warehouseOps: [op, ...prev.warehouseOps],
      };
    });

    setInputs({});
    setRawInputs({});
    setNotes('');
    setFeedback('تم تنفيذ العملية المخزنية وتحديث الأرصدة بنجاح.');
    setTimeout(() => setFeedback(''), 3500);
  }

  const pastOps = db.warehouseOps.filter((op) => op.type === opType);

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-5 space-y-5">
      <div className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          {opType === 'stocktake' && <ClipboardCheck className="w-7 h-7 text-[#0B878F]" />}
          {opType === 'transfer' && <ArrowLeftRight className="w-7 h-7 text-[#0B878F]" />}
          {opType === 'adjust' && <SlidersVertical className="w-7 h-7 text-[#00A878]" />}
          <div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">{meta.title}</h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">{meta.subtitle}</p>
          </div>
        </div>
        {feedback && (
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="w-4 h-4" />
            {feedback}
          </div>
        )}
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
              {opType === 'transfer' ? 'من مخزن (المصدر)' : 'المخزن'}
            </label>
            <select
              value={warehouseId}
              onChange={(e) => {
                setWarehouseId(e.target.value);
                setInputs({});
                setRawInputs({});
              }}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
            >
              {db.warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>

          {opType === 'transfer' && (
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                إلى مخزن (المستلم)
              </label>
              <select
                value={targetWarehouseId}
                onChange={(e) => setTargetWarehouseId(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
              >
                {db.warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
              التاريخ
            </label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
            />
          </div>

          <div className={opType === 'transfer' ? '' : 'sm:col-span-2'}>
            <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
              ملاحظات / سبب العملية
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="مثال: جرد شهري دوري..."
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
            />
          </div>
        </div>

        <div className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-3 flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full sm:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={itemSearch}
              onChange={(e) => setItemSearch(e.target.value)}
              placeholder="بحث باسم الصنف أو الكود أو التصنيف..."
              className="w-full pr-9 pl-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
            />
          </div>
          <div className="text-xs text-slate-500 dark:text-zinc-400 font-mono-num">
            المعروض: {filteredItems.length} / {db.items.length} صنف · المعدل: {Object.keys(inputs).length}
          </div>
        </div>

        <div className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 overflow-x-auto">
          <table className="w-full text-sm text-right border-collapse">
            <thead>
              <tr className="border-b border-black/10 dark:border-white/10 bg-slate-50 dark:bg-zinc-800/70 text-xs text-slate-600 dark:text-zinc-400">
                <th className="py-2.5 px-4">الكود</th>
                <th className="py-2.5 px-4">اسم الصنف</th>
                <th className="py-2.5 px-4 text-center">الرصيد الدفتري الحالي</th>
                <th className="py-2.5 px-4 text-center">
                  {opType === 'stocktake'
                    ? 'الكمية الفعلية (الجرد)'
                    : opType === 'transfer'
                      ? 'الكمية المحولة'
                      : 'قيمة التسوية (+ أو -)'}
                </th>
                <th className="py-2.5 px-4 text-center">الرصيد بعد الاعتماد</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/5 dark:divide-white/5">
              {filteredItems.map((itm) => {
                const sysQty = itm.stocks[warehouseId] ?? 0;
                const val = inputs[itm.id];
                const afterQty = roundQty(
                  val === undefined
                    ? sysQty
                    : opType === 'stocktake'
                      ? val
                      : opType === 'transfer'
                        ? sysQty - val
                        : sysQty + val
                );

                return (
                  <tr key={itm.id}>
                    <td className="py-2.5 px-4 font-mono-num text-xs text-slate-500 dark:text-zinc-400">
                      {itm.sku}
                    </td>
                    <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-white">
                      {itm.name}
                    </td>
                    <td className="py-2.5 px-4 text-center font-mono-num">{sysQty}</td>
                    <td className="py-2.5 px-4 text-center">
                      <input
                        type="text"
                        inputMode="decimal"
                        dir="ltr"
                        placeholder={
                          opType === 'stocktake'
                            ? String(roundQty(sysQty))
                            : '0'
                        }
                        value={rawInputs[itm.id] ?? (val !== undefined ? String(val) : '')}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setRawInputs((prev) => ({ ...prev, [itm.id]: raw }));
                          if (raw.trim() === '') {
                            setInputs((prev) => {
                              const copy = { ...prev };
                              delete copy[itm.id];
                              return copy;
                            });
                            return;
                          }
                          const parsed = parseDecimalInput(raw);
                          if (parsed === null) return;
                          const safeVal = opType === 'adjust' ? parsed : Math.max(0, parsed);
                          setInputs((prev) => ({
                            ...prev,
                            [itm.id]: roundQty(safeVal),
                          }));
                        }}
                        onBlur={() => {
                          setRawInputs((prev) => {
                            const copy = { ...prev };
                            delete copy[itm.id];
                            return copy;
                          });
                        }}
                        className="w-28 px-2.5 py-1 text-sm font-mono-num text-center bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
                      />
                    </td>
                    <td className="py-2.5 px-4 text-center font-mono-num font-bold text-slate-900 dark:text-white">
                      {afterQty}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            className={`px-6 py-2.5 text-sm font-bold text-white cursor-pointer ${meta.color}`}
          >
            {meta.actionLabel}
          </button>
        </div>
      </form>

      {pastOps.length > 0 && (
        <div className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-4 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            سجل العمليات السابقة
          </h3>
          <div className="divide-y divide-black/5 dark:divide-white/5 text-xs">
            {pastOps.map((op) => (
              <div key={op.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-mono-num font-bold">{op.number}</span> ·{' '}
                  <span>{op.warehouseName}</span>
                  {op.targetWarehouseName ? ` ← ${op.targetWarehouseName}` : ''} ·{' '}
                  <span className="text-slate-500 dark:text-zinc-400">
                    {op.lines.length} أصناف
                  </span>
                </div>
                <span className="font-mono-num text-slate-500 dark:text-zinc-400">{op.date}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
