import { useMemo, useState } from 'react';
import { Briefcase, Cloud, KeyRound, LogIn, ShieldAlert, UserCheck } from 'lucide-react';
import { getRoleLabel } from '../store/erpStore';
import { ErpDatabase, StaffUser } from '../types/erp';
import { SahlBrandIcon } from './ErpLogo';
import { PWAInstallButton } from './PWAControls';

interface LoginScreenProps {
  db: ErpDatabase;
  onLoginSuccess: (user: StaffUser) => void;
  cloudEmail?: string | null;
  onCloudSignOut?: () => void;
}

export function LoginScreen({ db, onLoginSuccess, cloudEmail, onCloudSignOut }: LoginScreenProps) {
  const [loginKind, setLoginKind] = useState<'owner' | 'employee'>('owner');

  const ownerUsers = useMemo(
    () => db.users.filter((u) => u.role === 'admin'),
    [db.users]
  );
  const employeeUsers = useMemo(
    () => db.users.filter((u) => u.role !== 'admin'),
    [db.users]
  );

  const availableUsers = loginKind === 'owner' ? ownerUsers : employeeUsers;

  const [selectedUserId, setSelectedUserId] = useState<string>(
    () => ownerUsers[0]?.id || db.users[0]?.id || ''
  );
  const [pin, setPin] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  function handleKindSwitch(kind: 'owner' | 'employee') {
    setLoginKind(kind);
    const list = kind === 'owner' ? ownerUsers : employeeUsers;
    setSelectedUserId(list[0]?.id || '');
    setPin('');
    setErrorMsg('');
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const user = availableUsers.find((u) => u.id === selectedUserId) || availableUsers[0];
    if (!user) {
      setErrorMsg('لا يوجد حساب مسجل لهذا الدور حالياً.');
      return;
    }
    if (pin.trim() !== user.pin) {
      setErrorMsg('رمز الدخول غير صحيح، يرجى التأكد وإعادة المحاولة.');
      return;
    }
    setErrorMsg('');
    onLoginSuccess(user);
  }

  return (
    <div className="min-h-screen workspace-textured-dark text-white flex items-center justify-center p-4 sm:p-8">
      <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 border border-white/15 bg-zinc-900/95">
        {/* Right Brand Panel */}
        <div className="lg:col-span-5 bg-[#1E3A8A] text-white p-8 flex flex-col justify-between gap-8">
          <div className="space-y-4">
            <div className="w-16 h-16 bg-black/15 flex items-center justify-center">
              <SahlBrandIcon className="w-11 h-11" />
            </div>
            <div>
              <h1 className="text-3xl font-bold leading-tight text-balance">
                {db.settings.companyName} لإدارة الأعمال
              </h1>
              <p className="text-sm text-white/90 mt-2 leading-relaxed">
                بوابة الدخول الموحدة لإدارة المبيعات والمخازن والخزينة والحسابات والتقسيط.
              </p>
            </div>
          </div>

          <div className="space-y-2 border-t border-white/25 pt-4 text-xs text-white/90">
            <div className="font-semibold flex items-center gap-1.5">
              <Cloud className="w-4 h-4" />
              مزامنة سحابية فورية بين الأجهزة
            </div>
            <p className="text-white/80 leading-relaxed">
              تُدار بيانات الدخول ورموز المرور من لوحة تحكم صاحب العمل وتُحفظ لحظياً على السحابة.
            </p>
            {cloudEmail && (
              <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] bg-black/20 px-2.5 py-1.5">
                <span className="font-mono-num truncate">{cloudEmail}</span>
                {onCloudSignOut && (
                  <button
                    type="button"
                    onClick={onCloudSignOut}
                    className="underline hover:text-white font-semibold cursor-pointer"
                  >
                    تغيير الحساب السحابي
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Left Login Form Panel */}
        <div className="lg:col-span-7 p-6 sm:p-8 flex flex-col justify-center space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold text-white">تسجيل الدخول إلى النظام</h2>
              <p className="text-xs text-zinc-400 mt-1">
                اختر صفة الدخول ثم حدد الحساب وأدخل رمز الدخول السري (PIN)
              </p>
            </div>
            <PWAInstallButton variant="login" />
          </div>

          {/* Role Toggle: Owner vs Employee */}
          <div className="grid grid-cols-2 gap-2 bg-zinc-800 p-1">
            <button
              type="button"
              onClick={() => handleKindSwitch('owner')}
              className={`py-2.5 px-3 text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                loginKind === 'owner'
                  ? 'bg-[#1E3A8A] text-white'
                  : 'text-zinc-300 hover:text-white'
              }`}
            >
              <Briefcase className="w-4 h-4" />
              دخول صاحب العمل
            </button>
            <button
              type="button"
              onClick={() => handleKindSwitch('employee')}
              className={`py-2.5 px-3 text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                loginKind === 'employee'
                  ? 'bg-[#A16207] text-white'
                  : 'text-zinc-300 hover:text-white'
              }`}
            >
              <UserCheck className="w-4 h-4" />
              دخول الموظف
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                {loginKind === 'owner' ? 'حساب صاحب العمل' : 'اسم الموظف'}
              </label>
              {availableUsers.length === 0 ? (
                <div className="p-3 bg-zinc-800 border border-white/10 text-xs text-amber-400">
                  لا يوجد موظفون مضافون حالياً. سجّل الدخول كصاحب عمل لإضافة موظفين.
                </div>
              ) : (
                <select
                  value={selectedUserId}
                  onChange={(e) => {
                    setSelectedUserId(e.target.value);
                    setErrorMsg('');
                  }}
                  className="w-full px-3 py-2.5 text-sm bg-zinc-800 border border-white/15 text-white focus:outline-none focus:border-[#1E3A8A]"
                >
                  {availableUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} — {getRoleLabel(u.role)}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                رمز الدخول (PIN)
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-zinc-400 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  inputMode="numeric"
                  value={pin}
                  onChange={(e) => {
                    setPin(e.target.value);
                    setErrorMsg('');
                  }}
                  placeholder="أدخل رمز الدخول..."
                  className="w-full pr-9 pl-3 py-2.5 text-sm font-mono-num bg-zinc-800 border border-white/15 text-white focus:outline-none focus:border-[#1E3A8A]"
                  autoFocus
                  required
                />
              </div>
            </div>

            {errorMsg && (
              <div className="flex items-center gap-2 text-xs font-semibold text-rose-400 bg-rose-500/10 border border-rose-500/30 px-3 py-2">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={availableUsers.length === 0}
              className={`w-full py-3 text-sm font-bold text-white inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-40 ${
                loginKind === 'owner'
                  ? 'bg-[#1E3A8A] hover:bg-[#162C66]'
                  : 'bg-[#A16207] hover:bg-[#854D0E]'
              }`}
            >
              <LogIn className="w-4 h-4" />
              {loginKind === 'owner' ? 'دخول صاحب العمل' : 'دخول الموظف'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
