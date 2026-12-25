import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseDismissedAt,
  PWA_INSTALL_REMIND_AFTER_MS,
  shouldShowPWAInstallBanner,
} from '../src/lib/pwaInstallBanner';

const now = 1_800_000_000_000;

test('shows install banner to a new visitor', () => {
  assert.equal(shouldShowPWAInstallBanner({ isInstalled: false, dismissedAt: null, now }), true);
});

test('hides install banner when already installed', () => {
  assert.equal(shouldShowPWAInstallBanner({ isInstalled: true, dismissedAt: null, now }), false);
});

test('hides after dismissal and reminds again after seven days', () => {
  assert.equal(
    shouldShowPWAInstallBanner({ isInstalled: false, dismissedAt: now - 1000, now }),
    false,
  );
  assert.equal(
    shouldShowPWAInstallBanner({
      isInstalled: false,
      dismissedAt: now - PWA_INSTALL_REMIND_AFTER_MS,
      now,
    }),
    true,
  );
});

test('parses only valid dismissal timestamps', () => {
  assert.equal(parseDismissedAt(String(now)), now);
  assert.equal(parseDismissedAt(null), null);
  assert.equal(parseDismissedAt('not-a-date'), null);
  assert.equal(parseDismissedAt('-5'), null);
});
