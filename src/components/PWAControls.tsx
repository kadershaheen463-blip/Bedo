import { useEffect, useState } from 'react';
import { Check, Copy, Download, Laptop, PlusSquare, Share, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { usePWAInstall } from '../hooks/usePWAInstall';
import {
  parseDismissedAt,
  PWA_INSTALL_DISMISSED_KEY,
  shouldShowPWAInstallBanner,
} from '../lib/pwaInstallBanner';

interface PWAInstallButtonProps {
  variant?: 'header' | 'login' | 'banner';
}

export function PWAInstallButton({ variant = 'header' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, isIOSSafari, install } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const isInIframe = typeof window !== 'undefined' && window.self !== window.top;
  const appUrl = typeof window !== 'undefined' ? window.location.origin : '';

  // Do not show install button when already running as an installed standalone app
  if (isInstalled) {
    return null;
  }

  async function handleClick() {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuideModal(true);
  }

  async function handleCopyLink() {
    const urlToCopy = appUrl || window.location.href;
    try {
      await navigator.clipboard.writeText(urlToCopy);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = urlToCopy;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      textarea.remove();
    }
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2500);
  }

  const buttonClass =
    variant === 'banner'
      ? 'min-h-11 w-full px-4 py-2 bg-[#C9A227] hover:bg-[#E5C558] text-[#0B1F4A] text-sm font-extrabold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer shrink-0 sm:w-auto'
      : variant === 'login'
      ? 'px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 border border-white/15 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer'
      : 'px-2.5 py-1 bg-[#1E3A8A] hover:bg-[#162C66] text-white text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer';

  const label = isInstallable
    ? 'تثبيت البرنامج'
    : isIOS
      ? 'تثبيت على آيفون'
      : 'تثبيت على الجهاز';

  return (
    <>
      <button type="button" onClick={handleClick} className={buttonClass}>
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>{label}</span>
      </button>

      {showGuideModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="تثبيت برنامج صقر"
        >
          <div className="w-full max-w-md bg-white dark:bg-zinc-900 text-slate-900 dark:text-white border border-black/15 dark:border-white/15 p-6 space-y-4">
            <div className="flex items-center justify-between gap-3 border-b border-black/10 dark:border-white/10 pb-3">
              <div className="flex items-center gap-2 font-bold text-base">
                {isIOS ? (
                  <Smartphone className="w-5 h-5 text-[#1E3A8A]" />
                ) : (
                  <Laptop className="w-5 h-5 text-[#1E3A8A]" />
                )}
                <span>تثبيت برنامج صقر على جهازك</span>
              </div>
              <button
                type="button"
                onClick={() => setShowGuideModal(false)}
                aria-label="إغلاق"
                className="p-1 text-slate-500 hover:text-rose-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <div className="space-y-3 text-sm text-slate-700 dark:text-zinc-300 leading-relaxed">
                <p className="font-semibold text-slate-900 dark:text-white">
                  لتثبيت التطبيق على الآيفون أو الآيباد ليظهر بأيقونة مستقلة ويعمل بدون إنترنت:
                </p>
                {!isIOSSafari && (
                  <div className="bg-amber-500/15 border border-amber-500/40 p-2.5 text-xs text-amber-800 dark:text-amber-200 font-semibold">
                    لأفضل نتيجة على الآيفون، افتح رابط التطبيق في متصفح <strong>Safari</strong> أولاً ثم اتبع الخطوات بالأسفل.
                  </div>
                )}
                <ol className="space-y-2.5 text-xs sm:text-sm font-medium">
                  <li className="flex items-start gap-2.5 bg-slate-50 dark:bg-zinc-800 p-2.5 border border-black/10 dark:border-white/10">
                    <span className="inline-flex items-center justify-center w-6 h-6 bg-[#A16207] text-white shrink-0">
                      <Share className="w-3.5 h-3.5" />
                    </span>
                    <span>
                      1. اضغط على زر <strong>المشاركة (Share)</strong> أسفل شريط Safari (أو أعلى اليمين في Chrome).
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5 bg-slate-50 dark:bg-zinc-800 p-2.5 border border-black/10 dark:border-white/10">
                    <span className="inline-flex items-center justify-center w-6 h-6 bg-[#1E3A8A] text-white shrink-0">
                      <PlusSquare className="w-3.5 h-3.5" />
                    </span>
                    <span>
                      2. مرّر للأسفل واختر <strong>إضافة إلى الشاشة الرئيسية (Add to Home Screen)</strong>.
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5 bg-slate-50 dark:bg-zinc-800 p-2.5 border border-black/10 dark:border-white/10">
                    <span className="inline-flex items-center justify-center w-6 h-6 bg-slate-800 dark:bg-zinc-700 text-white shrink-0 font-bold text-xs">
                      3
                    </span>
                    <span>
                      اضغط <strong>إضافة (Add)</strong> من أعلى الشاشة، وسيعمل التطبيق كتطبيق كامل على جهازك مع حفظ البيانات بدون إنترنت.
                    </span>
                  </li>
                </ol>
              </div>
            ) : (
              <div className="space-y-3 text-sm text-slate-700 dark:text-zinc-300 leading-relaxed">
                {isInIframe && (
                  <div className="bg-amber-500/15 border border-amber-500/40 p-2.5 text-xs text-amber-800 dark:text-amber-200 font-semibold">
                    أنت الآن داخل نافذة المعاينة. انسخ رابط البرنامج بالأسفل وافتحه مباشرة في متصفح <strong>Chrome</strong> أو <strong>Edge</strong> على اللابتوب ليظهر لك زر التثبيت كبرنامج.
                  </div>
                )}

                <div className="bg-slate-50 dark:bg-zinc-800/80 border border-black/10 dark:border-white/10 p-3 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
                    <Laptop className="w-4 h-4 text-[#1E3A8A]" />
                    <span>على اللابتوب والكمبيوتر (Windows / Mac)</span>
                  </div>
                  <ol className="list-decimal list-inside space-y-1 text-xs font-medium">
                    <li>
                      افتح الرابط المنشور في متصفح <strong>Google Chrome</strong> أو <strong>Microsoft Edge</strong>.
                    </li>
                    <li>
                      اضغط أيقونة التثبيت في شريط العنوان بالأعلى (أو من القائمة ⋮ ← <strong>تثبيت صقر لإدارة الأعمال</strong>).
                    </li>
                    <li>
                      سيُضاف البرنامج بأيقونة مستقلة على سطح المكتب ويعمل في نافذة برنامج منفصلة وبدون إنترنت.
                    </li>
                  </ol>
                </div>

                <div className="bg-slate-50 dark:bg-zinc-800/80 border border-black/10 dark:border-white/10 p-3 space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
                    <Smartphone className="w-4 h-4 text-[#1E3A8A]" />
                    <span>على الموبايل</span>
                  </div>
                  <p className="text-xs font-medium">
                    <strong>أندرويد:</strong> من قائمة المتصفح (⋮) ← <strong>تثبيت التطبيق</strong>.
                    <br />
                    <strong>آيفون:</strong> افتح في Safari ← <strong>مشاركة</strong> ← <strong>إضافة إلى الشاشة الرئيسية</strong>.
                  </p>
                </div>
              </div>
            )}

            <div className="bg-slate-50 dark:bg-zinc-800 border border-black/10 dark:border-white/10 p-2.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[10px] font-semibold text-slate-500 dark:text-zinc-400">
                  رابط البرنامج للإرسال أو الفتح في المتصفح
                </div>
                <div className="text-xs font-mono-num text-slate-800 dark:text-zinc-200 truncate" dir="ltr">
                  {appUrl}
                </div>
              </div>
              <button
                type="button"
                onClick={handleCopyLink}
                className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 dark:bg-zinc-700 dark:hover:bg-zinc-600 text-white text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
              >
                {copiedLink ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span>تم النسخ</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>نسخ الرابط</span>
                  </>
                )}
              </button>
            </div>

            <div className="pt-1 flex justify-end">
              <button
                type="button"
                onClick={() => setShowGuideModal(false)}
                className="px-4 py-2 bg-[#1E3A8A] hover:bg-[#162C66] text-white text-xs font-bold cursor-pointer"
              >
                حسناً
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}


