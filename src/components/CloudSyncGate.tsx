import { useEffect, useState } from 'react';
import { User, signInWithPopup, signOut } from 'firebase/auth';
import { doc, getDoc, onSnapshot } from 'firebase/firestore';
import {
  Ban,
  Building2,
  CheckCircle2,
  Clock,
  Cloud,
  Database,
  KeyRound,
  Loader2,
  LogIn,
  LogOut,
  MessageCircle,
  RefreshCw,
  Send,
  ShieldAlert,
  UserPlus,
} from 'lucide-react';
import { auth, db, googleProvider } from '../firebase';
import {
  WORKSPACE_ID,
  initializeCloudWorkspace,
  isBootstrappedOwnerEmail,
  sendJoinRequest,
} from '../lib/firebaseSync';
import {
  LicenseRecord,
  SupportConfig,
  activateLicenseAndCreateWorkspace,
  buildWhatsAppUrl,
  normalizeLicenseCode,
  renewWorkspaceLicense,
  startFreeTrialAndCreateWorkspace,
  saveMemberUserProfile,
} from '../lib/licensing';
import { createSeedDatabase, loadDatabase, saveActiveWorkspaceId } from '../store/erpStore';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { SahlBrandIcon } from './ErpLogo';
import { PWAInstallButton } from './PWAControls';

export type LicenseGateStatus = 'ok' | 'needs_activation' | 'suspended' | 'expired';

interface CloudSyncGateProps {
  firebaseUser: User | null;
  authReady: boolean;
  activeWorkspaceId: string;
  workspaceExists: boolean;
  isAuthorized: boolean;
  checkingAccess: boolean;
  cloudOffline?: boolean;
  canContinueOffline?: boolean;
  licenseGateStatus?: LicenseGateStatus;
  activeLicense?: LicenseRecord | null;
  isWorkspaceOwnerRole?: boolean;
  supportConfig?: SupportConfig | null;
  onContinueOffline?: () => void;
  onRetryConnection: () => void;
  onWorkspaceSelected: (wsId: string) => void;
  onAccessGranted: () => void;
}

function mapLicenseError(err: unknown): string {
  const code = err instanceof Error ? err.message : String(err || '');
  if (code.includes('INVALID_CODE')) return 'يرجى إدخال كود ترخيص صحيح (مثال: SHN-XXXX-XXXX-XXXX).';
  if (code.includes('NOT_FOUND')) return 'كود الترخيص غير موجود. تأكد من كتابته بشكل صحيح.';
  if (code.includes('TRIAL_ALREADY_USED')) return 'استخدمت التجربة المجانية بالفعل على هذا الحساب. فعّل اشتراكًا بكود أو تواصل مع الدعم.';
  if (code.includes('ALREADY_USED')) return 'هذا الكود مستخدم أو موقوف بالفعل. تواصل مع الموزع للحصول على كود جديد.';
  if (code.toLowerCase().includes('permission')) {
    return 'تم رفض العملية. تأكد أن الكود متاح وغير مستخدم وأن حساب Google موثّق.';
  }
  return 'تعذر تفعيل كود الترخيص. تحقق من الاتصال بالإنترنت وحاول مرة أخرى.';
}

