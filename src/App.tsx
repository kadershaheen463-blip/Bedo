import { useCallback, useEffect, useRef, useState } from 'react';
import { User, onAuthStateChanged, signOut } from 'firebase/auth';
import { Cloud, Headphones, Handshake, KeyRound, LayoutGrid, LogOut, Plus, RefreshCw, ShieldAlert, WifiOff, X } from 'lucide-react';
import { auth } from './firebase';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import {
  CloudJoinRequest,
  CloudMember,
  checkWorkspaceAccess,
  ensureOwnerMemberDoc,
  flushPendingSyncQueue,
  isBootstrappedOwnerEmail,
  isTransientNetworkError,
  subscribeWorkspaceLive,
} from './lib/firebaseSync';
import {
  DEFAULT_SUPPORT_CONFIG,
  LicenseRecord,
  SupportConfig,
  UserProfileRecord,
  getLicenseByCode,
  getSupportConfig,
  getUserProfile,
  isLicenseExpired,
  saveMemberUserProfile,
} from './lib/licensing';
import {
  applyPendingQueueOverlay,
  clearPendingSyncQueue,
  enqueueDatabaseDiff,
  getPendingSyncCount,
  isOfflineReadyDevice,
  loadPendingSyncQueue,
  markOfflineReadyDevice,
} from './lib/offlineSyncQueue';
import { AccountsView } from './components/AccountsView';
import { CloudSyncGate, LicenseGateStatus } from './components/CloudSyncGate';
import { CouponsView } from './components/CouponsView';
import { DocumentEditorView } from './components/DocumentEditorView';
import { SahlBrandIcon } from './components/ErpLogo';
import { HomeTileLauncher } from './components/HomeTileLauncher';
import { InstallmentsView } from './components/InstallmentsView';
import { InventoryView } from './components/InventoryView';
import { InvoicesListView } from './components/InvoicesListView';
import { LicensesAdminView } from './components/LicensesAdminView';
import { LoginScreen } from './components/LoginScreen';
import { OfflineIndicator, PWAInstallButton } from './components/PWAControls';
import { POLO_PLUMBING_ITEMS } from './data/poloCatalog';
import { ReportsView } from './components/ReportsView';
import { QuickTourView, SetupView, SupportAndLicenseView } from './components/SetupAndInfoViews';
import { SystemStatsView } from './components/SystemStatsView';
import { TreasuryView } from './components/TreasuryView';
import { WarehouseOpsView } from './components/WarehouseOpsView';
import {
  DEFAULT_OWNER_WORKSPACE_ID,
  getRoleLabel,
  loadDatabase,
  loadSavedWorkspaceId,
  loadTheme,
  saveActiveWorkspaceId,
  saveDatabase,
  saveTheme,
  uid,
} from './store/erpStore';
import { ErpDatabase, StaffUser, ThemePreset, UserRole, WorkspaceTab, WorkspaceTabType } from './types/erp';

const SESSION_KEY = 'shaheen_erp_auth_user_v1';
const CLOUD_CACHE_KEY = 'shaheen_cloud_auth_cache_v1';

const INITIAL_TAB: WorkspaceTab = {
  id: 'tab_home',
  type: 'home',
  title: 'ابدأ مع شاهين',
  pinned: true,
};

function canRoleAccess(role: UserRole, tabType: WorkspaceTabType, isSuperAdmin = false): boolean {
  if (tabType === 'licenses') return isSuperAdmin;
  if (role === 'admin') return true;
  if (role === 'cashier') {
    const allowed: WorkspaceTabType[] = [
      'home',
      'inventory',
      'accounts',
      'invoices',
      'doc_sale',
      'doc_sale_return',
      'doc_quote',
      'voucher_receipt',
      'installments',
      'coupons',
      'tour',
      'support',
    ];
    return allowed.includes(tabType);
  }
  if (role === 'warehouse') {
    const allowed: WorkspaceTabType[] = [
      'home',
      'inventory',
      'doc_purchase',
      'doc_purchase_return',
      'warehouse_stocktake',
      'warehouse_transfer',
      'warehouse_adjust',
      'invoices',
      'tour',
      'support',
    ];
    return allowed.includes(tabType);
  }
  return true;
}