export function PWAInstallBanner() {
  const { isInstalled, isIOS } = usePWAInstall();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let dismissedAt: number | null = null;
    try {
      dismissedAt = parseDismissedAt(localStorage.getItem(PWA_INSTALL_DISMISSED_KEY));
    } catch {
      dismissedAt = null;
    }
    if (!shouldShowPWAInstallBanner({ isInstalled, dismissedAt, now: Date.now() })) {
      setVisible(false);
      return;
    }
    const timer = window.setTimeout(() => setVisible(true), 1200);
    return () => window.clearTimeout(timer);
  }, [isInstalled]);

  if (!visible || isInstalled) return null;

  function dismiss() {
    try {
      localStorage.setItem(PWA_INSTALL_DISMISSED_KEY, String(Date.now()));
    } catch {
      // Ignore storage failures; closing still hides the banner for this visit.
    }
    setVisible(false);
  }

  return (
    <section
      aria-label="تثبيت صقر كتطبيق"
      className="no-print fixed inset-x-3 bottom-3 z-40 mx-auto max-w-xl border border-[#C9A227]/70 bg-[#0B1F4A] text-white shadow-2xl shadow-black/40 sm:inset-x-4 sm:bottom-4"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      <div className="flex flex-wrap items-center gap-3 p-3 sm:flex-nowrap sm:p-4">
        <img
          src="/pwa-192x192.png"
          alt=""
          className="h-12 w-12 shrink-0 border border-white/20 object-cover"
        />
        <div className="min-w-[170px] flex-1">
          <p className="text-sm font-extrabold leading-6 sm:text-base">ثبّت صقر كأبليكيشن</p>
          <p className="text-xs leading-5 text-white/80 sm:text-sm">
            {isIOS
              ? 'أضفه للشاشة الرئيسية من زر المشاركة في Safari، وافتحه بأيقونته الخاصة.'
              : 'أيقونة على جهازك، فتح أسرع، وشغل حتى بدون إنترنت.'}
          </p>
        </div>
        <div className="order-4 w-full sm:order-none sm:w-auto">
          <PWAInstallButton variant="banner" />
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label="إغلاق تنبيه التثبيت"
          className="inline-flex h-11 w-8 shrink-0 cursor-pointer items-center justify-center text-white/70 transition-colors hover:text-white"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
    </section>
  );
}

interface OfflineIndicatorProps {
  pendingSyncCount?: number;
}

export function OfflineIndicator({ pendingSyncCount = 0 }: OfflineIndicatorProps) {
  const isOnline = useOnlineStatus();

  if (isOnline && pendingSyncCount === 0) return null;

  return (
    <div className="no-print fixed bottom-4 left-4 z-50 flex items-center gap-2 bg-amber-600 text-white px-3.5 py-2 text-xs font-semibold border border-black/15">
      <WifiOff className="w-4 h-4 shrink-0" />
      <span>
        {!isOnline
          ? pendingSyncCount > 0
            ? `بدون إنترنت — تم حفظ ${pendingSyncCount} تعديل محلياً وسيُرفع عند عودة الشبكة`
            : 'بدون إنترنت — يمكنك العمل عادي ويتم الحفظ محلياً تلقائياً'
          : `جاري حفظ ومزامنة ${pendingSyncCount} تعديل مع السحابة...`}
      </span>
    </div>
  );
}
