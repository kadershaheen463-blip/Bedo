import { User } from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { todayISO } from '../store/erpStore';
import { ErpDatabase } from '../types/erp';
import { BOOTSTRAPPED_ADMIN_EMAIL, initializeWorkspaceSubcollections, sanitizeFirestoreId } from './firebaseSync';

export type LicensePlan = 'monthly' | 'yearly' | 'lifetime';
export type LicenseStatus = 'unused' | 'active' | 'suspended';

export interface LicenseRecord {
  code: string;
  plan: LicensePlan;
  status: LicenseStatus;
  customerName: string;
  maxDevices: number;
  expiresAt: string; // YYYY-MM-DD or '' for lifetime
  workspaceId: string;
  ownerUid: string;
  ownerEmail: string;
  notes: string;
  createdByUid: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface UserProfileRecord {
  uid: string;
  email: string;
  displayName: string;
  workspaceId: string;
  role: 'owner' | 'member';
  licenseCode: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function normalizeLicenseCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9\-]/g, '')
    .slice(0, 40);
}

export function generateLicenseCode(prefix = 'SHN'): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const seg = (start: number) =>
    Array.from(bytes.slice(start, start + 4))
      .map((b) => CODE_CHARS[b % CODE_CHARS.length])
      .join('');
  return `${prefix}-${seg(0)}-${seg(4)}-${seg(8)}`;
}

export function computeExpiryDate(plan: LicensePlan, baseDateISO?: string): string {
  if (plan === 'lifetime') return '';
  const start = baseDateISO && baseDateISO > todayISO() ? new Date(`${baseDateISO}T00:00:00Z`) : new Date();
  start.setUTCDate(start.getUTCDate() + (plan === 'monthly' ? 30 : 365));
  return start.toISOString().slice(0, 10);
}

export function isLicenseExpired(lic: Pick<LicenseRecord, 'plan' | 'expiresAt'> | null | undefined): boolean {
  if (!lic) return false;
  if (lic.plan === 'lifetime' || !lic.expiresAt) return false;
  return lic.expiresAt < todayISO();
}

export function getPlanLabel(plan: LicensePlan): string {
  if (plan === 'monthly') return 'شهري (30 يوم)';
  if (plan === 'yearly') return 'سنوي (365 يوم)';
  return 'مدى الحياة';
}

export function getLicenseStatusLabel(lic: Pick<LicenseRecord, 'status' | 'plan' | 'expiresAt'>): string {
  if (lic.status === 'unused') return 'متاح للبيع';
  if (lic.status === 'suspended') return 'موقوف';
  if (isLicenseExpired(lic)) return 'منتهي';
  return 'مفعّل';
}

function clip(val: unknown, maxLen: number): string {
  return String(val ?? '').slice(0, maxLen);
}

function clipNonEmpty(val: unknown, fallback: string, maxLen: number): string {
  const s = String(val ?? '').trim();
  return (s || fallback).slice(0, maxLen);
}