export default function App() {
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>(() => loadSavedWorkspaceId());
  const activeWorkspaceIdRef = useRef<string>(activeWorkspaceId);
  activeWorkspaceIdRef.current = activeWorkspaceId;

  const [db, setDb] = useState<ErpDatabase>(() => loadDatabase(loadSavedWorkspaceId()));
  const dbRef = useRef<ErpDatabase>(db);
  dbRef.current = db;

  const isOnline = useOnlineStatus();
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [checkingAccess, setCheckingAccess] = useState(false);
  const [workspaceExists, setWorkspaceExists] = useState(false);
  const [isAuthorized, setIsAuthorized] = useState(false);
  const [isCloudAdmin, setIsCloudAdmin] = useState(false);
  const [userProfile, setUserProfile] = useState<UserProfileRecord | null>(null);
  const [activeLicense, setActiveLicense] = useState<LicenseRecord | null>(null);
  const [supportConfig, setSupportConfig] = useState<SupportConfig>(DEFAULT_SUPPORT_CONFIG);
  const [licenseGateStatus, setLicenseGateStatus] = useState<LicenseGateStatus>('ok');
  const [accessVersion, setAccessVersion] = useState(0);
  const [cloudMembers, setCloudMembers] = useState<CloudMember[]>([]);
  const [joinRequests, setJoinRequests] = useState<CloudJoinRequest[]>([]);
  const [cloudItemsReady, setCloudItemsReady] = useState(false);
  const [cloudOffline, setCloudOffline] = useState(false);
  const [offlineWorkMode, setOfflineWorkMode] = useState<boolean>(() => {
    try {
      const offlineAtBoot = typeof navigator !== 'undefined' && !navigator.onLine;
      return offlineAtBoot && (isOfflineReadyDevice() || Boolean(localStorage.getItem(CLOUD_CACHE_KEY)));
    } catch {
      return false;
    }
  });
  const [pendingSyncCount, setPendingSyncCount] = useState<number>(() => getPendingSyncCount());
  const [isSyncingQueue, setIsSyncingQueue] = useState(false);
  const [syncBannerMsg, setSyncBannerMsg] = useState('');
  const [syncError, setSyncError] = useState('');

  const isSuperAdmin = isBootstrappedOwnerEmail(firebaseUser);

  const [authUserId, setAuthUserId] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem(SESSION_KEY);
    } catch {
      return null;
    }
  });
  const [theme, setTheme] = useState<ThemePreset>(() => loadTheme());
  const [tabs, setTabs] = useState<WorkspaceTab[]>([INITIAL_TAB]);
  const [activeTabId, setActiveTabId] = useState<string>(INITIAL_TAB.id);
  const [isQuickMenuOpen, setIsQuickMenuOpen] = useState(false);
  const [roleNotice, setRoleNotice] = useState('');
  const [clockText, setClockText] = useState(() =>
    new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  );

  const activeUser =
    db.users.find((u) => u.id === (authUserId || db.settings.activeUserId)) ||
    db.users[0] || { id: 'usr_admin', name: db.settings.userName, role: 'admin' as UserRole, pin: '0000' };

  const switchWorkspace = useCallback((nextWsId: string) => {
    if (!nextWsId) return;
    const prevWsId = activeWorkspaceIdRef.current;
    saveActiveWorkspaceId(nextWsId);
    if (prevWsId !== nextWsId) {
      clearPendingSyncQueue();
      setPendingSyncCount(0);
      activeWorkspaceIdRef.current = nextWsId;
      setActiveWorkspaceId(nextWsId);
      setCloudItemsReady(false);
      setCloudMembers([]);
      setJoinRequests([]);
      const scopedDb = loadDatabase(nextWsId);
      dbRef.current = scopedDb;
      setDb(scopedDb);
      setTabs([INITIAL_TAB]);
      setActiveTabId(INITIAL_TAB.id);
      try {
        sessionStorage.removeItem(SESSION_KEY);
      } catch {
        // ignore
      }
      setAuthUserId(null);
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (!user) {
        setWorkspaceExists(false);
        setIsAuthorized(false);
        setIsCloudAdmin(false);
        setUserProfile(null);
        setActiveLicense(null);
        setLicenseGateStatus('ok');
        setCloudOffline(false);
        setOfflineWorkMode(false);
        setCloudMembers([]);
        setJoinRequests([]);
      }
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!authReady || !firebaseUser || !isOnline) return;
    let cancelled = false;
    void getSupportConfig()
      .then((cfg) => {
        if (!cancelled) setSupportConfig(cfg);
      })
      .catch(() => {
        // ignore transient errors
      });
    return () => {
      cancelled = true;
    };
  }, [authReady, firebaseUser, isOnline]);

  useEffect(() => {
    if (!authReady || !firebaseUser) return;
    if (!isOnline) {
      setCloudOffline(true);
      setCheckingAccess(false);
      return;
    }
    let cancelled = false;
    if (!offlineWorkMode) {
      setCheckingAccess(true);
    }
    setCloudOffline(false);

    void (async () => {
      try {
        // 1. Super-admin owner always uses the untouched primary workspace
        if (isBootstrappedOwnerEmail(firebaseUser)) {
          if (cancelled) return;
          switchWorkspace(DEFAULT_OWNER_WORKSPACE_ID);
          setActiveLicense(null);
          setLicenseGateStatus('ok');
          setUserProfile(null);
          const res = await checkWorkspaceAccess(DEFAULT_OWNER_WORKSPACE_ID, firebaseUser);
          if (cancelled) return;
          setCloudOffline(Boolean(res.offline));
          setWorkspaceExists(res.workspaceExists);
          setIsAuthorized(res.isAuthorized);
          setIsCloudAdmin(res.isAdmin);
          if (res.workspaceExists && res.isAuthorized) {
            setOfflineWorkMode(false);
            markOfflineReadyDevice();
            try {
              localStorage.setItem(CLOUD_CACHE_KEY, firebaseUser.uid);
            } catch {
              // ignore
            }
          }
          if (res.workspaceExists && res.isAdmin) {
            await ensureOwnerMemberDoc(DEFAULT_OWNER_WORKSPACE_ID, firebaseUser).catch(() => {});
          }
          return;
        }

        // 2. Non-owner user: load userProfile for multi-tenant routing
        const profile = await getUserProfile(firebaseUser.uid);
        if (cancelled) return;

        if (!profile) {
          // Backwards compatibility: check if already an approved member of shaheen_main
          const legacyRes = await checkWorkspaceAccess(DEFAULT_OWNER_WORKSPACE_ID, firebaseUser);
          if (cancelled) return;
          if (legacyRes.offline) {
            setCloudOffline(true);
            return;
          }
          if (legacyRes.workspaceExists && legacyRes.isAuthorized) {
            switchWorkspace(DEFAULT_OWNER_WORKSPACE_ID);
            setWorkspaceExists(true);
            setIsAuthorized(true);
            setIsCloudAdmin(legacyRes.isAdmin);
            setActiveLicense(null);
            setLicenseGateStatus('ok');
            setOfflineWorkMode(false);
            markOfflineReadyDevice();
            try {
              localStorage.setItem(CLOUD_CACHE_KEY, firebaseUser.uid);
            } catch {
              // ignore
            }
            void saveMemberUserProfile(firebaseUser, DEFAULT_OWNER_WORKSPACE_ID).catch(() => {});
            return;
          }

          setUserProfile(null);
          setActiveLicense(null);
          setWorkspaceExists(false);
          setIsAuthorized(false);
          setIsCloudAdmin(false);
          setLicenseGateStatus('needs_activation');
          return;
        }

        setUserProfile(profile);
        switchWorkspace(profile.workspaceId);

        // Enforce license status for workspace owners
        if (profile.role === 'owner' && profile.licenseCode) {
          const lic = await getLicenseByCode(profile.licenseCode);
          if (cancelled) return;
          setActiveLicense(lic);
          if (lic) {
            if (lic.status === 'suspended') {
              setLicenseGateStatus('suspended');
              setWorkspaceExists(true);
              setIsAuthorized(false);
              setIsCloudAdmin(false);
              return;
            }
            if (isLicenseExpired(lic)) {
              setLicenseGateStatus('expired');
              setWorkspaceExists(true);
              setIsAuthorized(false);
              setIsCloudAdmin(false);
              return;
            }
          }
        } else {
          setActiveLicense(null);
        }

        setLicenseGateStatus('ok');
        const res = await checkWorkspaceAccess(profile.workspaceId, firebaseUser);
        if (cancelled) return;
        setCloudOffline(Boolean(res.offline));
        setWorkspaceExists(res.workspaceExists);
        setIsAuthorized(res.isAuthorized);
        setIsCloudAdmin(res.isAdmin);
        if (res.workspaceExists && res.isAuthorized) {
          setOfflineWorkMode(false);
          markOfflineReadyDevice();
          try {
            localStorage.setItem(CLOUD_CACHE_KEY, firebaseUser.uid);
          } catch {
            // ignore
          }
        }
        if (res.workspaceExists && res.isAdmin) {
          await ensureOwnerMemberDoc(profile.workspaceId, firebaseUser).catch(() => {});
        }
      } catch (err) {
        if (cancelled) return;
        console.error('Access check failed:', err);
        setCloudOffline(true);
      } finally {
        if (!cancelled) setCheckingAccess(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authReady, firebaseUser, accessVersion, isOnline, offlineWorkMode, switchWorkspace]);

  const runSyncFlush = useCallback(async () => {
    if (!firebaseUser || !workspaceExists || !isAuthorized || licenseGateStatus !== 'ok') return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    if (getPendingSyncCount() === 0) {
      setPendingSyncCount(0);
      return;
    }

    setIsSyncingQueue(true);
    try {
      const result = await flushPendingSyncQueue(
        activeWorkspaceIdRef.current,
        dbRef.current,
        firebaseUser.uid
      );
      setPendingSyncCount(result.remainingCount);
      if (result.syncedCount > 0) {
        setSyncError('');
        setSyncBannerMsg(`تمت مزامنة ${result.syncedCount} تعديل محفوظ محلياً مع السحابة بنجاح`);
        setTimeout(() => setSyncBannerMsg(''), 4500);
      }
    } catch (err) {
      if (isTransientNetworkError(err)) {
        // Stay queued silently until network recovers
      } else {
        console.error('Sync write failed:', err);
        setSyncError('تعذر مزامنة بعض التعديلات مع السحابة، تحقق من الصلاحيات.');
        setTimeout(() => setSyncError(''), 5000);
      }
    } finally {
      setIsSyncingQueue(false);
    }
  }, [firebaseUser, workspaceExists, isAuthorized, licenseGateStatus]);

  useEffect(() => {
    if (!isOnline) return;
    if (firebaseUser && (!workspaceExists || !isAuthorized || offlineWorkMode || cloudOffline)) {
      setAccessVersion((v) => v + 1);
    } else if (firebaseUser && workspaceExists && isAuthorized && pendingSyncCount > 0) {
      void runSyncFlush();
    }
  }, [
    isOnline,
    firebaseUser,
    workspaceExists,
    isAuthorized,
    offlineWorkMode,
    cloudOffline,
    pendingSyncCount,
    runSyncFlush,
  ]);

  useEffect(() => {
    if (!isOnline || pendingSyncCount === 0 || !firebaseUser || !workspaceExists || !isAuthorized) {
      return;
    }
    const timer = setInterval(() => {
      void runSyncFlush();
    }, 15000);
    return () => clearInterval(timer);
  }, [isOnline, pendingSyncCount, firebaseUser, workspaceExists, isAuthorized, runSyncFlush]);

  useEffect(() => {
    if (!authReady || !firebaseUser || !workspaceExists || !isAuthorized || licenseGateStatus !== 'ok') return;

    const unsub = subscribeWorkspaceLive(activeWorkspaceId, isCloudAdmin, {
      onSettings: (partial) => {
        const q = loadPendingSyncQueue();
        if (q.settingsRev > 0) return;
        setDb((prev) => ({
          ...prev,
          settings: { ...prev.settings, ...partial },
        }));
      },
      onUsers: (users) => {
        setDb((prev) => ({
          ...prev,
          users: applyPendingQueueOverlay('users', users, prev.users),
        }));
      },
      onWarehouses: (warehouses) => {
        setDb((prev) => ({
          ...prev,
          warehouses: applyPendingQueueOverlay('warehouses', warehouses, prev.warehouses),
        }));
      },
      onTreasuryAccounts: (treasuryAccounts) => {
        setDb((prev) => ({
          ...prev,
          treasuryAccounts: applyPendingQueueOverlay(
            'treasuryAccounts',
            treasuryAccounts,
            prev.treasuryAccounts
          ),
        }));
      },
      onItems: (items) => {
        setCloudItemsReady(true);
        setDb((prev) => ({
          ...prev,
          items: applyPendingQueueOverlay('items', items, prev.items),
        }));
      },
      onAccounts: (accounts) => {
        setDb((prev) => ({
          ...prev,
          accounts: applyPendingQueueOverlay('accounts', accounts, prev.accounts),
        }));
      },
      onInvoices: (invoices) => {
        setDb((prev) => ({
          ...prev,
          invoices: applyPendingQueueOverlay('invoices', invoices, prev.invoices),
        }));
      },
      onVouchers: (vouchers) => {
        setDb((prev) => ({
          ...prev,
          vouchers: applyPendingQueueOverlay('vouchers', vouchers, prev.vouchers),
        }));
      },
      onWarehouseOps: (warehouseOps) => {
        setDb((prev) => ({
          ...prev,
          warehouseOps: applyPendingQueueOverlay(
            'warehouseOps',
            warehouseOps,
            prev.warehouseOps
          ),
        }));
      },
      onInstallmentPlans: (installmentPlans) => {
        setDb((prev) => ({
          ...prev,
          installmentPlans: applyPendingQueueOverlay(
            'installmentPlans',
            installmentPlans,
            prev.installmentPlans
          ),
        }));
      },
      onCoupons: (coupons) => {
        setDb((prev) => ({
          ...prev,
          coupons: applyPendingQueueOverlay('coupons', coupons, prev.coupons || []),
        }));
      },
      onMembers: (members) => setCloudMembers(members),
      onJoinRequests: (reqs) => setJoinRequests(reqs),
    });

    return unsub;
  }, [authReady, firebaseUser, workspaceExists, isAuthorized, isCloudAdmin, activeWorkspaceId, licenseGateStatus]);

  const handleAccessGranted = useCallback(() => {
    setAccessVersion((v) => v + 1);
  }, []);

  const handleEnterOfflineMode = useCallback(() => {
    markOfflineReadyDevice();
    setOfflineWorkMode(true);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    if (theme === 'light') {
      root.classList.remove('dark');
    } else {
      root.classList.add('dark');
    }
    saveTheme(theme);
  }, [theme]);

  useEffect(() => {
    saveDatabase(db, activeWorkspaceId);
  }, [db, activeWorkspaceId]);

  useEffect(() => {
    const id = setInterval(() => {
      setClockText(
        new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
      );
    }, 15000);
    return () => clearInterval(id);
  }, []);

  function updateDb(updater: (prev: ErpDatabase) => ErpDatabase) {
    const prevSnapshot = dbRef.current;
    const nextSnapshot = updater(prevSnapshot);
    dbRef.current = nextSnapshot;
    setDb(nextSnapshot);
    saveDatabase(nextSnapshot, activeWorkspaceIdRef.current);

    const updatedQueue = enqueueDatabaseDiff(prevSnapshot, nextSnapshot);
    setPendingSyncCount(getPendingSyncCount(updatedQueue));

    if (
      firebaseUser &&
      workspaceExists &&
      isAuthorized &&
      licenseGateStatus === 'ok' &&
      !offlineWorkMode &&
      (typeof navigator === 'undefined' || navigator.onLine)
    ) {
      void runSyncFlush();
    }
  }

  function openTab(
    type: WorkspaceTabType,
    title: string,
    allowDuplicate = false,
    payload?: Record<string, string>
  ) {
    setIsQuickMenuOpen(false);
    if (!canRoleAccess(activeUser.role, type, isSuperAdmin)) {
      setRoleNotice(
        `صلاحية "${getRoleLabel(activeUser.role)}" لا تسمح بفتح شاشة "${title}". يمكنك التبديل لمدير النظام من القائمة العلوية.`
      );
      setTimeout(() => setRoleNotice(''), 4000);
      return;
    }

    if (payload?.editingInvoiceId) {
      const existingEdit = tabs.find(
        (t) => t.payload?.editingInvoiceId === payload.editingInvoiceId
      );
      if (existingEdit) {
        setActiveTabId(existingEdit.id);
        return;
      }
    } else if (payload?.sectionKey) {
      const existingSection = tabs.find(
        (t) => t.type === type && t.payload?.sectionKey === payload.sectionKey
      );
      if (existingSection) {
        setActiveTabId(existingSection.id);
        return;
      }
    } else if (!allowDuplicate) {
      const existing = tabs.find(
        (t) => t.type === type && !t.payload?.editingInvoiceId && !t.payload?.sectionKey
      );
      if (existing) {
        setActiveTabId(existing.id);
        return;
      }
    }
    const newTab: WorkspaceTab = {
      id: uid('tab'),
      type,
      title,
      payload,
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newTab.id);
  }

  function closeTab(tabId: string) {
    const target = tabs.find((t) => t.id === tabId);
    if (!target || target.pinned) return;
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === tabId);
      const next = prev.filter((t) => t.id !== tabId);
      if (activeTabId === tabId) {
        const fallback = next[Math.max(0, idx - 1)] || next[0];
        setActiveTabId(fallback.id);
      }
      return next;
    });
  }

  function handleLoginSuccess(user: StaffUser) {
    try {
      sessionStorage.setItem(SESSION_KEY, user.id);
    } catch {
      // ignore
    }
    setAuthUserId(user.id);
    updateDb((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        activeUserId: user.id,
        userName: user.name,
      },
    }));
    setTabs([INITIAL_TAB]);
    setActiveTabId(INITIAL_TAB.id);
  }

  function handleLogout() {
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch {
      // ignore
    }
    setAuthUserId(null);
    setTabs([INITIAL_TAB]);
    setActiveTabId(INITIAL_TAB.id);
    setRoleNotice('');
  }

  function handleCloudSignOut() {
    handleLogout();
    void signOut(auth);
  }

  const canContinueOffline = (() => {
    if (isOfflineReadyDevice()) return true;
    if (!firebaseUser) return !isOnline;
    if (isBootstrappedOwnerEmail(firebaseUser)) return true;
    try {
      return localStorage.getItem(CLOUD_CACHE_KEY) === firebaseUser.uid;
    } catch {
      return false;
    }
  })();

  if (
    licenseGateStatus === 'suspended' ||
    licenseGateStatus === 'expired' ||
    (!offlineWorkMode && (!authReady || !firebaseUser || !workspaceExists || !isAuthorized || licenseGateStatus !== 'ok'))
  ) {
    return (
      <>
        <CloudSyncGate
          firebaseUser={firebaseUser}
          authReady={authReady}
          activeWorkspaceId={activeWorkspaceId}
          workspaceExists={workspaceExists}
          isAuthorized={isAuthorized}
          checkingAccess={checkingAccess}
          cloudOffline={cloudOffline}
          canContinueOffline={canContinueOffline && licenseGateStatus === 'ok'}
          licenseGateStatus={licenseGateStatus}
          activeLicense={activeLicense}
          isWorkspaceOwnerRole={userProfile?.role === 'owner'}
          supportConfig={supportConfig}
          onContinueOffline={licenseGateStatus === 'ok' ? handleEnterOfflineMode : undefined}
          onRetryConnection={handleAccessGranted}
          onWorkspaceSelected={switchWorkspace}
          onAccessGranted={handleAccessGranted}
        />
        <OfflineIndicator pendingSyncCount={pendingSyncCount} />
      </>
    );
  }

  if (!authUserId || !db.users.some((u) => u.id === authUserId)) {
    return (
      <>
        <LoginScreen
          db={db}
          onLoginSuccess={handleLoginSuccess}
          cloudEmail={firebaseUser?.email ?? null}
          onCloudSignOut={firebaseUser ? handleCloudSignOut : undefined}
        />
        <OfflineIndicator pendingSyncCount={pendingSyncCount} />
      </>
    );
  }

  const activeTab = tabs.find((t) => t.id === activeTabId) || INITIAL_TAB;

  const workspaceBgClass =
    theme === 'light'
      ? 'workspace-textured-light text-slate-900'
      : theme === 'slate'
        ? 'workspace-textured-slate text-white'
        : theme === 'emerald'
          ? 'workspace-textured-emerald text-white'
          : 'workspace-textured-dark text-white';

  const headerShellClass =
    theme === 'light'
      ? 'bg-white text-slate-900 border-b border-black/15'
      : theme === 'slate'
        ? 'bg-[#0b1120] text-zinc-100 border-b border-white/10'
        : theme === 'emerald'
          ? 'bg-[#0a1713] text-zinc-100 border-b border-white/10'
          : 'bg-[#14171a] text-zinc-100 border-b border-white/10';

  const activeTabClass =
    theme === 'light'
      ? 'bg-white text-slate-950 border-black/15'
      : theme === 'slate'
        ? 'bg-[#111827] text-white border-white/15'
        : theme === 'emerald'
          ? 'bg-[#10201b] text-white border-white/15'
          : 'bg-[#1c1e21] text-white border-white/15';

  const isCashier = activeUser.role === 'cashier';

  const topMenuItems: { label: string; type: WorkspaceTabType; title: string }[] = (
    [
      { label: 'برنامج شاهين', type: 'home', title: 'ابدأ مع شاهين' },
      { label: 'البضاعة', type: 'inventory', title: 'البضاعة والأصناف' },
      { label: 'الحسابات', type: 'accounts', title: 'الحسابات' },
      { label: 'الخزينة', type: 'treasury', title: 'الخزينة' },
      { label: 'الفواتير', type: 'invoices', title: 'سجل الفواتير' },
      { label: 'إحصائيات النظام', type: 'stats', title: 'إحصائيات النظام' },
      { label: 'تقارير', type: 'report_sales', title: 'تحليل المبيعات' },
      { label: 'الأرباح', type: 'report_pnl', title: 'الأرباح والخسائر' },
      { label: 'تقسيط', type: 'installments', title: 'نظام التقسيط' },
      { label: 'كبونات الصناعية', type: 'coupons', title: 'كبونات الصناعية' },
      { label: 'مساعدة', type: 'tour', title: 'أهلاً بكم' },
      { label: 'اشتراكي', type: 'setup', title: 'إعداد شاهين' },
      ...(isSuperAdmin
        ? [{ label: 'التراخيص', type: 'licenses' as WorkspaceTabType, title: 'إدارة التراخيص والمبيعات' }]
        : []),
    ] as { label: string; type: WorkspaceTabType; title: string }[]
  ).filter((item) => canRoleAccess(activeUser.role, item.type, isSuperAdmin));

  return (
    <div className={`min-h-screen flex flex-col ${workspaceBgClass}`}>
      {/* Desktop-style Header Shell */}
      <header className={`no-print ${headerShellClass}`}>
        {/* Title & License Info Row */}
        <div className="px-4 py-1.5 flex flex-wrap items-center justify-between gap-3 border-b border-black/10 dark:border-white/10 text-xs">
          <div className="flex flex-wrap items-center gap-2 font-semibold text-slate-800 dark:text-zinc-200">
            <span className="inline-flex items-center gap-1.5 text-[#17B34B] font-bold">
              <SahlBrandIcon className="w-4 h-4" />
              شاهين لإدارة الأعمال
            </span>
            <span className="text-slate-400 dark:text-zinc-600">||</span>
            <span>نسخة مرخصة لـ : {db.settings.licensedTo}</span>
            <span className="text-slate-400 dark:text-zinc-600">||</span>
            <span>الشركة : {db.settings.companyName}</span>
            <span className="text-slate-400 dark:text-zinc-600">||</span>
            <span>
              المستخدم : {activeUser.name} ({getRoleLabel(activeUser.role)})
            </span>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            {!isOnline ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 dark:text-amber-200 bg-amber-100 dark:bg-amber-500/20 px-2 py-0.5 border border-amber-400 dark:border-amber-500/40">
                <WifiOff className="w-3.5 h-3.5" />
                {pendingSyncCount > 0
                  ? `بدون إنترنت · حفظ محلي (${pendingSyncCount} بانتظار المزامنة)`
                  : 'بدون إنترنت · حفظ محلي تلقائي'}
              </span>
            ) : offlineWorkMode && !firebaseUser ? (
              <button
                type="button"
                onClick={() => setOfflineWorkMode(false)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-800 dark:text-sky-200 bg-sky-100 dark:bg-sky-500/20 hover:bg-sky-200 dark:hover:bg-sky-500/30 px-2 py-0.5 border border-sky-400 dark:border-sky-500/40 cursor-pointer"
              >
                <Cloud className="w-3.5 h-3.5" />
                {pendingSyncCount > 0
                  ? `متصل · ربط السحابة ومزامنة (${pendingSyncCount})`
                  : 'متصل · ربط حساب السحابة'}
              </button>
            ) : offlineWorkMode || pendingSyncCount > 0 || isSyncingQueue ? (
              <button
                type="button"
                onClick={() => {
                  setOfflineWorkMode(false);
                  setAccessVersion((v) => v + 1);
                  void runSyncFlush();
                }}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 dark:text-amber-200 bg-amber-100 dark:bg-amber-500/20 hover:bg-amber-200 dark:hover:bg-amber-500/30 px-2 py-0.5 border border-amber-400 dark:border-amber-500/40 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncingQueue ? 'animate-spin' : ''}`} />
                {isSyncingQueue
                  ? `جاري مزامنة (${pendingSyncCount})...`
                  : pendingSyncCount > 0
                    ? `مزامنة ${pendingSyncCount} تعديل الآن`
                    : 'إعادة الاتصال بالسحابة'}
              </button>
            ) : (
              <span className="hidden sm:inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                <Cloud className="w-3.5 h-3.5" />
                مزامنة فورية ({Math.max(1, cloudMembers.length)} أجهزة)
              </span>
            )}
            <span className="text-[11px] font-mono-num text-slate-500 dark:text-zinc-400">
              العملة: {db.settings.currency}
            </span>
            <PWAInstallButton variant="header" />
            <button
              type="button"
              onClick={handleLogout}
              className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <LogOut className="w-3 h-3" />
              تسجيل خروج
            </button>
          </div>
        </div>

        {/* Classic ERP Menu Strip */}
        <nav
          aria-label="القائمة الرئيسية"
          className="px-4 py-1.5 flex items-center gap-4 overflow-x-auto border-b border-black/10 dark:border-white/10 text-[13px] font-semibold text-slate-700 dark:text-zinc-200"
        >
          {topMenuItems.map((item) => {
            const isActive = activeTab.type === item.type;
            return (
              <button
                key={item.label}
                type="button"
                onClick={() => openTab(item.type, item.title)}
                className={`whitespace-nowrap shrink-0 px-1.5 py-0.5 transition-colors cursor-pointer ${
                  isActive
                    ? 'text-[#17B34B] dark:text-[#2dd468] underline underline-offset-4'
                    : 'hover:text-slate-950 dark:hover:text-white hover:underline underline-offset-4'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Role Restriction, Sync Toast, or Sync Notice */}
        {(roleNotice || syncError) && (
          <div className="bg-rose-600 text-white px-4 py-1.5 text-xs font-semibold flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>{roleNotice || syncError}</span>
          </div>
        )}
        {syncBannerMsg && !roleNotice && !syncError && (
          <div className="bg-emerald-600 text-white px-4 py-1.5 text-xs font-semibold flex items-center gap-2">
            <Cloud className="w-4 h-4 shrink-0" />
            <span>{syncBannerMsg}</span>
          </div>
        )}
        {isCloudAdmin && joinRequests.length > 0 && (
          <div className="bg-amber-500 text-slate-950 px-4 py-1.5 text-xs font-bold flex items-center justify-between gap-2">
            <span>يوجد {joinRequests.length} طلب انضمام جهاز جديد للمزامنة السحابية</span>
            <button
              type="button"
              onClick={() => openTab('setup', 'إعداد شاهين')}
              className="px-2.5 py-0.5 bg-slate-900 text-white text-[11px] font-bold cursor-pointer"
            >
              مراجعة الطلبات
            </button>
          </div>
        )}
        {!isCashier &&
          activeWorkspaceId === DEFAULT_OWNER_WORKSPACE_ID &&
          cloudItemsReady &&
          !db.items.some((it) => it.id.startsWith('itm_polo_')) && (
          <div className="bg-[#00A8E8] text-white px-4 py-1.5 text-xs font-bold flex flex-wrap items-center justify-between gap-2">
            <span>
              قائمة أصناف بولو إيجيبت وبروج وأوستن (499 صنف سباكة) جاهزة للإضافة للبضاعة ومزامنتها لجميع الأجهزة
            </span>
            <button
              type="button"
              onClick={() => {
                updateDb((prev) => {
                  const existingIds = new Set(prev.items.map((it) => it.id));
                  const existingNames = new Set(prev.items.map((it) => it.name.trim().toLowerCase()));
                  const whMainId = prev.warehouses[0]?.id || 'wh_main';
                  const whBranchId = prev.warehouses[1]?.id;
                  const toAdd = POLO_PLUMBING_ITEMS.filter(
                    (polo) =>
                      !existingIds.has(polo.id) &&
                      !existingNames.has(polo.name.trim().toLowerCase())
                  ).map((polo) => {
                    const stocks: Record<string, number> = { [whMainId]: 20 };
                    if (whBranchId) stocks[whBranchId] = 5;
                    return { ...polo, stocks };
                  });
                  return toAdd.length > 0 ? { ...prev, items: [...prev.items, ...toAdd] } : prev;
                });
                openTab('inventory', 'البضاعة والأصناف');
              }}
              className="px-3 py-1 bg-slate-950 hover:bg-slate-900 text-white text-[11px] font-bold cursor-pointer"
            >
              إضافة الـ 499 صنف للبضاعة الآن
            </button>
          </div>
        )}
        {!isCashier &&
          activeWorkspaceId === DEFAULT_OWNER_WORKSPACE_ID &&
          cloudItemsReady &&
          db.items.some((it) => {
            if (!it.id.startsWith('itm_polo_') || it.salePrice <= 0) return false;
            const oldCost20 = Math.round(it.salePrice * 0.8 * 100) / 100;
            const newCost16 = Math.round(it.salePrice * 0.84 * 100) / 100;
            return Math.abs(it.costPrice - oldCost20) < 0.02 && it.costPrice !== newCost16;
          }) && (
            <div className="bg-emerald-600 text-white px-4 py-1.5 text-xs font-bold flex flex-wrap items-center justify-between gap-2">
              <span>
                تحديث أسعار التكلفة لقائمة بولو وبروج بخصم 16% من سعر البيع جاهز للمزامنة لجميع الأجهزة
              </span>
              <button
                type="button"
                onClick={() => {
                  updateDb((prev) => ({
                    ...prev,
                    items: prev.items.map((it) => {
                      if (it.id.startsWith('itm_polo_') && it.salePrice > 0) {
                        const newCost16 = Math.round(it.salePrice * 0.84 * 100) / 100;
                        return { ...it, costPrice: newCost16 };
                      }
                      return it;
                    }),
                  }));
                  openTab('inventory', 'البضاعة والأصناف');
                }}
                className="px-3 py-1 bg-slate-950 hover:bg-slate-900 text-white text-[11px] font-bold cursor-pointer"
              >
                تطبيق خصم 16% للتكلفة الآن
              </button>
            </div>
          )}

        {/* MDI Document Tabs Bar */}
        <div
          className={`px-3 pt-1.5 flex items-center gap-1 overflow-x-auto relative ${
            theme === 'light' ? 'bg-[#e5e8ec]' : 'bg-black/35'
          }`}
        >
          {tabs.map((tab) => {
            const isActive = tab.id === activeTab.id;
            return (
              <div
                key={tab.id}
                className={`group flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold border-t border-x transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? activeTabClass
                    : theme === 'light'
                      ? 'bg-[#d7dbe0] text-slate-700 border-black/10 hover:bg-[#dfe3e8]'
                      : 'bg-white/[0.06] text-zinc-300 border-white/10 hover:bg-white/[0.11]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setActiveTabId(tab.id)}
                  className="cursor-pointer"
                >
                  {tab.title}
                </button>
                {!tab.pinned && (
                  <button
                    type="button"
                    onClick={() => closeTab(tab.id)}
                    aria-label={`إغلاق ${tab.title}`}
                    className={`p-0.5 hover:text-rose-500 cursor-pointer ${
                      theme === 'light' ? 'text-slate-500' : 'text-zinc-400'
                    }`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}

          <button
            type="button"
            onClick={() => setIsQuickMenuOpen((prev) => !prev)}
            title="فتح مستند أو شاشة جديدة"
            className={`w-7 h-7 mb-0.5 flex items-center justify-center border shrink-0 cursor-pointer ${
              theme === 'light'
                ? 'bg-[#cfd5dc] hover:bg-[#bfc7d0] text-slate-800 border-black/10'
                : 'bg-white/10 hover:bg-white/20 text-zinc-100 border-white/15'
            }`}
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>

        {/* Quick New Tab Popover */}
        {isQuickMenuOpen && (
          <div
            className={`border-b px-4 py-3 flex flex-wrap items-center gap-2 text-xs ${
              theme === 'light'
                ? 'bg-white border-black/15'
                : 'bg-[#111417] border-white/15'
            }`}
          >
            <span
              className={`font-bold ml-2 ${
                theme === 'light' ? 'text-slate-600' : 'text-zinc-300'
              }`}
            >
              فتح تبويب جديد:
            </span>
            {canRoleAccess(activeUser.role, 'doc_sale', isSuperAdmin) && (
              <button
                type="button"
                onClick={() => openTab('doc_sale', 'فاتورة بيع', true)}
                className="px-3 py-1.5 bg-[#1DB954] text-white font-semibold cursor-pointer"
              >
                فاتورة بيع
              </button>
            )}
            {canRoleAccess(activeUser.role, 'doc_purchase', isSuperAdmin) && (
              <button
                type="button"
                onClick={() => openTab('doc_purchase', 'فاتورة شراء', true)}
                className="px-3 py-1.5 bg-[#D93B2B] text-white font-semibold cursor-pointer"
              >
                فاتورة شراء
              </button>
            )}
            {canRoleAccess(activeUser.role, 'doc_quote', isSuperAdmin) && (
              <button
                type="button"
                onClick={() => openTab('doc_quote', 'عرض أسعار', true)}
                className="px-3 py-1.5 bg-[#0F9D76] text-white font-semibold cursor-pointer"
              >
                عرض أسعار
              </button>
            )}
            {canRoleAccess(activeUser.role, 'voucher_receipt', isSuperAdmin) && (
              <button
                type="button"
                onClick={() => openTab('voucher_receipt', 'سند قبض', true)}
                className="px-3 py-1.5 bg-[#19C463] text-white font-semibold cursor-pointer"
              >
                سند قبض
              </button>
            )}
            {canRoleAccess(activeUser.role, 'voucher_payment', isSuperAdmin) && (
              <button
                type="button"
                onClick={() => openTab('voucher_payment', 'سند صرف', true)}
                className="px-3 py-1.5 bg-[#F25C69] text-white font-semibold cursor-pointer"
              >
                سند صرف
              </button>
            )}
            {canRoleAccess(activeUser.role, 'warehouse_stocktake', isSuperAdmin) && (
              <button
                type="button"
                onClick={() => openTab('warehouse_stocktake', 'جرد مخزن')}
                className="px-3 py-1.5 bg-[#0B878F] text-white font-semibold cursor-pointer"
              >
                جرد مخزن
              </button>
            )}
          </div>
        )}
      </header>

      {/* Main Active Tab Viewport */}
      <main className="flex-1 overflow-y-auto">
        {activeTab.type === 'home' && (
          <HomeTileLauncher db={db} userRole={activeUser.role} onOpenTab={openTab} />
        )}
        {activeTab.type === 'inventory' && (
          <InventoryView
            key={activeTab.id}
            db={db}
            initialOpenWarehouses={activeTab.payload?.openWarehouses === '1'}
            isRestricted={isCashier}
            onUpdateDb={updateDb}
            onOpenTab={openTab}
          />
        )}
        {activeTab.type === 'accounts' && (
          <AccountsView
            key={activeTab.id}
            db={db}
            initialFilterType={
              (activeTab.payload?.accountFilter as 'all' | 'customer' | 'supplier') || 'all'
            }
            isRestricted={isCashier}
            onUpdateDb={updateDb}
            onOpenTab={openTab}
          />
        )}
        {activeTab.type === 'treasury' && (
          <TreasuryView
            key={activeTab.id}
            db={db}
            initialVoucherType={
              (activeTab.payload?.voucherFilter as 'receipt' | 'payment') || 'receipt'
            }
            initialFilterType={
              (activeTab.payload?.voucherFilter as 'all' | 'receipt' | 'payment') || 'all'
            }
            isRestricted={isCashier}
            onUpdateDb={updateDb}
          />
        )}
        {activeTab.type === 'voucher_receipt' && (
          <TreasuryView
            key={activeTab.id}
            db={db}
            initialVoucherType="receipt"
            initialFilterType={
              (activeTab.payload?.voucherFilter as 'all' | 'receipt' | 'payment') || 'all'
            }
            isRestricted={isCashier}
            onUpdateDb={updateDb}
          />
        )}
        {activeTab.type === 'voucher_payment' && (
          <TreasuryView
            key={activeTab.id}
            db={db}
            initialVoucherType="payment"
            initialFilterType={
              (activeTab.payload?.voucherFilter as 'all' | 'receipt' | 'payment') || 'all'
            }
            isRestricted={isCashier}
            onUpdateDb={updateDb}
          />
        )}
        {activeTab.type === 'invoices' && (
          <InvoicesListView
            key={activeTab.id}
            db={db}
            workspaceId={activeWorkspaceId}
            initialFilterDoc={
              (activeTab.payload?.docFilter as
                | 'all'
                | 'sale'
                | 'purchase'
                | 'sale_return'
                | 'purchase_return'
                | 'quote') || 'all'
            }
            isRestricted={isCashier}
            onUpdateDb={updateDb}
            onOpenTab={openTab}
            onResumeHeldInvoice={(held) =>
              openTab(`doc_${held.docType}` as WorkspaceTabType, `استكمال ${held.accountName}`, true, {
                heldInvoiceId: held.id,
              })
            }
            onEditInvoice={
              isCashier
                ? undefined
                : (inv) =>
                    openTab(`doc_${inv.docType}` as WorkspaceTabType, `تعديل ${inv.number}`, true, {
                      editingInvoiceId: inv.id,
                    })
            }
          />
        )}
        {(activeTab.type === 'doc_sale' ||
          activeTab.type === 'doc_purchase' ||
          activeTab.type === 'doc_sale_return' ||
          activeTab.type === 'doc_purchase_return' ||
          activeTab.type === 'doc_quote') && (
          <DocumentEditorView
            key={activeTab.id}
            db={db}
            docType={activeTab.type.replace('doc_', '') as 'sale' | 'purchase' | 'sale_return' | 'purchase_return' | 'quote'}
            workspaceId={activeWorkspaceId}
            initialHeldInvoiceId={activeTab.payload?.heldInvoiceId}
            isRestricted={isCashier}
            editingInvoice={
              activeTab.payload?.editingInvoiceId
                ? db.invoices.find((i) => i.id === activeTab.payload?.editingInvoiceId)
                : undefined
            }
            onUpdateDb={updateDb}
            onSavedClose={activeTab.payload?.editingInvoiceId ? () => closeTab(activeTab.id) : undefined}
          />
        )}
        {activeTab.type === 'warehouse_stocktake' && (
          <WarehouseOpsView db={db} opType="stocktake" onUpdateDb={updateDb} />
        )}
        {activeTab.type === 'warehouse_transfer' && (
          <WarehouseOpsView db={db} opType="transfer" onUpdateDb={updateDb} />
        )}
        {activeTab.type === 'warehouse_adjust' && (
          <WarehouseOpsView db={db} opType="adjust" onUpdateDb={updateDb} />
        )}
        {activeTab.type === 'installments' && (
          <InstallmentsView db={db} onUpdateDb={updateDb} />
        )}
        {activeTab.type === 'coupons' && (
          <CouponsView
            db={db}
            workspaceId={activeWorkspaceId}
            isRestricted={isCashier}
            onUpdateDb={updateDb}
          />
        )}
        {activeTab.type === 'stats' && (
          <SystemStatsView db={db} onOpenTab={openTab} />
        )}
        {activeTab.type === 'report_daily' && <ReportsView db={db} mode="daily" />}
        {activeTab.type === 'report_sales' && <ReportsView db={db} mode="sales" />}
        {activeTab.type === 'report_pnl' && <ReportsView db={db} mode="pnl" />}
        {activeTab.type === 'setup' && (
          <SetupView
            db={db}
            onUpdateDb={updateDb}
            cloudMembers={cloudMembers}
            joinRequests={joinRequests}
            isCloudAdmin={isCloudAdmin}
            cloudEmail={firebaseUser?.email ?? null}
            workspaceId={activeWorkspaceId}
            activeLicense={activeLicense}
            isSuperAdmin={isSuperAdmin}
            supportConfig={supportConfig}
          />
        )}
        {activeTab.type === 'licenses' && isSuperAdmin && (
          <LicensesAdminView
            firebaseUser={firebaseUser}
            supportConfig={supportConfig}
            onSupportConfigSaved={(cfg) => setSupportConfig(cfg)}
          />
        )}
        {activeTab.type === 'tour' && <QuickTourView onOpenTab={openTab} />}
        {activeTab.type === 'support' && (
          <SupportAndLicenseView
            db={db}
            workspaceId={activeWorkspaceId}
            activeLicense={activeLicense}
            isSuperAdmin={isSuperAdmin}
            supportConfig={supportConfig}
            connectedDevicesCount={cloudMembers.length}
          />
        )}
      </main>

      {/* Bottom Action & Theme Strip */}
      <footer className="no-print border-t border-black/10 dark:border-white/10 bg-white/80 dark:bg-black/40 px-4 py-2">
        <div className="max-w-[1360px] mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openTab('setup', 'إعداد شاهين')}
              className="px-4 py-2 bg-[#1D5BB8] hover:bg-[#184da0] text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5" />
              اشتراكي
            </button>
            <button
              type="button"
              onClick={() => openTab('support', 'خدمة العملاء')}
              className="px-4 py-2 bg-[#1D5BB8] hover:bg-[#184da0] text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <Headphones className="w-3.5 h-3.5" />
              خدمة العملاء
            </button>
            <button
              type="button"
              onClick={() => openTab('support', 'الموزعين')}
              className="px-4 py-2 bg-[#1D5BB8] hover:bg-[#184da0] text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <Handshake className="w-3.5 h-3.5" />
              الموزعين
            </button>
          </div>

          <div className="flex items-center gap-3">
            <span className="font-mono-num text-xs font-semibold text-slate-600 dark:text-zinc-300">
              {clockText}
            </span>
            <div className="flex items-center gap-1.5" role="group" aria-label="تغيير المظهر">
              <button
                type="button"
                onClick={() => setTheme('light')}
                title="مظهر فاتح"
                className={`w-5 h-5 bg-[#f1f3f5] border cursor-pointer ${
                  theme === 'light'
                    ? 'border-[#17B34B] ring-2 ring-[#17B34B]'
                    : 'border-black/30 dark:border-white/30'
                }`}
              />
              <button
                type="button"
                onClick={() => setTheme('slate')}
                title="مظهر أزرق داكن"
                className={`w-5 h-5 bg-[#111827] border cursor-pointer ${
                  theme === 'slate'
                    ? 'border-[#00A8E8] ring-2 ring-[#00A8E8]'
                    : 'border-black/30 dark:border-white/30'
                }`}
              />
              <button
                type="button"
                onClick={() => setTheme('emerald')}
                title="مظهر أخضر داكن"
                className={`w-5 h-5 bg-[#10201b] border cursor-pointer ${
                  theme === 'emerald'
                    ? 'border-[#17B34B] ring-2 ring-[#17B34B]'
                    : 'border-black/30 dark:border-white/30'
                }`}
              />
              <button
                type="button"
                onClick={() => setTheme('charcoal')}
                title="المظهر الكلاسيكي الداكن"
                className={`w-5 h-5 bg-[#1c1e21] border cursor-pointer ${
                  theme === 'charcoal'
                    ? 'border-[#E5C128] ring-2 ring-[#E5C128]'
                    : 'border-black/30 dark:border-white/30'
                }`}
              />
            </div>
            <button
              type="button"
              onClick={() => setActiveTabId(INITIAL_TAB.id)}
              title="العودة للشاشة الرئيسية"
              className="p-1.5 text-slate-600 dark:text-zinc-300 hover:text-[#17B34B] cursor-pointer"
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
          </div>
        </div>
      </footer>

      <OfflineIndicator pendingSyncCount={pendingSyncCount} />
    </div>
  );
}