export function CloudSyncGate({
  firebaseUser,
  authReady,
  activeWorkspaceId,
  workspaceExists,
  isAuthorized,
  checkingAccess,
  cloudOffline = false,
  canContinueOffline = false,
  licenseGateStatus = 'ok',
  activeLicense = null,
  isWorkspaceOwnerRole = false,
  supportConfig = null,
  onContinueOffline,
  onRetryConnection,
  onWorkspaceSelected,
  onAccessGranted,
}: CloudSyncGateProps) {
  const isOnline = useOnlineStatus();
  const [authError, setAuthError] = useState('');
  const [busy, setBusy] = useState(false);

  // Onboarding mode for new non-owner accounts
  const [onboardingMode, setOnboardingMode] = useState<'trial' | 'activate' | 'join'>('trial');
  const [licenseCode, setLicenseCode] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [includeSampleCatalog, setIncludeSampleCatalog] = useState(false);

  // Employee join request fields
  const [joinWorkspaceId, setJoinWorkspaceId] = useState(
    activeWorkspaceId && activeWorkspaceId !== WORKSPACE_ID ? activeWorkspaceId : ''
  );
  const [reqName, setReqName] = useState(firebaseUser?.displayName || '');
  const [reqRole, setReqRole] = useState<'cashier' | 'warehouse'>('cashier');
  const [reqSent, setReqSent] = useState(false);
  const [watchingJoinWsId, setWatchingJoinWsId] = useState('');

  // Renewal code (for expired licenses)
  const [renewCode, setRenewCode] = useState('');
  const [renewSuccess, setRenewSuccess] = useState('');

  useEffect(() => {
    if (firebaseUser?.displayName && !reqName) {
      setReqName(firebaseUser.displayName);
    }
  }, [firebaseUser?.displayName, reqName]);

  // Listen for approval when an existing workspace member is pending approval
  useEffect(() => {
    if (!authReady || !firebaseUser) return;
    const targetWs =
      watchingJoinWsId || (workspaceExists && !isAuthorized && licenseGateStatus === 'ok' ? activeWorkspaceId : '');
    if (!targetWs) return;

    let cancelled = false;
    void getDoc(doc(db, 'workspaces', targetWs, 'joinRequests', firebaseUser.uid))
      .then((snap) => {
        if (!cancelled && snap.exists()) {
          setReqSent(true);
        }
      })
      .catch(() => {
        // ignore if denied
      });

    const unsub = onSnapshot(
      doc(db, 'workspaces', targetWs, 'members', firebaseUser.uid),
      (snap) => {
        if (snap.exists()) {
          void (async () => {
            try {
              await saveMemberUserProfile(firebaseUser, targetWs, reqName || firebaseUser.displayName || 'موظف');
            } catch {
              // ignore if profile already matches
            }
            saveActiveWorkspaceId(targetWs);
            onWorkspaceSelected(targetWs);
            onAccessGranted();
          })();
        }
      },
      () => {
        // ignore transient listener error before approval
      }
    );

    return () => {
      cancelled = true;
      unsub();
    };
  }, [
    authReady,
    firebaseUser,
    watchingJoinWsId,
    workspaceExists,
    isAuthorized,
    licenseGateStatus,
    activeWorkspaceId,
    reqName,
    onWorkspaceSelected,
    onAccessGranted,
  ]);

  async function handleGoogleSignIn() {
    setAuthError('');
    setBusy(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('popup-closed-by-user') || msg.includes('cancelled-popup-request')) {
        setAuthError('تم إغلاق نافذة تسجيل الدخول قبل إتمام العملية.');
      } else if (msg.includes('popup-blocked')) {
        setAuthError('المتصفح منع النافذة المنبثقة. يرجى السماح بالنوافذ المنبثقة لهذا الموقع ثم المحاولة مجدداً.');
      } else {
        setAuthError('تعذر تسجيل الدخول بحساب Google. تأكد من السماح بالنوافذ المنبثقة ثم حاول مجدداً.');
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleInitOwnerWorkspace(mode: 'local_or_seed' | 'empty') {
    if (!firebaseUser) return;
    setAuthError('');
    setBusy(true);
    try {
      const base = mode === 'local_or_seed' ? loadDatabase(WORKSPACE_ID) : createSeedDatabase();
      const initialData =
        mode === 'empty'
          ? {
              ...base,
              items: [],
              accounts: base.accounts.filter((a) => a.id === 'acc_cash_cust'),
              invoices: [],
              vouchers: [],
              warehouseOps: [],
              installmentPlans: [],
            }
          : base;

      await initializeCloudWorkspace(
        WORKSPACE_ID,
        firebaseUser,
        initialData,
        mode === 'local_or_seed'
      );
      saveActiveWorkspaceId(WORKSPACE_ID);
      onWorkspaceSelected(WORKSPACE_ID);
      onAccessGranted();
    } catch {
      setAuthError('تعذر إنشاء مساحة العمل السحابية. يرجى المحاولة مرة أخرى.');
    } finally {
      setBusy(false);
    }
  }

  function buildInitialData() {
    const seed = createSeedDatabase();
    return {
      ...seed,
      settings: {
        ...seed.settings,
        companyName: companyName.trim(),
        licensedTo: companyName.trim(),
        openingCashBalance: 0,
      },
      users: seed.users.map((u) =>
        u.id === 'usr_admin' ? { ...u, name: firebaseUser?.displayName || 'مدير النظام' } : u
      ),
      warehouses: [seed.warehouses[0]],
      treasuryAccounts: seed.treasuryAccounts.map((t) => ({ ...t, openingBalance: 0 })),
      items: includeSampleCatalog ? seed.items : [],
      accounts: seed.accounts.filter((a) => a.id === 'acc_cash_cust'),
      invoices: [],
      vouchers: [],
      warehouseOps: [],
      installmentPlans: [],
    };
  }

  async function handleStartFreeTrial(e: React.FormEvent) {
    e.preventDefault();
    if (!firebaseUser) return;
    if (!companyName.trim()) {
      setAuthError('يرجى كتابة اسم الشركة أو المحل.');
      return;
    }
    setAuthError('');
    setBusy(true);
    try {
      const { workspaceId: newWsId } = await startFreeTrialAndCreateWorkspace(
        firebaseUser,
        companyName.trim(),
        buildInitialData(),
        includeSampleCatalog
      );
      saveActiveWorkspaceId(newWsId);
      onWorkspaceSelected(newWsId);
      onAccessGranted();
    } catch (err) {
      setAuthError(mapLicenseError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleActivateLicense(e: React.FormEvent) {
    e.preventDefault();
    if (!firebaseUser) return;
    const cleanCode = normalizeLicenseCode(licenseCode);
    if (!cleanCode || cleanCode.length < 6) {
      setAuthError('يرجى إدخال كود ترخيص صحيح.');
      return;
    }
    if (!companyName.trim()) {
      setAuthError('يرجى كتابة اسم الشركة أو المحل.');
      return;
    }
    setAuthError('');
    setBusy(true);
    try {
      const { workspaceId: newWsId } = await activateLicenseAndCreateWorkspace(
        firebaseUser,
        cleanCode,
        companyName.trim(),
        buildInitialData(),
        includeSampleCatalog
      );
      saveActiveWorkspaceId(newWsId);
      onWorkspaceSelected(newWsId);
      onAccessGranted();
    } catch (err) {
      setAuthError(mapLicenseError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSendJoinRequest(e: React.FormEvent, explicitWsId?: string) {
    e.preventDefault();
    if (!firebaseUser) return;
    const targetWs = (explicitWsId ?? joinWorkspaceId).trim().replace(/[^a-zA-Z0-9_\-]/g, '');
    if (!targetWs) {
      setAuthError('يرجى إدخال كود مساحة العمل الخاص بالشركة.');
      return;
    }
    setAuthError('');
    setBusy(true);
    try {
      await sendJoinRequest(targetWs, firebaseUser, reqName, reqRole);
      setWatchingJoinWsId(targetWs);
      setReqSent(true);
    } catch {
      setAuthError('تعذر إرسال طلب الانضمام. تأكد من صحة كود مساحة العمل وأن الشركة مفعّلة.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRenewLicense(e: React.FormEvent) {
    e.preventDefault();
    if (!firebaseUser || !activeWorkspaceId) return;
    setAuthError('');
    setRenewSuccess('');
    setBusy(true);
    try {
      await renewWorkspaceLicense(firebaseUser, activeWorkspaceId, renewCode);
      setRenewSuccess('تم تجديد الاشتراك بنجاح! جاري فتح النظام...');
      setRenewCode('');
      setTimeout(() => {
        onAccessGranted();
      }, 600);
    } catch (err) {
      setAuthError(mapLicenseError(err));
    } finally {
      setBusy(false);
    }
  }

  if (!authReady || checkingAccess) {
    return (
      <div
        dir="rtl"
        className="min-h-screen workspace-textured-dark text-white flex items-center justify-center p-6"
      >
        <div className="bg-zinc-900 border border-white/15 px-6 py-5 space-y-4 max-w-sm w-full">
          <div className="flex items-center gap-3 text-sm font-semibold">
            <Loader2 className="w-5 h-5 animate-spin text-[#E5C558] shrink-0" />
            <span>جاري التحقق من الحساب والترخيص...</span>
          </div>
          {onContinueOffline && (
            <button
              type="button"
              onClick={onContinueOffline}
              className="w-full py-2 bg-zinc-800 hover:bg-zinc-700 border border-white/15 text-zinc-100 text-xs font-bold cursor-pointer"
            >
              الدخول والعمل بدون إنترنت الآن
            </button>
          )}
        </div>
      </div>
    );
  }

  // 1. Not signed in with Google yet
  if (!firebaseUser) {
    return (
      <div
        dir="rtl"
        className="min-h-screen workspace-textured-dark text-white flex items-center justify-center p-4 sm:p-8"
      >
        <div className="w-full max-w-2xl bg-zinc-900 border border-white/15 p-6 sm:p-8 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 bg-[#1E3A8A] text-white flex items-center justify-center">
                <SahlBrandIcon className="w-8 h-8" />
              </div>
              <div>
                <h1 className="text-xl font-bold text-white">صقر لإدارة الأعمال — النسخة السحابية</h1>
                <p className="text-xs text-zinc-400 mt-0.5">
                  نظام محاسبة ومخازن وفواتير معزول لكل شركة مع مزامنة فورية بين الكمبيوتر والهاتف
                </p>
              </div>
            </div>
            <PWAInstallButton variant="login" />
          </div>

          <div className="bg-zinc-800/80 border border-white/10 p-4 space-y-2 text-xs text-zinc-300 leading-relaxed">
            <div className="flex items-center gap-2 text-[#E5C558] font-bold">
              <Cloud className="w-4 h-4" />
              <span>جرّب صقر مجانًا 10 أيام أو فعّل اشتراكك</span>
            </div>
            <p>
              سجّل بحساب Google لبدء تجربة مجانية 10 أيام لشركة جديدة، أو لربط هذا الجهاز بشركتك، أو
              لتفعيل اشتراك بكود ترخيص، أو للانضمام كموظف إلى شركة مفعّلة. بعد التجربة: 199 جنيهًا
              شهريًا أو 1,990 سنويًا أو 5,990 مدى الحياة.
            </p>
          </div>

          {authError && (
            <div className="flex items-center gap-2 text-xs font-semibold text-rose-400 bg-rose-500/10 border border-rose-500/30 px-3 py-2">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>{authError}</span>
            </div>
          )}

          <div className="space-y-2.5">
            {isOnline && (
              <button
                type="button"
                disabled={busy}
                onClick={handleGoogleSignIn}
                className="w-full py-3 bg-[#1E3A8A] hover:bg-[#162C66] text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogIn className="w-4 h-4" />}
                متابعة بحساب Google
              </button>
            )}

            {onContinueOffline && (
              <button
                type="button"
                onClick={onContinueOffline}
                className={`w-full py-3 text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                  isOnline
                    ? 'bg-zinc-800 hover:bg-zinc-700 border border-white/15 text-zinc-100'
                    : 'bg-[#1E3A8A] hover:bg-[#162C66] text-white'
                }`}
              >
                العمل بدون إنترنت الآن (الحفظ محلياً والمزامنة لاحقاً)
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // 1b. Transient offline / network issue while verifying workspace
  if (cloudOffline) {
    return (
      <div
        dir="rtl"
        className="min-h-screen workspace-textured-dark text-white flex items-center justify-center p-4 sm:p-8"
      >
        <div className="w-full max-w-lg bg-zinc-900 border border-amber-500/40 p-6 space-y-5">
          <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-3">
            <div className="flex items-center gap-2.5 text-amber-400">
              <ShieldAlert className="w-6 h-6 shrink-0" />
              <div>
                <h2 className="text-base font-bold text-white">تعذر الوصول للخادم السحابي</h2>
                <p className="text-xs text-zinc-400">{firebaseUser.email}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void signOut(auth)}
              className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              خروج
            </button>
          </div>
          <p className="text-xs text-zinc-300 leading-relaxed">
            لم يتمكن المتصفح من الاتصال بقاعدة البيانات السحابية خلال المهلة المحددة. تأكد من استقرار
            اتصال الإنترنت ثم أعد المحاولة.
          </p>
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={onRetryConnection}
              className="w-full py-2.5 bg-[#1E3A8A] hover:bg-[#162C66] text-white text-sm font-bold cursor-pointer"
            >
              إعادة المحاولة الآن
            </button>
            {onContinueOffline && (canContinueOffline || !isOnline || cloudOffline) && (
              <button
                type="button"
                onClick={onContinueOffline}
                className="w-full py-2.5 bg-zinc-800 hover:bg-zinc-700 border border-white/15 text-zinc-100 text-xs font-bold cursor-pointer"
              >
                العمل بدون إنترنت الآن (تُحفظ البيانات وتُرفع تلقائياً عند عودة النت)
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // 1c. Suspended or Expired License Screen (buyers only)
  if (licenseGateStatus === 'suspended' || licenseGateStatus === 'expired') {
    const isSuspended = licenseGateStatus === 'suspended';
    return (
      <div
        dir="rtl"
        className="min-h-screen workspace-textured-dark text-white flex items-center justify-center p-4 sm:p-8"
      >
        <div className="w-full max-w-lg bg-zinc-900 border border-rose-500/40 p-6 space-y-5">
          <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-3">
            <div className="flex items-center gap-2.5 text-rose-400">
              {isSuspended ? <Ban className="w-6 h-6 shrink-0" /> : <Clock className="w-6 h-6 shrink-0" />}
              <div>
                <h2 className="text-base font-bold text-white">
                  {isSuspended ? 'تم إيقاف هذا الترخيص مؤقتاً' : activeLicense?.plan === 'trial' ? 'انتهت التجربة المجانية' : 'انتهت صلاحية الاشتراك'}
                </h2>
                <p className="text-xs text-zinc-400">{firebaseUser.email}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void signOut(auth)}
              className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              خروج
            </button>
          </div>

          <div className="text-xs text-zinc-300 leading-relaxed space-y-1.5 bg-zinc-800/70 border border-white/10 p-3.5">
            {isSuspended ? (
              <p>
                تم تعليق ترخيص هذه الشركة من قِبل الإدارة. بيانات شركتك محفوظة بالكامل ولن يتم حذفها.
                يرجى التواصل مع الدعم الفني أو الموزع لإعادة التفعيل.
              </p>
            ) : (
              <p>
                {activeLicense?.plan === 'trial' ? 'انتهت تجربتك المجانية (10 أيام) بتاريخ ' : 'انتهت مدة ترخيص شركتك بتاريخ '}
                <strong className="font-mono-num text-amber-300">{activeLicense?.expiresAt || 'غير محدد'}</strong>.
                بياناتك محفوظة بأمان، أدخل كود اشتراك جديد بالأسفل لاستكمال العمل فوراً (199 جنيهًا شهريًا أو 1,990 سنويًا أو 5,990 مدى الحياة).
              </p>
            )}
            {activeLicense?.code && (
              <div className="font-mono-num text-[11px] text-zinc-400">
                الكود الحالي: {activeLicense.code}
              </div>
            )}
          </div>

          {!isSuspended && isWorkspaceOwnerRole && (
            <form onSubmit={handleRenewLicense} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1">
                  كود تجديد الاشتراك الجديد
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={renewCode}
                  onChange={(e) => setRenewCode(e.target.value.toUpperCase())}
                  placeholder="SHN-XXXX-XXXX-XXXX"
                  className="w-full px-3 py-2 text-sm font-mono-num bg-zinc-800 border border-white/15 text-white text-center tracking-wider"
                  required
                />
              </div>

              {authError && (
                <div className="flex items-center gap-2 text-xs font-semibold text-rose-400 bg-rose-500/10 border border-rose-500/30 px-3 py-2">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>{authError}</span>
                </div>
              )}

              {renewSuccess && (
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 px-3 py-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{renewSuccess}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 bg-[#1E3A8A] hover:bg-[#162C66] text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}
                تجديد الاشتراك الآن
              </button>
            </form>
          )}

          <button
            type="button"
            onClick={onRetryConnection}
            className="w-full py-2 bg-zinc-800 hover:bg-zinc-700 border border-white/15 text-zinc-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            إعادة التحقق من حالة الاشتراك
          </button>

          {supportConfig?.whatsappPhone && (
            <a
              href={buildWhatsAppUrl(
                supportConfig.whatsappPhone,
                isSuspended
                  ? `السلام عليكم، أرجو المساعدة في إعادة تفعيل ترخيص ${activeLicense?.code || activeWorkspaceId} (${firebaseUser.email || ''}).`
                  : `السلام عليكم، أرغب في تجديد اشتراك نظام صقر للترخيص ${activeLicense?.code || activeWorkspaceId} (${firebaseUser.email || ''}).`
              )}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full py-2.5 bg-[#1E3A8A] hover:bg-[#162C66] text-white text-xs font-bold inline-flex items-center justify-center gap-2"
            >
              <MessageCircle className="w-4 h-4" />
              {isSuspended ? 'تواصل عبر واتساب لإعادة التفعيل' : 'تواصل عبر واتساب لتجديد الاشتراك'}
            </a>
          )}
        </div>
      </div>
    );
  }

  // 2. Super-admin owner workspace doesn't exist yet -> Initialize shaheen_main
  if (isBootstrappedOwnerEmail(firebaseUser) && !workspaceExists) {
    return (
      <div
        dir="rtl"
        className="min-h-screen workspace-textured-dark text-white flex items-center justify-center p-4 sm:p-8"
      >
        <div className="w-full max-w-2xl bg-zinc-900 border border-white/15 p-6 sm:p-8 space-y-5">
          <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-4">
            <div className="flex items-center gap-3">
              <Database className="w-7 h-7 text-[#E5C558]" />
              <div>
                <h2 className="text-lg font-bold">تهيئة قاعدة بيانات صقر الرئيسية</h2>
                <p className="text-xs text-zinc-400">الحساب المتصل: {firebaseUser.email}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void signOut(auth)}
              className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              تغيير الحساب
            </button>
          </div>

          <div className="space-y-4">
            <p className="text-sm text-zinc-300 leading-relaxed">
              أهلاً بك يا صاحب النظام. اختر طريقة بدء البيانات لمساحة عملك الرئيسية:
            </p>

            {authError && (
              <div className="flex items-center gap-2 text-xs font-semibold text-rose-400 bg-rose-500/10 border border-rose-500/30 px-3 py-2">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>{authError}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleInitOwnerWorkspace('local_or_seed')}
                className="p-4 bg-[#1E3A8A] hover:bg-[#162C66] text-white text-right space-y-1 cursor-pointer disabled:opacity-50"
              >
                <div className="font-bold text-sm flex items-center gap-2">
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Cloud className="w-4 h-4" />}
                  رفع دليل السباكة والبيانات الحالية للسحابة
                </div>
                <div className="text-xs text-white/85">
                  يرفع الأصناف والحسابات والفواتير الموجودة لتظهر للجميع فوراً.
                </div>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleInitOwnerWorkspace('empty')}
                className="p-4 bg-zinc-800 hover:bg-zinc-700 border border-white/15 text-white text-right space-y-1 cursor-pointer disabled:opacity-50"
              >
                <div className="font-bold text-sm">بدء مساحة عمل فارغة</div>
                <div className="text-xs text-zinc-300">
                  إنشاء المخازن والخزينة الأساسية فقط وإضافة الأصناف يدوياً من الصفر.
                </div>
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 3. New non-owner user with no profile -> Activate License OR Join Existing Company
  if (licenseGateStatus === 'needs_activation' || (!workspaceExists && !isBootstrappedOwnerEmail(firebaseUser))) {
    return (
      <div
        dir="rtl"
        className="min-h-screen workspace-textured-dark text-white flex items-center justify-center p-4 sm:p-8"
      >
        <div className="w-full max-w-xl bg-zinc-900 border border-white/15 p-6 sm:p-7 space-y-5">
          <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 bg-[#1E3A8A] text-white flex items-center justify-center">
                <SahlBrandIcon className="w-6 h-6" />
              </div>
              <div>
                <h2 className="text-base font-bold">مرحباً بك في صقر لإدارة الأعمال</h2>
                <p className="text-xs text-zinc-400">{firebaseUser.email}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void signOut(auth)}
              className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              خروج
            </button>
          </div>

          {/* Mode Tabs */}
          <div className="grid grid-cols-3 border border-white/15 bg-zinc-800/60">
            <button
              type="button"
              onClick={() => {
                setOnboardingMode('trial');
                setAuthError('');
                setReqSent(false);
              }}
              className={`py-2.5 px-2 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                onboardingMode === 'trial'
                  ? 'bg-[#A16207] text-white'
                  : 'text-zinc-300 hover:bg-zinc-700/60'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              تجربة مجانية 10 أيام
            </button>
            <button
              type="button"
              onClick={() => {
                setOnboardingMode('activate');
                setAuthError('');
                setReqSent(false);
              }}
              className={`py-2.5 px-3 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                onboardingMode === 'activate'
                  ? 'bg-[#1E3A8A] text-white'
                  : 'text-zinc-300 hover:bg-zinc-700/60'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              تفعيل بكود
            </button>
            <button
              type="button"
              onClick={() => {
                setOnboardingMode('join');
                setAuthError('');
              }}
              className={`py-2.5 px-3 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                onboardingMode === 'join'
                  ? 'bg-[#A16207] text-white'
                  : 'text-zinc-300 hover:bg-zinc-700/60'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" />
              انضمام كموظف
            </button>
          </div>

          {onboardingMode === 'trial' ? (
            <form onSubmit={handleStartFreeTrial} className="space-y-4">
              <div className="bg-[#A16207]/15 border border-[#A16207]/50 p-3.5 text-xs text-zinc-200 leading-relaxed">
                <strong className="text-[#E5C558] block text-sm">10 أيام سماح مجانًا لأي مستخدم جديد</strong>
                جرّب صقر كاملًا دون كود أو دفع. سيظهر لك عدد الأيام المتبقية وتنبيه قبل انتهاء
                التجربة، وبعدها الاشتراك 199 جنيهًا شهريًا أو 1,990 سنويًا أو 5,990 مدى الحياة.
              </div>

              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1">اسم الشركة أو المحل</label>
                <input
                  type="text"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="مثال: شركة النور للتجارة"
                  className="w-full px-3 py-2 text-sm bg-zinc-800 border border-white/15 text-white"
                  required
                />
              </div>

              <label className="flex items-start gap-2.5 p-3 bg-zinc-800/70 border border-white/10 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeSampleCatalog}
                  onChange={(e) => setIncludeSampleCatalog(e.target.checked)}
                  className="mt-0.5 accent-[#A16207]"
                />
                <span>
                  <strong className="text-white block">إضافة دليل أصناف تجريبي (سباكة)</strong>
                  اتركها غير محددة إذا كنت تريد البدء بقاعدة بيانات فارغة تماماً لإدخال أصنافك الخاصة.
                </span>
              </label>

              {authError && (
                <div className="flex items-center gap-2 text-xs font-semibold text-rose-400 bg-rose-500/10 border border-rose-500/30 px-3 py-2">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>{authError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 bg-[#A16207] hover:bg-[#854D0E] text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Clock className="w-4 h-4" />}
                ابدأ التجربة المجانية 10 أيام
              </button>
            </form>
          ) : onboardingMode === 'activate' ? (
            <form onSubmit={handleActivateLicense} className="space-y-4">
              <p className="text-xs text-zinc-300 leading-relaxed">
                أدخل كود الترخيص الذي حصلت عليه لإنشاء مساحة عمل سحابية مستقلة خاصة بشركتك وبياناتك
                فقط (لا يراها أي عميل آخر).
              </p>

              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1">كود الترخيص</label>
                <input
                  type="text"
                  dir="ltr"
                  value={licenseCode}
                  onChange={(e) => setLicenseCode(e.target.value.toUpperCase())}
                  placeholder="SHN-XXXX-XXXX-XXXX"
                  className="w-full px-3 py-2.5 text-sm font-mono-num bg-zinc-800 border border-white/15 text-white text-center tracking-wider"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1">اسم الشركة أو المحل</label>
                <input
                  type="text"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="مثال: شركة النور للتجارة"
                  className="w-full px-3 py-2 text-sm bg-zinc-800 border border-white/15 text-white"
                  required
                />
              </div>

              <label className="flex items-start gap-2.5 p-3 bg-zinc-800/70 border border-white/10 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeSampleCatalog}
                  onChange={(e) => setIncludeSampleCatalog(e.target.checked)}
                  className="mt-0.5 accent-[#1E3A8A]"
                />
                <span>
                  <strong className="text-white block">إضافة دليل أصناف تجريبي (سباكة)</strong>
                  اتركها غير محددة إذا كنت تريد البدء بقاعدة بيانات فارغة تماماً لإدخال أصنافك الخاصة.
                </span>
              </label>

              {authError && (
                <div className="flex items-center gap-2 text-xs font-semibold text-rose-400 bg-rose-500/10 border border-rose-500/30 px-3 py-2">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>{authError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 bg-[#1E3A8A] hover:bg-[#162C66] text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Building2 className="w-4 h-4" />}
                تفعيل وإنشاء مساحة عمل الشركة
              </button>
            </form>
          ) : reqSent ? (
            <div className="space-y-3 bg-emerald-500/10 border border-emerald-500/30 p-4 text-sm">
              <div className="flex items-center gap-2 font-bold text-emerald-400">
                <CheckCircle2 className="w-5 h-5" />
                تم إرسال طلب الانضمام بنجاح
              </div>
              <p className="text-xs text-zinc-300 leading-relaxed">
                في انتظار موافقة مدير الشركة (<span className="font-mono-num">{watchingJoinWsId || joinWorkspaceId}</span>)
                من شاشة «الإعدادات &gt; المزامنة السحابية والأجهزة المتصلة». بمجرد الموافقة سيفتح
                البرنامج تلقائياً على هذا الجهاز.
              </p>
            </div>
          ) : (
            <form onSubmit={(e) => void handleSendJoinRequest(e)} className="space-y-4">
              <p className="text-xs text-zinc-300 leading-relaxed">
                اطلب «كود مساحة العمل» من صاحب الشركة (يظهر في شاشة الإعدادات لديه) ثم أرسل طلب انضمام:
              </p>

              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1">
                  كود مساحة العمل الخاص بالشركة
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={joinWorkspaceId}
                  onChange={(e) => setJoinWorkspaceId(e.target.value)}
                  placeholder="مثال: ws_abc123_..."
                  className="w-full px-3 py-2 text-sm font-mono-num bg-zinc-800 border border-white/15 text-white text-center"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1">اسمك</label>
                <input
                  type="text"
                  value={reqName}
                  onChange={(e) => setReqName(e.target.value)}
                  placeholder="مثال: أحمد - مبيعات"
                  className="w-full px-3 py-2 text-sm bg-zinc-800 border border-white/15 text-white"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1">الدور المطلوب</label>
                <select
                  value={reqRole}
                  onChange={(e) => setReqRole(e.target.value as 'cashier' | 'warehouse')}
                  className="w-full px-3 py-2 text-sm bg-zinc-800 border border-white/15 text-white"
                >
                  <option value="cashier">كاشير ومبيعات</option>
                  <option value="warehouse">أمين مخزن</option>
                </select>
              </div>

              {authError && (
                <div className="flex items-center gap-2 text-xs font-semibold text-rose-400 bg-rose-500/10 border border-rose-500/30 px-3 py-2">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>{authError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 bg-[#A16207] hover:bg-[#854D0E] text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                إرسال طلب الانضمام
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  // 4. Existing workspace bound to user, waiting for member approval
  return (
    <div
      dir="rtl"
      className="min-h-screen workspace-textured-dark text-white flex items-center justify-center p-4 sm:p-8"
    >
      <div className="w-full max-w-lg bg-zinc-900 border border-white/15 p-6 space-y-5">
        <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-3">
          <div className="flex items-center gap-2.5">
            <UserPlus className="w-6 h-6 text-[#A16207]" />
            <div>
              <h2 className="text-base font-bold">طلب الانضمام لفريق العمل</h2>
              <p className="text-xs text-zinc-400">
                {firebaseUser.email} — <span className="font-mono-num">{activeWorkspaceId}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void signOut(auth)}
            className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            خروج
          </button>
        </div>

        {reqSent ? (
          <div className="space-y-3 bg-emerald-500/10 border border-emerald-500/30 p-4 text-sm">
            <div className="flex items-center gap-2 font-bold text-emerald-400">
              <CheckCircle2 className="w-5 h-5" />
              تم إرسال طلب الانضمام بنجاح
            </div>
            <p className="text-xs text-zinc-300 leading-relaxed">
              في انتظار موافقة مدير الشركة من شاشة «إعداد صقر &gt; المزامنة السحابية والأجهزة
              المتصلة». بمجرد الموافقة سيفتح البرنامج تلقائياً دون الحاجة لتحديث الصفحة.
            </p>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSendJoinRequest(e, activeWorkspaceId)} className="space-y-4">
            <p className="text-xs text-zinc-300 leading-relaxed">
              هذا الجهاز غير مضاف بعد لقائمة الفريق المصرح له بمزامنة بيانات الشركة. أرسل طلب انضمام
              ليتم تفعيلك من حساب مدير الشركة:
            </p>

            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1">الاسم</label>
              <input
                type="text"
                value={reqName}
                onChange={(e) => setReqName(e.target.value)}
                placeholder="مثال: أحمد - مبيعات"
                className="w-full px-3 py-2 text-sm bg-zinc-800 border border-white/15 text-white"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1">الدور المطلوب</label>
              <select
                value={reqRole}
                onChange={(e) => setReqRole(e.target.value as 'cashier' | 'warehouse')}
                className="w-full px-3 py-2 text-sm bg-zinc-800 border border-white/15 text-white"
              >
                <option value="cashier">كاشير ومبيعات</option>
                <option value="warehouse">أمين مخزن</option>
              </select>
            </div>

            {authError && (
              <div className="flex items-center gap-2 text-xs font-semibold text-rose-400 bg-rose-500/10 border border-rose-500/30 px-3 py-2">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>{authError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 bg-[#A16207] hover:bg-[#854D0E] text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              إرسال طلب الانضمام
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
