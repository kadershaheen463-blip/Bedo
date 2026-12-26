import { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  Download,
  Headphones,
  MessageCircle,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import {
  CloudJoinRequest,
  CloudMember,
  WORKSPACE_ID,
  approveJoinRequest,
  rejectJoinRequest,
  removeCloudMember,
  upsertCloudMember,
} from '../lib/firebaseSync';
import {
  LicenseRecord,
  SupportConfig,
  buildWhatsAppUrl,
  getLicenseStatusLabel,
  getPlanLabel,
} from '../lib/licensing';
import { daysUntilExpiry } from '../lib/licenseAdmin';
import { createSeedDatabase, getRoleLabel, uid } from '../store/erpStore';
import {
  CompanySettings,
  ErpDatabase,
  StaffUser,
  UserRole,
  WorkspaceTabType,
} from '../types/erp';

interface SetupViewProps {
  db: ErpDatabase;
  onUpdateDb: (updater: (prev: ErpDatabase) => ErpDatabase) => void;
  cloudMembers?: CloudMember[];
  joinRequests?: CloudJoinRequest[];
  isCloudAdmin?: boolean;
  cloudEmail?: string | null;
  workspaceId?: string;
  activeLicense?: LicenseRecord | null;
  isSuperAdmin?: boolean;
  supportConfig?: SupportConfig | null;
}

export function SetupView({
  db,
  onUpdateDb,
  cloudMembers = [],
  joinRequests = [],
  isCloudAdmin = false,
  cloudEmail,
  workspaceId = WORKSPACE_ID,
  activeLicense = null,
  isSuperAdmin = false,
  supportConfig = null,
}: SetupViewProps) {
  const [form, setForm] = useState<CompanySettings>(db.settings);
  const [savedMsg, setSavedMsg] = useState('');
  const [copiedWsId, setCopiedWsId] = useState(false);
  const [deviceLimitError, setDeviceLimitError] = useState('');
  const [newUserName, setNewUserName] = useState('');
  const [newUserRole, setNewUserRole] = useState<UserRole>('cashier');
  const [newUserPin, setNewUserPin] = useState('1234');
  const [manualMemberUid, setManualMemberUid] = useState('');
  const [manualMemberName, setManualMemberName] = useState('');
  const [manualMemberRole, setManualMemberRole] = useState<UserRole>('cashier');
  const restoreInputRef = useRef<HTMLInputElement>(null);

  const maxAllowedDevices = !isSuperAdmin && activeLicense ? Math.max(1, activeLicense.maxDevices || 5) : null;
  const isAtDeviceLimit = maxAllowedDevices !== null && cloudMembers.length >= maxAllowedDevices;
  const upgradeWhatsAppUrl = supportConfig?.whatsappPhone
    ? buildWhatsAppUrl(
        supportConfig.whatsappPhone,
        `السلام عليكم، أرغب في ترقية عدد الأجهزة لترخيص ${activeLicense?.code || workspaceId} (${db.settings.companyName}).`
      )
    : '';

  useEffect(() => {
    setForm(db.settings);
  }, [db.settings]);

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    onUpdateDb((prev) => ({
      ...prev,
      settings: form,
    }));
    setSavedMsg('تم حفظ إعدادات المشروع والنظام بنجاح.');
    setTimeout(() => setSavedMsg(''), 3000);
  }

  function handleExportBackup() {
    const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `shaheen-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleImportBackup(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '')) as Partial<ErpDatabase>;
        if (!parsed.items || !parsed.accounts || !parsed.invoices) {
          setSavedMsg('ملف النسخة الاحتياطية غير صالح.');
          return;
        }
        const fallback = createSeedDatabase();
        const nextDb: ErpDatabase = {
          settings: { ...fallback.settings, ...(parsed.settings ?? {}) },
          users: parsed.users?.length ? parsed.users : fallback.users,
          treasuryAccounts: parsed.treasuryAccounts?.length
            ? parsed.treasuryAccounts
            : fallback.treasuryAccounts,
          warehouses: parsed.warehouses?.length ? parsed.warehouses : fallback.warehouses,
          items: parsed.items,
          accounts: parsed.accounts,
          invoices: parsed.invoices,
          vouchers: parsed.vouchers ?? [],
          warehouseOps: parsed.warehouseOps ?? [],
          installmentPlans: parsed.installmentPlans ?? [],
          coupons: Array.isArray(parsed.coupons) ? parsed.coupons : [],
        };
        onUpdateDb(() => nextDb);
        setForm(nextDb.settings);
        setSavedMsg('تمت استعادة النسخة الاحتياطية بنجاح.');
      } catch {
        setSavedMsg('تعذر قراءة ملف النسخة الاحتياطية.');
      }
      e.target.value = '';
      setTimeout(() => setSavedMsg(''), 3500);
    };
    reader.readAsText(file, 'utf-8');
  }

  function handleResetDemo() {
    const fresh = createSeedDatabase();
    onUpdateDb(() => fresh);
    setForm(fresh.settings);
    setSavedMsg('تمت استعادة البيانات الافتراضية بنجاح.');
    setTimeout(() => setSavedMsg(''), 3000);
  }

  function handleAddUser(e: React.FormEvent) {
    e.preventDefault();
    if (!newUserName.trim()) return;
    const usr: StaffUser = {
      id: uid('usr'),
      name: newUserName.trim(),
      role: newUserRole,
      pin: newUserPin.trim() || '0000',
    };
    onUpdateDb((prev) => ({
      ...prev,
      users: [...prev.users, usr],
    }));
    setNewUserName('');
    setNewUserPin('1234');
  }

  function handleSwitchActiveUser(user: StaffUser) {
    onUpdateDb((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        activeUserId: user.id,
        userName: user.name,
      },
    }));
    setForm((prev) => ({ ...prev, activeUserId: user.id, userName: user.name }));
  }

  function handleDeleteUser(id: string) {
    if (id === 'usr_admin' || db.users.length <= 1) return;
    onUpdateDb((prev) => {
      const nextUsers = prev.users.filter((u) => u.id !== id);
      const activeStillExists = nextUsers.some((u) => u.id === prev.settings.activeUserId);
      const fallbackUser = nextUsers[0];
      return {
        ...prev,
        users: nextUsers,
        settings: activeStillExists
          ? prev.settings
          : {
              ...prev.settings,
              activeUserId: fallbackUser.id,
              userName: fallbackUser.name,
            },
      };
    });
  }

  return (
    <div className="max-w-[1000px] mx-auto px-4 sm:px-6 py-5 space-y-5">
      <div className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-black/10 dark:border-white/10 pb-3">
          <div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">
              إعدادات النظام والمنشأة والنسخ الاحتياطي
            </h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              تخصيص اسم المشروع، العملة، الضريبة، واستيراد وتصدير النسخ الاحتياطية
            </p>
          </div>
          {savedMsg && (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="w-4 h-4" />
              {savedMsg}
            </span>
          )}
        </div>

        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                اسم الشركة / المشروع
              </label>
              <input
                type="text"
                value={form.companyName}
                onChange={(e) => setForm({ ...form, companyName: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                نسخة مرخصة لـ
              </label>
              <input
                type="text"
                value={form.licensedTo}
                onChange={(e) => setForm({ ...form, licensedTo: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                العملة الافتراضية
              </label>
              <select
                value={form.currency}
                onChange={(e) => setForm({ ...form, currency: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
              >
                <option value="ج.م">جنيه مصري (ج.م)</option>
                <option value="ر.س">ريال سعودي (ر.س)</option>
                <option value="د.إ">درهم إماراتي (د.إ)</option>
                <option value="د.ك">دينار كويتي (د.ك)</option>
                <option value="$">دولار أمريكي ($)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                نسبة الضريبة الافتراضية (%)
              </label>
              <input
                type="number"
                min="0"
                max="100"
                step="any"
                value={form.defaultTaxRate}
                onChange={(e) =>
                  setForm({ ...form, defaultTaxRate: Number(e.target.value) || 0 })
                }
                className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                رقم هاتف المنشأة
              </label>
              <input
                type="text"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
                عنوان المنشأة
              </label>
              <input
                type="text"
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300 mb-1">
              تذييل الفاتورة المطبوعة
            </label>
            <input
              type="text"
              value={form.invoiceFooter}
              onChange={(e) => setForm({ ...form, invoiceFooter: e.target.value })}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 text-slate-900 dark:text-white"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-black/10 dark:border-white/10">
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={restoreInputRef}
                type="file"
                accept=".json"
                onChange={handleImportBackup}
                className="hidden"
              />
              <button
                type="button"
                onClick={handleExportBackup}
                className="px-3.5 py-2 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-800 dark:text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                تصدير نسخة احتياطية
              </button>
              <button
                type="button"
                onClick={() => restoreInputRef.current?.click()}
                className="px-3.5 py-2 text-xs font-semibold border border-black/15 dark:border-white/15 text-slate-800 dark:text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                استعادة نسخة احتياطية
              </button>
              <button
                type="button"
                onClick={handleResetDemo}
                className="px-3.5 py-2 text-xs font-semibold border border-rose-500/40 text-rose-600 dark:text-rose-400 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                استعادة البيانات الافتراضية
              </button>
            </div>
            <button
              type="submit"
              className="px-6 py-2 text-sm font-bold bg-[#A16207] hover:bg-[#854D0E] text-white cursor-pointer"
            >
              حفظ الإعدادات
            </button>
          </div>
        </form>
      </div>

      {/* Staff Users & Role Permissions */}
      <div className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-5 space-y-4">
        <div className="border-b border-black/10 dark:border-white/10 pb-2.5">
          <h3 className="text-base font-bold text-slate-900 dark:text-white">
            المستخدمون والصلاحيات ({db.users.length})
          </h3>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            يمكنك التبديل بين الموظفين لتحديد الصلاحيات المتاحة لكل دور وظيفي
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {db.users.map((u) => {
            const isActive = db.settings.activeUserId === u.id;
            return (
              <div
                key={u.id}
                className={`p-3.5 border flex flex-col justify-between gap-3 ${
                  isActive
                    ? 'bg-[#1E3A8A]/10 border-[#1E3A8A]'
                    : 'bg-slate-50 dark:bg-zinc-800 border-black/10 dark:border-white/10'
                }`}
              >
                <div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white">{u.name}</div>
                  <div className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                    {getRoleLabel(u.role)}
                  </div>
                  <div className="flex items-center gap-1.5 mt-2">
                    <span className="text-[11px] text-slate-500 dark:text-zinc-400">رمز الدخول:</span>
                    <input
                      type="text"
                      value={u.pin}
                      onChange={(e) => {
                        const nextPin = e.target.value;
                        onUpdateDb((prev) => ({
                          ...prev,
                          users: prev.users.map((usr) =>
                            usr.id === u.id ? { ...usr, pin: nextPin } : usr
                          ),
                        }));
                      }}
                      className="w-20 px-2 py-0.5 text-xs font-mono-num bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => handleSwitchActiveUser(u)}
                    className={`px-3 py-1 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
                      isActive
                        ? 'bg-[#1E3A8A] text-white'
                        : 'bg-white dark:bg-zinc-900 border border-black/15 dark:border-white/15 text-slate-800 dark:text-zinc-200'
                    }`}
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    {isActive ? 'المستخدم النشط' : 'تفعيل'}
                  </button>
                  {u.id !== 'usr_admin' && (
                    <button
                      type="button"
                      onClick={() => handleDeleteUser(u.id)}
                      className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <form
          onSubmit={handleAddUser}
          className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-3 border-t border-black/10 dark:border-white/10"
        >
          <input
            type="text"
            value={newUserName}
            onChange={(e) => setNewUserName(e.target.value)}
            placeholder="اسم الموظف الجديد"
            className="px-3 py-2 text-xs bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10"
            required
          />
          <select
            value={newUserRole}
            onChange={(e) => setNewUserRole(e.target.value as UserRole)}
            className="px-3 py-2 text-xs bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10"
          >
            <option value="cashier">كاشير ومبيعات</option>
            <option value="warehouse">أمين مخزن</option>
            <option value="admin">مدير النظام (كامل الصلاحيات)</option>
          </select>
          <input
            type="text"
            value={newUserPin}
            onChange={(e) => setNewUserPin(e.target.value)}
            placeholder="الرمز (PIN)"
            className="px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10"
          />
          <button
            type="submit"
            className="px-3 py-2 text-xs font-bold bg-[#1E3A8A] text-white inline-flex items-center justify-center gap-1 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            إضافة موظف
          </button>
        </form>
      </div>

      {/* Cloud Sync & Multi-Device Team Access */}
      <div className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/10 dark:border-white/10 pb-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Cloud className="w-5 h-5 text-[#1E3A8A]" />
              المزامنة السحابية والأجهزة المتصلة
            </h3>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              أي تعديل أو صنف أو فاتورة من الكمبيوتر أو الهاتف يظهر فوراً لجميع الأجهزة المرتبطة بهذه المساحة
            </p>
          </div>
          {cloudEmail && (
            <span className="text-xs font-mono-num text-emerald-700 dark:text-emerald-400 font-semibold">
              {cloudEmail}
            </span>
          )}
        </div>

        {/* Copyable Workspace ID & Active License Summary */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="p-3.5 bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 space-y-2">
            <div className="text-xs font-bold text-slate-800 dark:text-zinc-200">
              كود مساحة العمل (لإضافة موظفي شركتك)
            </div>
            <div className="flex items-center gap-2">
              <code
                dir="ltr"
                className="flex-1 px-2.5 py-1.5 bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 text-xs font-mono-num font-bold text-slate-900 dark:text-white truncate"
              >
                {workspaceId}
              </code>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(workspaceId).catch(() => {});
                  setCopiedWsId(true);
                  setTimeout(() => setCopiedWsId(false), 2000);
                }}
                className="px-3 py-1.5 bg-[#A16207] hover:bg-[#854D0E] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                {copiedWsId ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedWsId ? 'تم النسخ' : 'نسخ'}
              </button>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-zinc-400">
              أرسل هذا الكود لموظفيك ليختاروا «الانضمام كموظف لشركة موجودة» عند فتح التطبيق.
            </p>
          </div>

          <div className="p-3.5 bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 space-y-1.5 text-xs">
            <div className="font-bold text-slate-800 dark:text-zinc-200 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#1E3A8A]" />
              حالة ترخيص هذه الشركة
            </div>
            {isSuperAdmin ? (
              <div className="text-emerald-700 dark:text-emerald-400 font-semibold">
                نسخة المالك الرئيسية — مفتوحة بدون انتهاء
              </div>
            ) : activeLicense ? (
              <div className="space-y-1 text-slate-700 dark:text-zinc-300">
                <div>
                  الباقة: <strong>{getPlanLabel(activeLicense.plan)}</strong> — الحالة:{' '}
                  <strong>{getLicenseStatusLabel(activeLicense)}</strong>
                </div>
                <div>
                  الصلاحية:{' '}
                  <strong className="font-mono-num">
                    {activeLicense.plan === 'lifetime' || !activeLicense.expiresAt
                      ? 'مدى الحياة'
                      : `حتى ${activeLicense.expiresAt}`}
                  </strong>
                </div>
                {activeLicense.plan === 'trial' && (
                  <div>
                    التجربة المجانية:{' '}
                    <strong>متبقي {Math.max(0, daysUntilExpiry(activeLicense) ?? 0)} أيام</strong>
                  </div>
                )}
                <div>
                  الأجهزة المستخدمة:{' '}
                  <strong className="font-mono-num">
                    {cloudMembers.length} / {activeLicense.maxDevices}
                  </strong>
                </div>
                <div className="font-mono-num text-[11px] text-slate-500 dark:text-zinc-400">
                  الكود: {activeLicense.code}
                </div>
              </div>
            ) : (
              <div className="text-slate-600 dark:text-zinc-400">
                مرتبط بمساحة العمل الحالية بنجاح.
              </div>
            )}
          </div>
        </div>

        {(isAtDeviceLimit || deviceLimitError) && (
          <div className="flex flex-wrap items-center justify-between gap-2 bg-amber-500/10 border border-amber-500/40 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200 font-semibold">
            <span>
              {deviceLimitError ||
                `وصلت للحد الأقصى للأجهزة المسموح بها في باقتك (${cloudMembers.length} / ${maxAllowedDevices}). قم بإزالة جهاز غير مستخدم أو ترقية الباقة لإضافة المزيد.`}
            </span>
            {upgradeWhatsAppUrl && (
              <a
                href={upgradeWhatsAppUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 bg-[#1E3A8A] hover:bg-[#162C66] text-white font-bold inline-flex items-center gap-1 shrink-0"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                طلب ترقية الباقة
              </a>
            )}
          </div>
        )}

        {isCloudAdmin && joinRequests.length > 0 && (
          <div className="space-y-2 bg-amber-500/10 border border-amber-500/30 p-3.5">
            <div className="text-xs font-bold text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
              <UserPlus className="w-4 h-4" />
              طلبات انضمام أجهزة جديدة ({joinRequests.length})
            </div>
            <div className="space-y-2">
              {joinRequests.map((req) => (
                <div
                  key={req.uid}
                  className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <div className="font-bold text-slate-900 dark:text-white">{req.displayName}</div>
                    <div className="text-slate-500 dark:text-zinc-400">
                      الدور المطلوب: {getRoleLabel(req.requestedRole)} — UID: <span className="font-mono-num">{req.uid}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isAtDeviceLimit}
                      onClick={() => {
                        if (isAtDeviceLimit) {
                          setDeviceLimitError(
                            `لا يمكن قبول الطلب: وصلت للحد الأقصى للأجهزة (${cloudMembers.length} / ${maxAllowedDevices}).`
                          );
                          return;
                        }
                        setDeviceLimitError('');
                        void approveJoinRequest(workspaceId, req, req.requestedRole);
                      }}
                      className="px-3 py-1.5 bg-[#1E3A8A] hover:bg-[#162C66] text-white font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      <Check className="w-3.5 h-3.5" />
                      قبول ({getRoleLabel(req.requestedRole)})
                    </button>
                    <button
                      type="button"
                      disabled={isAtDeviceLimit}
                      onClick={() => {
                        if (isAtDeviceLimit) {
                          setDeviceLimitError(
                            `لا يمكن قبول الطلب: وصلت للحد الأقصى للأجهزة (${cloudMembers.length} / ${maxAllowedDevices}).`
                          );
                          return;
                        }
                        setDeviceLimitError('');
                        void approveJoinRequest(workspaceId, req, 'admin');
                      }}
                      className="px-2.5 py-1.5 bg-[#A16207] text-white font-semibold cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      قبول كمدير
                    </button>
                    <button
                      type="button"
                      onClick={() => void rejectJoinRequest(workspaceId, req.uid)}
                      className="px-2.5 py-1.5 bg-rose-600 text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                      رفض
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-2">
          <div className="text-xs font-bold text-slate-700 dark:text-zinc-300">
            الأجهزة والحسابات المصرح لها ({cloudMembers.length}
            {maxAllowedDevices !== null ? ` / ${maxAllowedDevices}` : ''})
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {cloudMembers.map((m) => (
              <div
                key={m.uid}
                className="p-3 bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 flex items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 dark:text-white truncate">{m.displayName}</div>
                  <div className="text-slate-500 dark:text-zinc-400">
                    {getRoleLabel(m.role)}
                  </div>
                </div>
                {isCloudAdmin && m.role !== 'admin' && (
                  <button
                    type="button"
                    onClick={() => {
                      setDeviceLimitError('');
                      void removeCloudMember(workspaceId, m.uid);
                    }}
                    title="إلغاء وصول هذا الجهاز"
                    className="p-1.5 text-slate-400 hover:text-rose-500 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        {isCloudAdmin && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const cleanUid = manualMemberUid.trim();
              if (!cleanUid || !manualMemberName.trim()) return;
              const isExisting = cloudMembers.some((m) => m.uid === cleanUid);
              if (!isExisting && isAtDeviceLimit) {
                setDeviceLimitError(
                  `لا يمكن إضافة جهاز جديد: وصلت للحد الأقصى المسموح به في باقتك (${cloudMembers.length} / ${maxAllowedDevices}).`
                );
                return;
              }
              setDeviceLimitError('');
              void upsertCloudMember(workspaceId, {
                uid: cleanUid,
                displayName: manualMemberName.trim(),
                role: manualMemberRole,
                staffId: '',
              });
              setManualMemberUid('');
              setManualMemberName('');
              setSavedMsg('تمت إضافة الجهاز/الحساب السحابي بنجاح.');
              setTimeout(() => setSavedMsg(''), 3000);
            }}
            className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-3 border-t border-black/10 dark:border-white/10"
          >
            <input
              type="text"
              value={manualMemberUid}
              onChange={(e) => setManualMemberUid(e.target.value)}
              placeholder="معرّف Google UID (اختياري)"
              className="px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10"
            />
            <input
              type="text"
              value={manualMemberName}
              onChange={(e) => setManualMemberName(e.target.value)}
              placeholder="اسم الموظف / الجهاز"
              className="px-3 py-2 text-xs bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10"
            />
            <select
              value={manualMemberRole}
              onChange={(e) => setManualMemberRole(e.target.value as UserRole)}
              className="px-3 py-2 text-xs bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10"
            >
              <option value="cashier">كاشير ومبيعات</option>
              <option value="warehouse">أمين مخزن</option>
              <option value="admin">مدير النظام</option>
            </select>
            <button
              type="submit"
              disabled={isAtDeviceLimit && !cloudMembers.some((m) => m.uid === manualMemberUid.trim())}
              className="px-3 py-2 text-xs font-bold bg-[#A16207] text-white inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <Plus className="w-3.5 h-3.5" />
              ربط جهاز يدوياً
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

export function QuickTourView({ onOpenTab }: { onOpenTab: (t: WorkspaceTabType, title: string) => void }) {
  const steps = [
    {
      num: '01.',
      title: 'ضبط بيانات المنشأة والعملة',
      desc: 'ابدأ بتحديد اسم المشروع والعملة الافتراضية وإضافة الموظفين والصلاحيات.',
      action: () => onOpenTab('setup', 'إعداد صقر'),
      btn: 'فتح إعداد صقر',
    },
    {
      num: '02.',
      title: 'إدخال الأصناف والمخازن والباركود',
      desc: 'أضف منتجاتك أو استوردها من ملف CSV، واطبع ملصقات الباركود بسهولة.',
      action: () => onOpenTab('inventory', 'إدخال الأصناف'),
      btn: 'فتح دليل الأصناف',
    },
    {
      num: '03.',
      title: 'إدارة الخزائن والمحافظ والعملاء',
      desc: 'تابع الخزينة النقدية والمحافظ الإلكترونية والحسابات البنكية وكشوف الحساب.',
      action: () => onOpenTab('treasury', 'الخزينة'),
      btn: 'فتح الخزينة',
    },
    {
      num: '04.',
      title: 'إصدار الفواتير والتقارير والأرباح',
      desc: 'استخدم قارئ الباركود السريع والطباعة الحرارية 80 مم مع قائمة الأرباح والخسائر.',
      action: () => onOpenTab('doc_sale', 'فاتورة بيع'),
      btn: 'إنشاء أول فاتورة بيع',
    },
  ];

  return (
    <div className="max-w-[1000px] mx-auto px-4 sm:px-6 py-5 space-y-5">
      <div className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-6 space-y-2">
        <h2 className="text-2xl font-bold text-slate-900 dark:text-white">
          أهلاً بكم في نظام صقر لإدارة الأعمال
        </h2>
        <p className="text-sm text-slate-600 dark:text-zinc-300">
          دليل خطوة بخطوة لبدء تشغيل متجرك أو شركتك ومتابعة المخازن والخزينة بسهولة تامة.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {steps.map((s) => (
          <div
            key={s.num}
            className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-5 flex flex-col justify-between gap-4"
          >
            <div className="space-y-1.5">
              <div className="text-xs font-mono-num font-bold text-[#A16207]">{s.num}</div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">{s.title}</h3>
              <p className="text-xs text-slate-600 dark:text-zinc-400 leading-relaxed">{s.desc}</p>
            </div>
            <button
              type="button"
              onClick={s.action}
              className="self-start px-4 py-2 text-xs font-semibold bg-[#1E3A8A] hover:bg-[#162C66] text-white cursor-pointer"
            >
              {s.btn}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

export function SupportAndLicenseView({
  db,
  workspaceId = WORKSPACE_ID,
  activeLicense = null,
  isSuperAdmin = false,
  supportConfig = null,
  connectedDevicesCount = 0,
}: {
  db: ErpDatabase;
  workspaceId?: string;
  activeLicense?: LicenseRecord | null;
  isSuperAdmin?: boolean;
  supportConfig?: SupportConfig | null;
  connectedDevicesCount?: number;
}) {
  const waUrl = supportConfig?.whatsappPhone
    ? buildWhatsAppUrl(
        supportConfig.whatsappPhone,
        `السلام عليكم، أحتاج مساعدة بخصوص اشتراك "${db.settings.companyName}" (كود المساحة: ${workspaceId}${activeLicense ? ` — كود الترخيص: ${activeLicense.code}` : ''}).`
      )
    : '';

  return (
    <div className="max-w-[1000px] mx-auto px-4 sm:px-6 py-5 space-y-5">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-5 space-y-3">
          <div className="flex items-center gap-2 text-[#A16207]">
            <ShieldCheck className="w-6 h-6" />
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">بيانات الترخيص والاشتراك</h3>
          </div>
          <div className="space-y-2 text-sm text-slate-700 dark:text-zinc-300">
            <div>
              الجهة المرخص لها: <strong>{db.settings.licensedTo}</strong>
            </div>
            <div>
              اسم المشروع: <strong>{db.settings.companyName}</strong>
            </div>
            <div>
              كود مساحة العمل: <strong className="font-mono-num">{workspaceId}</strong>
            </div>
            <div>
              المستخدم الحالي: <strong>{db.settings.userName}</strong>
            </div>
            {isSuperAdmin ? (
              <div className="text-emerald-700 dark:text-emerald-400 font-semibold">
                حالة النسخة: نسخة المالك الرئيسية (مفتوحة مدى الحياة)
              </div>
            ) : activeLicense ? (
              <>
                <div>
                  الباقة: <strong>{getPlanLabel(activeLicense.plan)}</strong>
                </div>
                <div>
                  الحالة: <strong>{getLicenseStatusLabel(activeLicense)}</strong>
                </div>
                <div>
                  الأجهزة المستخدمة:{' '}
                  <strong className="font-mono-num">
                    {connectedDevicesCount} / {activeLicense.maxDevices}
                  </strong>
                </div>
                <div>
                  تاريخ الانتهاء:{' '}
                  <strong className="font-mono-num">
                    {activeLicense.plan === 'lifetime' || !activeLicense.expiresAt
                      ? 'مدى الحياة'
                      : activeLicense.expiresAt}
                  </strong>
                </div>
                {activeLicense.plan === 'trial' && (
                  <div>
                    التجربة المجانية:{' '}
                    <strong>متبقي {Math.max(0, daysUntilExpiry(activeLicense) ?? 0)} أيام</strong>
                  </div>
                )}
                <div>
                  كود الترخيص: <strong className="font-mono-num">{activeLicense.code}</strong>
                </div>
              </>
            ) : (
              <div>حالة النسخة: نسخة نشطة (مزامنة سحابية فورية بين الأجهزة + عمل بدون إنترنت)</div>
            )}
          </div>
        </div>

        <div className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/10 p-5 space-y-3">
          <div className="flex items-center gap-2 text-[#1E3A8A]">
            <Headphones className="w-6 h-6" />
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">خدمة العملاء والموزعين</h3>
          </div>
          <p className="text-xs text-slate-600 dark:text-zinc-400 leading-relaxed">
            يمكنك تصدير واستعادة النسخة الاحتياطية كاملة في أي وقت من شاشة الإعدادات، أو تصدير
            الأصناف والفواتير والتقارير بصيغة CSV/Excel.
          </p>
          {waUrl && (
            <div className="pt-1 space-y-1.5">
              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full py-2.5 px-4 bg-[#1E3A8A] hover:bg-[#162C66] text-white text-xs font-bold inline-flex items-center justify-center gap-2"
              >
                <MessageCircle className="w-4 h-4" />
                تواصل للتجديد أو الدعم عبر واتساب
              </a>
              <div className="text-[11px] font-mono-num text-slate-500 dark:text-zinc-400 text-center" dir="ltr">
                {supportConfig?.whatsappPhone}
              </div>
            </div>
          )}
          <div className="text-xs text-slate-500 dark:text-zinc-400 font-mono-num">
            ساعات الدعم: {supportConfig?.supportHours || 'يومياً من 09:00 صباحاً حتى 06:00 مساءً'}
          </div>
        </div>
      </div>
    </div>
  );
}
