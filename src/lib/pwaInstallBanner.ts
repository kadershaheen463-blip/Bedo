export const PWA_INSTALL_DISMISSED_KEY = 'saqr-pwa-install-dismissed-at';
export const PWA_INSTALL_REMIND_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

export function shouldShowPWAInstallBanner({
  isInstalled,
  dismissedAt,
  now,
}: {
  isInstalled: boolean;
  dismissedAt: number | null;
  now: number;
}): boolean {
  if (isInstalled) return false;
  if (dismissedAt === null || !Number.isFinite(dismissedAt)) return true;
  return now - dismissedAt >= PWA_INSTALL_REMIND_AFTER_MS;
}

export function parseDismissedAt(value: string | null): number | null {
  if (!value) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}
