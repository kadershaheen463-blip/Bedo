import { useEffect, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import {
  Check,
  Copy,
  KeyRound,
  MessageCircle,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  LicensePlan,
  LicenseRecord,
  SupportConfig,
  computeExpiryDate,
  createLicenseBatch,
  deleteLicense,
  generateLicenseCode,
  getLicenseStatusLabel,
  getPlanLabel,
  isLicenseExpired,
  listAllLicenses,
  saveSupportConfig,
  updateLicense,
} from '../lib/licensing';
import {
  LicenseAdminFilter,
  buildExtensionPatch,
  calcLicenseStats,
  daysUntilExpiry,
  filterLicenses,
  nextToggleStatus,
} from '../lib/licenseAdmin';
import {
  PlanPricing,
  clampBulkQuantity,
  formatPlanPrice,
  normalizePlanPricing,
  priceForPlan,
} from '../lib/subscriptionPlans';

interface LicensesAdminViewProps {
  firebaseUser: User | null;
  supportConfig?: SupportConfig | null;
  onSupportConfigSaved?: (cfg: SupportConfig) => void;
}

export function LicensesAdminView({
  firebaseUser,
  supportConfig = null,
  onSupportConfigSaved,
}: LicensesAdminViewProps) {
  const [licenses, setLicenses] = useState<LicenseRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Public support WhatsApp settings
  const [supportPhone, setSupportPhone] = useState(supportConfig?.whatsappPhone || '01105413112');
  const [supportHours, setSupportHours] = useState(
    supportConfig?.supportHours || 'يومياً من 09:00 صباحاً حتى 06:00 مساءً'
  );
  const [savingSupport, setSavingSupport] = useState(false);
  const [pricing, setPricing] = useState<PlanPricing>(() => normalizePlanPricing(supportConfig));

  // Create form
  const [customerName, setCustomerName] = useState('');
  const [plan, setPlan] = useState<LicensePlan>('yearly');
  const [maxDevices, setMaxDevices] = useState('5');
  const [customExpiry, setCustomExpiry] = useState(() => computeExpiryDate('yearly'));
  const [notes, setNotes] = useState('');
  const [creating, setCreating] = useState(false);
  const [quantity, setQuantity] = useState('1');
  const [lastCreated, setLastCreated] = useState<LicenseRecord[]>([]);

  // Filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<LicenseAdminFilter>('all');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [customDays, setCustomDays] = useState('90');
  const [confirmAction, setConfirmAction] = useState<{
    kind: 'delete' | 'reset';
    lic: LicenseRecord;
  } | null>(null);

  useEffect(() => {
    if (supportConfig) {
      setSupportPhone(supportConfig.whatsappPhone || '');
      if (supportConfig.supportHours) setSupportHours(supportConfig.supportHours);
      setPricing(normalizePlanPricing(supportConfig));
    }
  }, [supportConfig]);

  async function handleSaveSupportSettings(e: React.FormEvent) {
    e.preventDefault();
    setSavingSupport(true);
    setErrorMsg('');
    try {
      const saved = await saveSupportConfig({
        ...normalizePlanPricing(pricing),
        whatsappPhone: supportPhone,
        supportHours,
      });
      setPricing(normalizePlanPricing(saved));
      onSupportConfigSaved?.(saved);
      flashMessage('تم حفظ أسعار الخطط وبيانات الدعم — ستظهر الآن لجميع العملاء.');
    } catch {
      setErrorMsg('تعذر حفظ بيانات التواصل. تأكد من الاتصال بالإنترنت.');
    } finally {
      setSavingSupport(false);
    }
  }

  async function refreshLicenses() {
    setLoading(true);
    setErrorMsg('');
    try {
      const list = await listAllLicenses();
      setLicenses(list);
    } catch {
      setErrorMsg('تعذر تحميل قائمة التراخيص. تأكد من الاتصال بالإنترنت.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refreshLicenses();
  }, []);

  function flashMessage(msg: string) {
    setFeedback(msg);
    setTimeout(() => setFeedback(''), 3500);
  }

  async function handleCreateLicense(e: React.FormEvent) {
    e.preventDefault();
    if (!firebaseUser) return;
    setCreating(true);
    setErrorMsg('');
    try {
      const count = clampBulkQuantity(quantity);
      const created = await createLicenseBatch(firebaseUser, {
        quantity: count,
        plan,
        customerName,
        maxDevices: Number(maxDevices) || 5,
        price: priceForPlan(pricing, plan),
        currency: pricing.currency,
        expiresAt: plan === 'lifetime' ? '' : customExpiry || computeExpiryDate(plan),
        notes,
        existingCodes: licenses.map((lic) => lic.code),
      });
      setLicenses((prev) => [...created, ...prev]);
      setLastCreated(created);
      setCustomerName('');
      setNotes('');
      flashMessage(
        created.length === 1
          ? `تم إصدار كود الاشتراك الجديد: ${created[0].code}`
          : `تم إصدار ${created.length} كود اشتراك جديد.`
      );
      copyText(created.map((lic) => lic.code).join('\n'), 'last-created');
    } catch {
      setErrorMsg('تعذر إنشاء أكواد الاشتراك. يرجى المحاولة مرة أخرى.');
    } finally {
      setCreating(false);
    }
  }

  function copyText(text: string, id: string) {
    void navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(id);
    setTimeout(() => setCopiedKey(null), 2000);
  }

  function copyWhatsAppMessage(lic: LicenseRecord) {
    const appUrl = window.location.origin;
    const expiryText =
      lic.plan === 'lifetime' || !lic.expiresAt ? 'مدى الحياة' : `${lic.plan === 'trial' ? 'تجربة مجانية حتى' : 'حتى تاريخ'} ${lic.expiresAt}`;
    const msg = [
      'تم إصدار ترخيصك لتشغيل نظام صقر لإدارة الأعمال:',
      lic.customerName ? `الجهة: ${lic.customerName}` : '',
      `كود التفعيل: ${lic.code}`,
      `الباقة: ${getPlanLabel(lic.plan)} (${expiryText})`,
      lic.price > 0 ? `السعر: ${formatPlanPrice(lic.price, lic.currency)}` : '',
      `رابط الدخول: ${appUrl}`,
      'بعد تسجيل الدخول بحساب Google اختر «تفعيل شركة جديدة بكود ترخيص» وأدخل الكود.',
    ]
      .filter(Boolean)
      .join('\n');
    copyText(msg, `wa_${lic.code}`);
    flashMessage('تم نسخ رسالة التفعيل جاهزة للإرسال على واتساب.');
  }

  async function handleToggleSuspend(lic: LicenseRecord) {
    setBusyCode(lic.code);
    setErrorMsg('');
    const nextStatus = nextToggleStatus(lic);
    try {
      await updateLicense(lic, { status: nextStatus });
      setLicenses((prev) =>
        prev.map((item) => (item.code === lic.code ? { ...item, status: nextStatus } : item))
      );
      flashMessage(
        nextStatus === 'suspended'
          ? `تم إيقاف الترخيص ${lic.code} مؤقتاً.`
          : `تم إعادة تفعيل الترخيص ${lic.code}.`
      );
    } catch {
      setErrorMsg('تعذر تحديث حالة الترخيص.');
    } finally {
      setBusyCode(null);
    }
  }

  async function handleExtend(lic: LicenseRecord, days: number) {
    setBusyCode(lic.code);
    setErrorMsg('');
    const patch = buildExtensionPatch(lic, days);
    try {
      await updateLicense(lic, patch);
      setLicenses((prev) =>
        prev.map((item) => (item.code === lic.code ? { ...item, ...patch } : item))
      );
      flashMessage(`تم تمديد اشتراك ${lic.code} حتى ${patch.expiresAt}${patch.status === 'active' && lic.status !== 'active' ? ' وإعادة تفعيله' : ''}.`);
    } catch {
      setErrorMsg('تعذر تمديد الاشتراك.');
    } finally {
      setBusyCode(null);
    }
  }

  async function handleConfirmAction() {
    if (!confirmAction) return;
    const { kind, lic } = confirmAction;
    setBusyCode(lic.code);
    setErrorMsg('');
    try {
      if (kind === 'delete') {
        await deleteLicense(lic.code);
        setLicenses((prev) => prev.filter((item) => item.code !== lic.code));
        flashMessage(`تم حذف كود الترخيص ${lic.code}.`);
      } else {
        await updateLicense(lic, {
          status: 'unused',
          workspaceId: '',
          ownerUid: '',
          ownerEmail: '',
        });
        setLicenses((prev) =>
          prev.map((item) =>
            item.code === lic.code
              ? { ...item, status: 'unused', workspaceId: '', ownerUid: '', ownerEmail: '' }
              : item
          )
        );
        flashMessage(`تم فك ربط الكود ${lic.code} وإرجاعه متاحاً للبيع.`);
      }
      setConfirmAction(null);
    } catch {
      setErrorMsg('تعذر تنفيذ العملية.');
    } finally {
      setBusyCode(null);
    }
  }

  const stats = useMemo(() => calcLicenseStats(licenses), [licenses]);

  const filtered = useMemo(
    () => filterLicenses(licenses, statusFilter, search),
    [licenses, search, statusFilter]
  );

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-5 space-y-5">
      {/* Header + Stats */}
      <div className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 bg-[#1E3A8A] text-white flex items-center justify-center">
            <KeyRound className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">
              لوحة إدارة التراخيص والعملاء
            </h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              أصدر أكواد تفعيل لعملائك الجدد — كل كود ينشئ شركة معزولة تماماً ببياناتها وموظفيها.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-xs">
          <div>
            الإجمالي: <strong className="font-mono-num text-base text-slate-900 dark:text-white">{stats.total}</strong>
          </div>
          <div>
            متاح للبيع: <strong className="font-mono-num text-base text-[#A16207]">{stats.unused}</strong>
          </div>
          <div>
            مفعّل: <strong className="font-mono-num text-base text-[#1E3A8A]">{stats.active}</strong>
          </div>
          <div>
            موقوف/منتهي: <strong className="font-mono-num text-base text-rose-600 dark:text-rose-400">{stats.inactive}</strong>
          </div>
          <div>
            ينتهي قريبًا: <strong className="font-mono-num text-base text-amber-600 dark:text-amber-400">{stats.expiringSoon}</strong>
          </div>
          <button
            type="button"
            onClick={() => void refreshLicenses()}
            className="px-3 py-1.5 border border-black/15 dark:border-white/15 text-slate-700 dark:text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            تحديث
          </button>
        </div>
      </div>

      {feedback && (
        <div className="bg-emerald-500/15 border border-emerald-500/35 text-emerald-800 dark:text-emerald-300 px-4 py-2.5 text-xs font-bold">
          {feedback}
        </div>
      )}
      {errorMsg && (
        <div className="bg-rose-500/15 border border-rose-500/35 text-rose-800 dark:text-rose-300 px-4 py-2.5 text-xs font-bold">
          {errorMsg}
        </div>
      )}

      {/* Support & Renewal WhatsApp Settings */}
      <form
        onSubmit={handleSaveSupportSettings}
        className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
      >
        <div className="md:col-span-4">
          <label className="block text-xs font-bold text-slate-700 dark:text-zinc-200 mb-1 flex items-center gap-1.5">
            <MessageCircle className="w-3.5 h-3.5 text-[#1E3A8A]" />
            رقم واتساب الدعم والتجديد (يظهر للعملاء)
          </label>
          <input
            type="text"
            dir="ltr"
            value={supportPhone}
            onChange={(e) => setSupportPhone(e.target.value)}
            placeholder="مثال: 010xxxxxxxx أو 2010xxxxxxxx"
            className="w-full px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15"
          />
        </div>
        <div className="md:col-span-5">
          <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
            ساعات عمل الدعم الفني
          </label>
          <input
            type="text"
            value={supportHours}
            onChange={(e) => setSupportHours(e.target.value)}
            placeholder="يومياً من 09:00 صباحاً حتى 06:00 مساءً"
            className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15"
          />
        </div>
        <div className="md:col-span-12 grid grid-cols-2 md:grid-cols-4 gap-3 border-t border-black/10 dark:border-white/10 pt-3">
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-zinc-200 mb-1">سعر الشهري (30 يوم)</label>
            <input type="number" min="0" step="0.01" value={pricing.monthlyPrice || ''} onChange={(e) => setPricing({ ...pricing, monthlyPrice: Number(e.target.value) || 0 })} placeholder="مثال: 199" className="w-full px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15" />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-zinc-200 mb-1">سعر السنوي (365 يوم)</label>
            <input type="number" min="0" step="0.01" value={pricing.yearlyPrice || ''} onChange={(e) => setPricing({ ...pricing, yearlyPrice: Number(e.target.value) || 0 })} placeholder="مثال: 1990" className="w-full px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15" />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-zinc-200 mb-1">سعر مدى الحياة</label>
            <input type="number" min="0" step="0.01" value={pricing.lifetimePrice || ''} onChange={(e) => setPricing({ ...pricing, lifetimePrice: Number(e.target.value) || 0 })} placeholder="مثال: 5990" className="w-full px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15" />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-zinc-200 mb-1">العملة</label>
            <input type="text" value={pricing.currency} onChange={(e) => setPricing({ ...pricing, currency: e.target.value })} className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15" />
          </div>
        </div>
        <div className="md:col-span-3">
          <button
            type="submit"
            disabled={savingSupport}
            className="w-full py-2 px-4 bg-[#1E3A8A] hover:bg-[#162C66] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Check className="w-3.5 h-3.5" />
            {savingSupport ? 'جاري الحفظ...' : 'حفظ الأسعار وبيانات الدعم'}
          </button>
        </div>
      </form>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Create New License Form */}
        <form
          onSubmit={handleCreateLicense}
          className="lg:col-span-4 bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-5 space-y-3"
        >
          <h3 className="text-base font-bold text-slate-900 dark:text-white border-b border-black/10 dark:border-white/10 pb-2">
            إصدار كود ترخيص جديد للبيع
          </h3>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
              اسم العميل / المحل (اختياري)
            </label>
            <input
              type="text"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="مثال: شركة النور للأدوات الصحية"
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
              نوع الباقة
            </label>
            <select
              value={plan}
              onChange={(e) => {
                const nextPlan = e.target.value as LicensePlan;
                setPlan(nextPlan);
                setCustomExpiry(computeExpiryDate(nextPlan));
              }}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
            >
              <option value="monthly">شهري (30 يوم) — {formatPlanPrice(pricing.monthlyPrice, pricing.currency)}</option>
              <option value="yearly">سنوي (365 يوم) — {formatPlanPrice(pricing.yearlyPrice, pricing.currency)}</option>
              <option value="lifetime">مدى الحياة — {formatPlanPrice(pricing.lifetimePrice, pricing.currency)}</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                تاريخ الانتهاء
              </label>
              <input
                type="date"
                disabled={plan === 'lifetime'}
                value={plan === 'lifetime' ? '' : customExpiry}
                onChange={(e) => setCustomExpiry(e.target.value)}
                className="w-full px-2.5 py-2 text-xs font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white disabled:opacity-40"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                أقصى عدد أجهزة
              </label>
              <input
                type="number"
                min="1"
                max="100"
                value={maxDevices}
                onChange={(e) => setMaxDevices(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">عدد الأكواد</label>
              <input type="number" min="1" max="50" value={quantity} onChange={(e) => setQuantity(e.target.value)} className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">إجمالي السعر</label>
              <div className="px-3 py-2 text-sm font-bold bg-[#A16207]/10 border border-[#A16207]/30 text-[#A16207]">
                {formatPlanPrice(priceForPlan(pricing, plan) * clampBulkQuantity(quantity), pricing.currency)}
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
              ملاحظات البيع (السعر / رقم الهاتف)
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="مثال: 010... - تم الدفع نقداً"
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
            />
          </div>

          <button
            type="submit"
            disabled={creating}
            className="w-full py-2.5 text-sm font-bold bg-[#1E3A8A] hover:bg-[#162C66] text-white inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Plus className="w-4 h-4" />
            {clampBulkQuantity(quantity) === 1 ? 'توليد وحفظ كود التفعيل' : `توليد وحفظ ${clampBulkQuantity(quantity)} كود`}
          </button>
        </form>

        {lastCreated.length > 0 && (
          <div className="lg:col-span-12 bg-[#1E3A8A]/5 border border-[#1E3A8A]/25 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">آخر أكواد تم إصدارها ({lastCreated.length})</h3>
              <button type="button" onClick={() => copyText(lastCreated.map((lic) => lic.code).join('\n'), 'last-created')} className="px-3 py-1.5 text-xs font-bold bg-[#1E3A8A] text-white cursor-pointer">
                {copiedKey === 'last-created' ? 'تم النسخ' : 'نسخ كل الأكواد'}
              </button>
            </div>
            <div className="flex flex-wrap gap-2" dir="ltr">
              {lastCreated.map((lic) => (
                <span key={lic.code} className="font-mono-num text-xs font-bold bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 px-2 py-1">{lic.code}</span>
              ))}
            </div>
          </div>
        )}

        {/* Licenses Table */}
        <div className="lg:col-span-8 bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10">
          <div className="p-4 border-b border-black/10 dark:border-white/10 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 bg-slate-100 dark:bg-zinc-800 p-1 text-xs">
              {(
                [
                  ['all', 'الكل'],
                  ['unused', 'متاح للبيع'],
                  ['active', 'مفعّل'],
                  ['inactive', 'موقوف / منتهي'],
                  ['expiring', 'ينتهي قريبًا'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setStatusFilter(k)}
                  className={`px-3 py-1 font-semibold cursor-pointer ${
                    statusFilter === k
                      ? 'bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-zinc-400'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-zinc-300">
              تمديد مخصص (يوم)
              <input
                type="number"
                min="1"
                max="3650"
                value={customDays}
                onChange={(e) => setCustomDays(e.target.value)}
                className="w-20 px-2 py-1.5 text-xs font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white"
              />
            </label>
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="بحث بالكود أو العميل أو الإيميل..."
                className="w-full pr-8 pl-2.5 py-1.5 text-xs bg-slate-50 dark:bg-zinc-800 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            {loading ? (
              <div className="py-12 text-center text-xs text-slate-500">جاري تحميل التراخيص...</div>
            ) : filtered.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500 dark:text-zinc-400">
                لا توجد أكواد ترخيص مطابقة. أصدر أول كود من النموذج على اليمين.
              </div>
            ) : (
              <table className="w-full text-xs text-right border-collapse">
                <thead>
                  <tr className="border-b border-black/10 dark:border-white/10 bg-slate-50 dark:bg-zinc-800/70 text-slate-600 dark:text-zinc-400">
                    <th className="py-2.5 px-3">الكود</th>
                    <th className="py-2.5 px-3">العميل / الحساب</th>
                    <th className="py-2.5 px-3">الباقة والانتهاء</th>
                    <th className="py-2.5 px-3 text-center">الحالة</th>
                    <th className="py-2.5 px-3 text-center">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/5 dark:divide-white/5">
                  {filtered.map((lic) => {
                    const expired = isLicenseExpired(lic);
                    const statusText = getLicenseStatusLabel(lic);
                    const isBusy = busyCode === lic.code;
                    return (
                      <tr key={lic.code} className="hover:bg-slate-50 dark:hover:bg-white/[0.03]">
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono-num font-bold text-slate-900 dark:text-white">
                              {lic.code}
                            </span>
                            <button
                              type="button"
                              onClick={() => copyText(lic.code, lic.code)}
                              title="نسخ الكود"
                              className="p-1 text-slate-400 hover:text-[#1E3A8A] cursor-pointer"
                            >
                              {copiedKey === lic.code ? (
                                <Check className="w-3.5 h-3.5 text-[#1E3A8A]" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                          {lic.workspaceId && (
                            <div className="text-[10px] font-mono-num text-slate-500">
                              WS: {lic.workspaceId}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {lic.customerName || 'غير محدد'}
                          </div>
                          {lic.ownerEmail && (
                            <div className="text-[11px] font-mono-num text-slate-500 dark:text-zinc-400">
                              {lic.ownerEmail}
                            </div>
                          )}
                          {lic.notes && (
                            <div className="text-[10px] text-slate-500 dark:text-zinc-400">
                              {lic.notes}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-semibold">{getPlanLabel(lic.plan)}</div>
                          <div className="text-[11px] font-bold text-[#A16207]">{formatPlanPrice(lic.price, lic.currency)}</div>
                          <div className="font-mono-num text-[11px] text-slate-500 dark:text-zinc-400">
                            {lic.plan === 'lifetime' ? 'مفتوح' : lic.expiresAt || '-'}
                          </div>
                          {(() => {
                            const left = daysUntilExpiry(lic);
                            if (left === null) return null;
                            return (
                              <div className={`text-[10px] font-bold ${left < 0 ? 'text-rose-600' : left <= 30 ? 'text-amber-600' : 'text-slate-500'}`}>
                                {left < 0 ? `منتهي منذ ${-left} يوم` : left === 0 ? 'ينتهي اليوم' : `متبقي ${left} يوم`}
                              </div>
                            );
                          })()}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <span
                            className={`font-bold ${
                              lic.status === 'unused'
                                ? 'text-[#A16207]'
                                : lic.status === 'suspended' || expired
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-[#1E3A8A]'
                            }`}
                          >
                            {statusText}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => copyWhatsAppMessage(lic)}
                              title="نسخ رسالة التفعيل لواتساب"
                              className="p-1.5 text-emerald-600 hover:bg-emerald-500/10 cursor-pointer"
                            >
                              {copiedKey === `wa_${lic.code}` ? (
                                <Check className="w-3.5 h-3.5" />
                              ) : (
                                <MessageCircle className="w-3.5 h-3.5" />
                              )}
                            </button>
                            {lic.plan !== 'lifetime' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleExtend(lic, lic.plan === 'trial' ? 10 : lic.plan === 'monthly' ? 30 : 365)}
                                title={lic.plan === 'trial' ? 'تمديد التجربة +10 أيام' : lic.plan === 'monthly' ? 'تجديد +30 يوم' : 'تجديد +365 يوم'}
                                className="px-2 py-1 text-[10px] font-bold bg-[#A16207]/15 text-[#A16207] hover:bg-[#A16207]/25 cursor-pointer disabled:opacity-40"
                              >
                                +{lic.plan === 'trial' ? '10ي' : lic.plan === 'monthly' ? '30ي' : '1س'}
                              </button>
                            )}
                            {lic.plan !== 'lifetime' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleExtend(lic, Number(customDays) || 90)}
                                title={`تمديد مخصص +${Number(customDays) || 90} يوم`}
                                className="px-2 py-1 text-[10px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-400 hover:bg-amber-500/25 cursor-pointer disabled:opacity-40"
                              >
                                +مخصص
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleToggleSuspend(lic)}
                              title={lic.status === 'suspended' ? 'إعادة التفعيل' : 'إيقاف مؤقت'}
                              className="p-1.5 text-slate-500 hover:text-amber-600 cursor-pointer disabled:opacity-40"
                            >
                              {lic.status === 'suspended' ? (
                                <PlayCircle className="w-4 h-4 text-emerald-600" />
                              ) : (
                                <PauseCircle className="w-4 h-4" />
                              )}
                            </button>
                            {lic.ownerUid && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setConfirmAction({ kind: 'reset', lic })}
                                title="فك الربط وإعادة الكود متاحاً للبيع"
                                className="p-1.5 text-slate-400 hover:text-[#A16207] cursor-pointer disabled:opacity-40"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmAction({ kind: 'delete', lic })}
                              title="حذف الكود"
                              className="p-1.5 text-slate-400 hover:text-rose-500 cursor-pointer disabled:opacity-40"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>

      {/* Confirm Delete / Reset Modal */}
      {confirmAction && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setConfirmAction(null);
          }}
        >
          <div className="w-full max-w-md bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {confirmAction.kind === 'delete'
                    ? 'تأكيد حذف كود الترخيص'
                    : 'تأكيد فك ربط الترخيص'}
                </h3>
                <p className="text-xs font-mono-num text-slate-500 mt-0.5">
                  {confirmAction.lic.code}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="p-1 text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs leading-relaxed text-slate-700 dark:text-zinc-300 bg-rose-500/10 border border-rose-500/25 p-3">
              {confirmAction.kind === 'delete'
                ? 'سيتم حذف هذا الكود نهائياً من قاعدة التراخيص. لن تُحذف بيانات الشركة نفسها إن كانت مفعلة مسبقاً.'
                : 'سيتم فك ارتباط الكود من الحساب الحالي وإرجاعه لحالة «متاح للبيع» حتى يتمكن عميل آخر من استخدامه.'}
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="px-4 py-2 text-xs font-semibold border border-black/15 dark:border-white/15 cursor-pointer"
              >
                تراجع
              </button>
              <button
                type="button"
                disabled={busyCode === confirmAction.lic.code}
                onClick={() => void handleConfirmAction()}
                className="px-4 py-2 text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white cursor-pointer disabled:opacity-50"
              >
                {confirmAction.kind === 'delete' ? 'تأكيد الحذف' : 'تأكيد فك الربط'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