export async function getUserProfile(uid: string): Promise<UserProfileRecord | null> {
  const path = `userProfiles/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'userProfiles', uid));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      uid: String(d.uid || uid),
      email: String(d.email || ''),
      displayName: String(d.displayName || ''),
      workspaceId: String(d.workspaceId || ''),
      role: d.role === 'owner' ? 'owner' : 'member',
      licenseCode: String(d.licenseCode || ''),
      createdAt: d.createdAt instanceof Timestamp ? d.createdAt : undefined,
      updatedAt: d.updatedAt instanceof Timestamp ? d.updatedAt : undefined,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
    if (msg.includes('permission') || msg.includes('offline') || msg.includes('unavailable')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function saveMemberUserProfile(
  user: User,
  workspaceId: string,
  displayName?: string
): Promise<void> {
  const cleanWs = sanitizeFirestoreId(workspaceId, 'ws');
  const existing = await getUserProfile(user.uid).catch(() => null);
  const path = `userProfiles/${user.uid}`;
  try {
    await setDoc(doc(db, 'userProfiles', user.uid), {
      uid: user.uid,
      email: clipNonEmpty(user.email || 'user@local', 'user@local', 160),
      displayName: clipNonEmpty(displayName || user.displayName || user.email || 'موظف', 'موظف', 100),
      workspaceId: cleanWs,
      role: 'member',
      licenseCode: '',
      createdAt: existing?.createdAt || serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function getLicenseByCode(rawCode: string): Promise<LicenseRecord | null> {
  const code = normalizeLicenseCode(rawCode);
  if (!code || code.length < 6) return null;
  const path = `licenses/${code}`;
  try {
    const snap = await getDoc(doc(db, 'licenses', code));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      code: String(d.code || code),
      plan: (['monthly', 'yearly', 'lifetime'].includes(String(d.plan)) ? d.plan : 'yearly') as LicensePlan,
      status: (['unused', 'active', 'suspended'].includes(String(d.status)) ? d.status : 'unused') as LicenseStatus,
      customerName: String(d.customerName || ''),
      maxDevices: Number(d.maxDevices || 5),
      expiresAt: String(d.expiresAt || ''),
      workspaceId: String(d.workspaceId || ''),
      ownerUid: String(d.ownerUid || ''),
      ownerEmail: String(d.ownerEmail || ''),
      notes: String(d.notes || ''),
      createdByUid: String(d.createdByUid || ''),
      createdAt: d.createdAt instanceof Timestamp ? d.createdAt : undefined,
      updatedAt: d.updatedAt instanceof Timestamp ? d.updatedAt : undefined,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
    if (msg.includes('permission') || msg.includes('insufficient')) {
      return null;
    }
    throw err;
  }
}

export async function listAllLicenses(): Promise<LicenseRecord[]> {
  const path = 'licenses';
  try {
    const snap = await getDocs(query(collection(db, 'licenses'), limit(500)));
    const items: LicenseRecord[] = snap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        code: String(d.code || docSnap.id),
        plan: (['monthly', 'yearly', 'lifetime'].includes(String(d.plan)) ? d.plan : 'yearly') as LicensePlan,
        status: (['unused', 'active', 'suspended'].includes(String(d.status)) ? d.status : 'unused') as LicenseStatus,
        customerName: String(d.customerName || ''),
        maxDevices: Number(d.maxDevices || 5),
        expiresAt: String(d.expiresAt || ''),
        workspaceId: String(d.workspaceId || ''),
        ownerUid: String(d.ownerUid || ''),
        ownerEmail: String(d.ownerEmail || ''),
        notes: String(d.notes || ''),
        createdByUid: String(d.createdByUid || ''),
        createdAt: d.createdAt instanceof Timestamp ? d.createdAt : undefined,
        updatedAt: d.updatedAt instanceof Timestamp ? d.updatedAt : undefined,
      };
    });
    return items.sort((a, b) => {
      const ta = a.createdAt?.toMillis?.() ?? 0;
      const tb = b.createdAt?.toMillis?.() ?? 0;
      return tb - ta;
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createLicense(
  adminUser: User,
  input: {
    code?: string;
    plan: LicensePlan;
    customerName: string;
    maxDevices: number;
    expiresAt?: string;
    notes?: string;
  }
): Promise<LicenseRecord> {
  const code = normalizeLicenseCode(input.code || generateLicenseCode());
  const expiresAt =
    input.plan === 'lifetime'
      ? ''
      : clip(input.expiresAt || computeExpiryDate(input.plan), 20);
  const maxDevices = Math.max(1, Math.min(100, Math.round(Number(input.maxDevices) || 5)));
  const path = `licenses/${code}`;
  try {
    await setDoc(doc(db, 'licenses', code), {
      code,
      plan: input.plan,
      status: 'unused',
      customerName: clip(input.customerName.trim(), 120),
      maxDevices,
      expiresAt,
      workspaceId: '',
      ownerUid: '',
      ownerEmail: '',
      notes: clip((input.notes || '').trim(), 300),
      createdByUid: adminUser.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      code,
      plan: input.plan,
      status: 'unused',
      customerName: clip(input.customerName.trim(), 120),
      maxDevices,
      expiresAt,
      workspaceId: '',
      ownerUid: '',
      ownerEmail: '',
      notes: clip((input.notes || '').trim(), 300),
      createdByUid: adminUser.uid,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateLicense(
  lic: LicenseRecord,
  patch: Partial<
    Pick<
      LicenseRecord,
      'plan' | 'status' | 'customerName' | 'maxDevices' | 'expiresAt' | 'workspaceId' | 'ownerUid' | 'ownerEmail' | 'notes'
    >
  >
): Promise<void> {
  const path = `licenses/${lic.code}`;
  try {
    const nextPlan = patch.plan ?? lic.plan;
    await setDoc(doc(db, 'licenses', lic.code), {
      code: lic.code,
      plan: nextPlan,
      status: patch.status ?? lic.status,
      customerName: clip(patch.customerName ?? lic.customerName, 120),
      maxDevices: Math.max(1, Math.min(100, Math.round(Number(patch.maxDevices ?? lic.maxDevices) || 5))),
      expiresAt: nextPlan === 'lifetime' ? '' : clip(patch.expiresAt ?? lic.expiresAt, 20),
      workspaceId: clip(patch.workspaceId ?? lic.workspaceId, 128),
      ownerUid: clip(patch.ownerUid ?? lic.ownerUid, 128),
      ownerEmail: clip(patch.ownerEmail ?? lic.ownerEmail, 160),
      notes: clip(patch.notes ?? lic.notes, 300),
      createdByUid: lic.createdByUid,
      createdAt: lic.createdAt || serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteLicense(code: string): Promise<void> {
  const clean = normalizeLicenseCode(code);
  const path = `licenses/${clean}`;
  try {
    await deleteDoc(doc(db, 'licenses', clean));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function activateLicenseAndCreateWorkspace(
  user: User,
  rawCode: string,
  companyName: string,
  initialDb: ErpDatabase,
  includeCatalog: boolean
): Promise<{ workspaceId: string; license: LicenseRecord }> {
  const code = normalizeLicenseCode(rawCode);
  if (!code || code.length < 6) {
    throw new Error('INVALID_CODE');
  }
  const lic = await getLicenseByCode(code);
  if (!lic) {
    throw new Error('NOT_FOUND');
  }
  if (lic.status !== 'unused') {
    throw new Error('ALREADY_USED');
  }

  const shortUid = user.uid.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toLowerCase() || 'usr';
  const workspaceId = sanitizeFirestoreId(`ws_${shortUid}_${Date.now().toString(36)}`, 'ws');
  const existingProfile = await getUserProfile(user.uid).catch(() => null);
  const s = initialDb.settings;
  const finalCompany = clipNonEmpty(companyName, 'شركتي', 120);

  // Step 1: Atomically create workspace + claim license + write userProfile
  const batch = writeBatch(db);
  batch.set(doc(db, 'workspaces', workspaceId), {
    id: workspaceId,
    ownerUid: sanitizeFirestoreId(user.uid, 'usr'),
    ownerEmail: clipNonEmpty(user.email || BOOTSTRAPPED_ADMIN_EMAIL, BOOTSTRAPPED_ADMIN_EMAIL, 160),
    companyName: finalCompany,
    licensedTo: finalCompany,
    currency: clipNonEmpty(s.currency, 'ج.م', 16),
    defaultTaxRate: Number(s.defaultTaxRate) || 0,
    phone: clip(s.phone, 40),
    address: clip(s.address, 240),
    invoiceFooter: clip(`شكراً لتعاملكم معنا — ${finalCompany}`, 400),
    openingCashBalance: 0,
    seeded: includeCatalog,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.update(doc(db, 'licenses', code), {
    status: 'active',
    workspaceId,
    ownerUid: sanitizeFirestoreId(user.uid, 'usr'),
    ownerEmail: clipNonEmpty(user.email || '', 'buyer@local', 160),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'userProfiles', user.uid), {
    uid: sanitizeFirestoreId(user.uid, 'usr'),
    email: clipNonEmpty(user.email || '', 'buyer@local', 160),
    displayName: clipNonEmpty(user.displayName || finalCompany, finalCompany, 100),
    workspaceId,
    role: 'owner',
    licenseCode: code,
    createdAt: existingProfile?.createdAt || serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await batch.commit();

  // Step 2: Create owner member doc (workspace now exists so isWorkspaceOwner passes)
  await setDoc(doc(db, 'workspaces', workspaceId, 'members', user.uid), {
    uid: sanitizeFirestoreId(user.uid, 'usr'),
    displayName: clipNonEmpty(user.displayName || finalCompany, 'مدير النظام', 100),
    role: 'admin',
    staffId: sanitizeFirestoreId(s.activeUserId || 'usr_admin', 'usr'),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // Step 3: Populate initial subcollections (empty or catalog)
  await initializeWorkspaceSubcollections(workspaceId, user, {
    ...initialDb,
    settings: {
      ...s,
      companyName: finalCompany,
      licensedTo: finalCompany,
    },
  });

  return {
    workspaceId,
    license: {
      ...lic,
      status: 'active',
      workspaceId,
      ownerUid: user.uid,
      ownerEmail: user.email || '',
    },
  };
}

export async function renewWorkspaceLicense(
  user: User,
  existingWorkspaceId: string,
  rawNewCode: string
): Promise<LicenseRecord> {
  const code = normalizeLicenseCode(rawNewCode);
  if (!code || code.length < 6) {
    throw new Error('INVALID_CODE');
  }
  const lic = await getLicenseByCode(code);
  if (!lic) {
    throw new Error('NOT_FOUND');
  }
  if (lic.status !== 'unused') {
    throw new Error('ALREADY_USED');
  }
  const existingProfile = await getUserProfile(user.uid).catch(() => null);
  const batch = writeBatch(db);
  batch.update(doc(db, 'licenses', code), {
    status: 'active',
    workspaceId: existingWorkspaceId,
    ownerUid: sanitizeFirestoreId(user.uid, 'usr'),
    ownerEmail: clipNonEmpty(user.email || '', 'buyer@local', 160),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'userProfiles', user.uid), {
    uid: sanitizeFirestoreId(user.uid, 'usr'),
    email: clipNonEmpty(user.email || '', 'buyer@local', 160),
    displayName: clipNonEmpty(existingProfile?.displayName || user.displayName || 'صاحب الشركة', 'صاحب الشركة', 100),
    workspaceId: existingWorkspaceId,
    role: 'owner',
    licenseCode: code,
    createdAt: existingProfile?.createdAt || serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  await batch.commit();

  return {
    ...lic,
    status: 'active',
    workspaceId: existingWorkspaceId,
    ownerUid: user.uid,
    ownerEmail: user.email || '',
  };
}

export interface SupportConfig {
  whatsappPhone: string;
  supportHours: string;
}

export const DEFAULT_SUPPORT_CONFIG: SupportConfig = {
  whatsappPhone: '01105413112',
  supportHours: 'يومياً من 09:00 صباحاً حتى 06:00 مساءً',
};

export function normalizeWhatsAppDigits(raw: string): string {
  const digits = String(raw || '').replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) return digits.slice(2);
  // Common Egyptian local format (01xxxxxxxxx -> 201xxxxxxxxx)
  if (digits.length === 11 && digits.startsWith('01')) return `2${digits}`;
  return digits;
}

export function buildWhatsAppUrl(phone: string, message?: string): string {
  const digits = normalizeWhatsAppDigits(phone);
  if (!digits) return '';
  const queryText = message ? `?text=${encodeURIComponent(message)}` : '';
  return `https://wa.me/${digits}${queryText}`;
}

export async function getSupportConfig(): Promise<SupportConfig> {
  const path = 'appSettings/public';
  try {
    const snap = await getDoc(doc(db, 'appSettings', 'public'));
    if (!snap.exists()) return DEFAULT_SUPPORT_CONFIG;
    const d = snap.data();
    return {
      whatsappPhone: clip(d.whatsappPhone, 30),
      supportHours: clipNonEmpty(d.supportHours, DEFAULT_SUPPORT_CONFIG.supportHours, 120),
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
    if (msg.includes('permission') || msg.includes('offline') || msg.includes('unavailable')) {
      return DEFAULT_SUPPORT_CONFIG;
    }
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function saveSupportConfig(config: SupportConfig): Promise<SupportConfig> {
  const path = 'appSettings/public';
  const cleaned: SupportConfig = {
    whatsappPhone: clip(config.whatsappPhone.trim(), 30),
    supportHours: clipNonEmpty(config.supportHours, DEFAULT_SUPPORT_CONFIG.supportHours, 120),
  };
  try {
    await setDoc(doc(db, 'appSettings', 'public'), {
      whatsappPhone: cleaned.whatsappPhone,
      supportHours: cleaned.supportHours,
      updatedAt: serverTimestamp(),
    });
    return cleaned;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}
