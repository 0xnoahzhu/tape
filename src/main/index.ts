// Main process entry: creates the services, the window and the IPC bridge.

import * as fs from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, dialog, ipcMain, powerMonitor, screen, session, shell, type WebContents } from 'electron';
import { EVENT_CHANNEL, INVOKE_METHODS, invokeChannel, LOCKED_MESSAGE, type TapeEvent, type TapeHandlers } from '@shared/ipc';
import type { AppSnapshot } from '@shared/types';
import type { MainContext } from './context';
import { createStore } from './store';
import { createDatabase } from './db';
import { apiLogDir, createApiLog, createLogViewers } from './ib/apiLog';
import { createConnection } from './ib/connection';
import { createNotifier } from './notifications';
import { createContractService } from './market/contracts';
import { createQuoteService } from './market/quotes';
import { createHistoryService } from './market/history';
import { createDepthService } from './market/depth';
import { createOptionsService } from './market/options';
import { createPositioningService } from './market/positioning';
import { createCorporateEventsService } from './market/corporateEvents';
import { createMarketCheckService } from './market/marketCheck';
import { createAlertService } from './market/alerts';
import { createNewsService } from './market/news';
import { createAccountService } from './ib/account';
import { createOrderService } from './ib/orders';
import { createAppearance, titleBarOverlay } from './appearance';
import { installMenu } from './menu';
import { setupDevCapture } from './devCapture';
import { createMessages } from './i18n';
import { createDispatch } from './ipcDispatch';
import { onRendererReset } from './rendererReset';
import { createBiometrics } from './lock/biometrics';
import { createLockFile, LOCK_FILE } from './lock/lockFile';
import { readResetMarker, removeResetMarker, startReset, wipeTapeData, type WipeResult } from './lock/reset';
import { createLockService } from './lock/service';
import { createSettingsGuard } from './lock/settingsGuard';
import { createUpdater } from './updater';
import { createUpdaterBackend } from './updaterBackend';

const here = fileURLToPath(new URL('.', import.meta.url));
const isDev = !app.isPackaged && !!process.env.VITE_DEV_SERVER_URL;

app.setName('Tape');
// Development: isolate profiles (settings, logs, single-instance lock) per run.
if (process.env.TAPE_USER_DATA) app.setPath('userData', process.env.TAPE_USER_DATA);
// macOS notifications and the dock need a stable app id on Windows as well.
if (process.platform === 'win32') app.setAppUserModelId('app.tape.client');

// A second instance quits; it must never touch the files of the one that is running.
const primary = app.requestSingleInstanceLock();
if (!primary) app.quit();

// Phase 2 of a Forgot-PIN reset (see lock/reset.ts): delete Tape's files before any service opens them.
const userData = app.getPath('userData');
const resetMarker = primary ? readResetMarker(fs, userData) : null;
let resetResult: WipeResult | null = null;
if (resetMarker) {
  let logDir: string | null = null;
  try {
    logDir = apiLogDir();
  } catch (err) {
    console.error('[reset] no log folder:', err);
  }
  resetResult = wipeTapeData(fs, { userData, logDir, marker: resetMarker });
}
/** This launch follows a reset; the first snapshot tells the renderer (it opens Settings › Connection). */
let afterReset = resetMarker != null;

const m = createMessages({
  en: {
    resetIncompleteTitle: 'Reset incomplete',
    resetIncompleteBody: (names: string) => `These files of Tape could not be deleted: ${names}. You can delete them yourself.`,
    vaultGoneTitle: 'Data folder not available',
    vaultGoneBody: (path: string) =>
      `${path} is gone (moved, deleted, or its drive was disconnected). Tape cannot be used until it is back or another folder is chosen; nothing is saved meanwhile.`,
  },
  zh: {
    resetIncompleteTitle: '重置未完成',
    resetIncompleteBody: (names: string) => `以下 Tape 文件未能删除：${names}。可以手动删除。`,
    vaultGoneTitle: '数据目录不可用',
    vaultGoneBody: (path: string) => `${path} 已不存在（被移动、删除，或所在的硬盘已断开）。在它恢复或选择其他文件夹之前，Tape 无法使用，期间不会保存任何数据。`,
  },
});

let mainWindow: BrowserWindow | null = null;
/** A main window is being replaced (replaceMainWindow): the old one is closing. */
let replacingWindow = false;

const ctx = {
  // Development builds only, ignored when packaged (like TAPE_FAKE_BIOMETRICS).
  demo: !app.isPackaged && process.env.TAPE_DEMO === '1',
  isDev,
  emit(event: TapeEvent) {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(EVENT_CHANNEL, event);
    }
    // The data folder serves the login's account from the moment the connection names it, before
    // the services hear of the new session (store.ts, onVaultChanged below).
    if (event.type === 'connection' && event.state.account) ctx.store.setAccount(event.state.account);
  },
  getMainWindow: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
  showMainWindow() {
    const win = ctx.getMainWindow();
    if (!win) return void createWindow();
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  },
  replaceMainWindow() {
    const old = ctx.getMainWindow();
    if (!old || replacingWindow) return;
    replacingWindow = true;
    // Closed first, then opened: quote subscriptions are held for one renderer at a time (rendererReset.ts).
    old.once('closed', () => {
      replacingWindow = false;
      createWindow('settings');
    });
    old.close();
  },
} as MainContext;

// Order matters only for construction; services reach each other lazily through ctx.
ctx.store = createStore();
ctx.db = createDatabase(ctx);
ctx.apiLog = createApiLog(ctx);
ctx.ib = createConnection(ctx);
ctx.notifier = createNotifier(ctx);
ctx.contracts = createContractService(ctx);
ctx.quotes = createQuoteService(ctx);
ctx.history = createHistoryService(ctx);
ctx.depth = createDepthService(ctx);
ctx.options = createOptionsService(ctx);
ctx.positioning = createPositioningService(ctx);
ctx.corporateEvents = createCorporateEventsService(ctx);
ctx.marketCheck = createMarketCheckService(ctx);
ctx.news = createNewsService(ctx);
ctx.alerts = createAlertService(ctx);
ctx.account = createAccountService(ctx);
ctx.orders = createOrderService(ctx);
ctx.appearance = createAppearance(ctx);
ctx.lock = createLockService({
  store: createLockFile(join(userData, LOCK_FILE)),
  biometrics: createBiometrics({ platform: process.platform, isPackaged: app.isPackaged, fake: process.env.TAPE_FAKE_BIOMETRICS }),
  lockSettings: () => ctx.store.getSettings().lock,
  lang: () => ctx.store.getSettings().appearance.language,
  getWindow: () => ctx.getMainWindow(),
  idleSeconds: () => powerMonitor.getSystemIdleTime(),
});
ctx.updater = createUpdater({
  backend: createUpdaterBackend(),
  auto: () => ctx.store.getSettings().updates.auto,
  emit: (update) => ctx.emit({ type: 'update', update }),
});

const apiLogViewers = createLogViewers(ctx.apiLog);
// Settings changes that weaken the lock need the PIN (lock/settingsGuard.ts).
const settingsGuard = createSettingsGuard({ store: ctx.store, lock: ctx.lock });

// Appearance subscribes first (in its factory), so the theme is applied before this broadcast.
ctx.store.onSettingsChanged((settings) => ctx.emit({ type: 'settings', settings, dark: ctx.appearance.isDark() }));
ctx.store.onSettingsChanged(() => ctx.updater.autoChanged());
// Another account or data folder: its lists replace the shown ones (the alerts service sends its own).
// The folder in use going away is an alarm: the renderer covers the app until it is back.
let vaultStatus = ctx.store.getVault().status;
/** The launch's auto-connect waits for a usable data folder (the first launch's choice, a drive back). */
let connectWaiting = false;
ctx.store.onVaultChanged((vault) => {
  const wasOk = vaultStatus === 'ok';
  vaultStatus = vault.status;
  ctx.emit({ type: 'vault', vault });
  ctx.emit({ type: 'watchlists', watchlists: ctx.store.getWatchlists() });
  ctx.emit({ type: 'notifications', notifications: ctx.store.getNotifications() });
  if (wasOk && vault.status === 'unavailable') {
    const path = vault.path ?? '';
    ctx.notifier.alarm(m.both((t) => t.vaultGoneTitle), m.both((t) => t.vaultGoneBody(path)));
  }
  if (connectWaiting && vault.status === 'ok') autoConnect();
});
// Windows: the caption buttons keep the lock screen's background until its unlock animation has
// played (lock/LockScreen: at most ~1.1 s after main reports unlocked); locking switches at once.
const UNLOCK_ANIMATION_MS = 1100;
let overlayTimer: ReturnType<typeof setTimeout> | null = null;
ctx.lock.onChange((state, prev) => {
  if (state.locked !== prev.locked) {
    if (overlayTimer) clearTimeout(overlayTimer);
    overlayTimer = null;
    if (state.locked) ctx.appearance.setLocked(true);
    else
      overlayTimer = setTimeout(() => {
        overlayTimer = null;
        ctx.appearance.setLocked(false);
      }, UNLOCK_ANIMATION_MS);
  }
  ctx.emit({ type: 'lock', state });
});
ctx.appearance.setLocked(ctx.lock.isLocked());

/**
 * Forgot PIN (phase 1, see lock/reset.ts). Development and capture runs exit without restarting (a
 * dev restart would load a stopped Vite server; a capture restart would replay the steps); their
 * next launch finishes the reset.
 */
function resetApp(confirmation: string): Promise<void> {
  return startReset(confirmation, {
    fs,
    userData,
    keep: () => ctx.store.getSettings().appearance,
    teardown: [() => ctx.ib.disconnect(), () => ctx.db.close()],
    relaunch: !ctx.isDev && !process.env.TAPE_CAPTURE_DIR,
    app,
    argv: process.argv,
  });
}

function snapshot(): AppSnapshot {
  return {
    platform: process.platform,
    appVersion: app.getVersion(),
    demo: ctx.demo,
    settings: ctx.store.getSettings(),
    dark: ctx.appearance.isDark(),
    connection: ctx.ib.getState(),
    account: ctx.account.getSummary(),
    positions: ctx.account.getPositions(),
    positionsLoaded: ctx.account.positionsLoaded(),
    orders: ctx.orders.getOrders(),
    executions: ctx.orders.getExecutions(),
    watchlists: ctx.store.getWatchlists(),
    priceAlerts: ctx.alerts.list(),
    alertStatuses: ctx.alerts.statuses(),
    notifications: ctx.store.getNotifications(),
    logFilePath: ctx.apiLog.filePath(),
    lock: ctx.lock.getState(),
    afterReset: takeAfterReset(),
    marketDataCheck: ctx.marketCheck.getState(),
    vault: ctx.store.getVault(),
    update: ctx.updater.getState(),
  };
}

function takeAfterReset(): boolean {
  const value = afterReset;
  afterReset = false;
  return value;
}

const handlers: TapeHandlers = {
  getSnapshot: async () => snapshot(),
  updateSettings: async (patch) => settingsGuard.update(patch),
  updateLockSettings: async (lock, token) => settingsGuard.updateLock(lock, token),
  connect: () => ctx.ib.connect(),
  disconnect: () => ctx.ib.disconnect(),
  setQuoteSubscriptions: async (owner, subs) => ctx.quotes.setRendererSubscriptions(owner, subs),
  resendQuotes: async (keys) => ctx.quotes.resend(keys),
  getHistory: (req) => ctx.history.get(req),
  getOlderBars: (req, before, limit) => ctx.history.getOlder(req, before, limit),
  searchSymbols: (pattern) => ctx.contracts.search(pattern),
  getContractInfo: (c) => ctx.contracts.getInfo(c),
  setDepthSubscription: (c) => ctx.depth.set(c),
  getOptionChainParams: (c) => ctx.options.getChainParams(c),
  scanPositioning: (u, options) => ctx.positioning.scan(u, options),
  cancelPositioningScan: async () => ctx.positioning.cancel(),
  getPositioning: (u, days) => ctx.positioning.get(u, days),
  getEarnings: (underlyings) => ctx.corporateEvents.getEarnings(underlyings),
  checkMarketData: (opts) => ctx.marketCheck.run({ depth: !!opts?.depth, trigger: opts?.auto ? 'auto' : 'user' }),
  getCacheStats: () => ctx.db.stats(),
  clearMarketDataCache: () => ctx.db.clearMarketData(),
  placeOrder: (req, session) => ctx.orders.place(req, session),
  modifyOrder: (id, req, session) => ctx.orders.modify(id, req, session),
  previewOrder: (req, session) => ctx.orders.preview(req, session),
  cancelOrder: (ref, session) => ctx.orders.cancel(ref, session),
  cancelAllOrders: (expect) => ctx.orders.cancelAll(expect),
  refreshOrders: () => ctx.orders.refreshOrders(),
  refreshExecutions: () => ctx.orders.refreshExecutions(),
  saveWatchlists: async (lists) => {
    try {
      ctx.store.setWatchlists(lists);
    } finally {
      // Refused (no account): the renderer's optimistic copy goes back to what is stored.
      ctx.emit({ type: 'watchlists', watchlists: ctx.store.getWatchlists() });
    }
  },
  upsertPriceAlert: async (alert) => ctx.alerts.upsert(alert),
  setPriceAlertsActive: async (ids, active) => ctx.alerts.setActive(ids, active),
  deletePriceAlerts: async (ids) => ctx.alerts.remove(ids),
  getAlertStatuses: async () => ctx.alerts.statuses(),
  getNewsProviders: () => ctx.news.loadProviders(),
  notify: async (n) => void ctx.notifier.notify(n),
  markNotificationsRead: async (ids) => ctx.notifier.markRead(ids),
  testNotification: async (category) => ctx.notifier.test(category),
  getApiLog: async () => ctx.apiLog.getEntries(),
  // `this` is the calling renderer (see below): a reload or a closed window ends its stream.
  setApiLogStreaming: async function (this: WebContents, on) {
    apiLogViewers.set(this, on);
  },
  clearApiLog: async () => {
    ctx.apiLog.clear();
    ctx.emit({ type: 'apiLog', entries: [], reset: true, logFilePath: ctx.apiLog.filePath() });
  },
  apiLogExpiring: (keepDays) => ctx.apiLog.expiring(keepDays),
  exportApiLog: async () => {
    const win = ctx.getMainWindow();
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const options = { defaultPath: `tape-api-${stamp}.log`, filters: [{ name: 'Log', extensions: ['log', 'txt'] }] };
    const res = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
    if (res.canceled || !res.filePath) return null;
    // Locking cannot close the native dialog: someone may have clicked Save after Tape locked.
    if (ctx.lock.isLocked()) throw new Error(LOCKED_MESSAGE);
    await ctx.apiLog.exportTo(res.filePath);
    return res.filePath;
  },
  revealLogFile: async () => shell.showItemInFolder(ctx.apiLog.filePath()),
  setVaultFolder: async (how) => {
    if (how !== 'open' && how !== 'move') throw new Error('Invalid action');
    const win = ctx.getMainWindow();
    const options = { ...(ctx.store.getVault().path ? { defaultPath: ctx.store.getVault().path! } : {}), properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'> };
    const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (res.canceled || !res.filePaths[0]) return null;
    // Locking cannot close the native dialog (see exportApiLog).
    if (ctx.lock.isLocked()) throw new Error(LOCKED_MESSAGE);
    return ctx.store.setVaultDir(res.filePaths[0], how);
  },
  recheckVaultFolder: async () => ctx.store.recheckVault(),
  revealVaultFolder: async () => {
    const path = ctx.store.getVault().path;
    if (path) await shell.openPath(path);
  },
  openExternal: async (url) => {
    if (/^https:\/\//.test(url)) await shell.openExternal(url);
  },
  checkForUpdates: () => ctx.updater.check(),
  downloadUpdate: async () => ctx.updater.download(),
  installUpdate: async () => ctx.updater.install(),
  getLockState: () => ctx.lock.refreshBiometrics(),
  lock: async () => {
    if (!ctx.lock.lock()) throw new Error('Set a PIN first');
  },
  unlockWithPin: (pin) => ctx.lock.unlockWithPin(pin),
  unlockWithBiometrics: () => ctx.lock.unlockWithBiometrics(),
  verifyLockPin: (pin) => ctx.lock.verifyPin(pin),
  verifyLockBiometrics: () => ctx.lock.verifyBiometrics(),
  setLockPin: (pin, token) => ctx.lock.setPin(pin, token),
  removeLockPin: (token) => ctx.lock.removePin(token),
  resetApp,
};

// While locked, only the methods LOCK_POLICY allows reach their handler (ipcDispatch.ts); without a
// usable data folder, neither do the other ones it denies, but choosing a folder.
const VAULT_METHODS: ReadonlySet<string> = new Set(['setVaultFolder', 'recheckVaultFolder', 'revealVaultFolder']);
for (const method of INVOKE_METHODS) {
  const dispatch = createDispatch(method, handlers, () => ctx.lock.isLocked(), VAULT_METHODS.has(method) ? undefined : () => ctx.store.vaultProblem());
  ipcMain.handle(invokeChannel(method), (event, ...args: unknown[]) => dispatch(event.sender, args));
}

/** Saved bounds, or null when they no longer intersect any connected display. */
function visibleSavedBounds() {
  const saved = ctx.store.getWindowBounds();
  if (!saved || saved.x == null || saved.y == null) return saved;
  const { x, y, width, height } = saved;
  const onScreen = screen.getAllDisplays().some(({ workArea: a }) => x < a.x + a.width - 80 && x + width > a.x + 80 && y < a.y + a.height - 40 && y + height > a.y);
  return onScreen ? saved : { width, height, maximized: saved.maximized };
}

/** The main window; `open` 'settings' opens it on Settings › General (after replaceMainWindow). */
function createWindow(open?: 'settings'): BrowserWindow {
  const saved = visibleSavedBounds();
  const look = ctx.appearance.windowOptions();
  const win = new BrowserWindow({
    ...look,
    width: saved?.width ?? 1440,
    height: saved?.height ?? 900,
    ...(saved?.x != null && saved?.y != null ? { x: saved.x, y: saved.y } : {}),
    minWidth: 1180,
    minHeight: 720,
    show: false,
    title: 'Tape',
    // The top bar is the title bar (design: macOS traffic lights at the left edge of the bar,
    // Windows caption buttons at the right edge). On Windows / Linux the native caption buttons
    // are drawn as an overlay so snap layouts and hit testing stay native.
    titleBarStyle: 'hidden',
    ...(process.platform === 'darwin'
      ? { trafficLightPosition: { x: 20, y: 22 } }
      : { titleBarOverlay: titleBarOverlay(ctx.appearance.isDark(), ctx.lock.isLocked(), ctx.store.getSettings().appearance.style) }),
    webPreferences: {
      preload: join(here, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  mainWindow = win;
  ctx.appearance.attach(win, look.transparent === true);
  if (saved?.maximized) win.maximize();

  win.once('ready-to-show', () => win.show());
  setupDevCapture(win);
  const saveBounds = () => {
    if (win.isDestroyed() || win.isMinimized()) return;
    ctx.store.setWindowBounds({ ...win.getNormalBounds(), maximized: win.isMaximized() });
  };
  win.on('resize', saveBounds);
  win.on('move', saveBounds);
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });
  // A reload, a crash or closing the window ends the renderer: its quote owners go with it, and a
  // new one, which starts without quotes, gets whole quotes for what it subscribes.
  onRendererReset(win, () => ctx.quotes.resetRenderer());

  // Links open in the default browser; the app never navigates away from itself.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win.webContents.getURL()) e.preventDefault();
  });

  const query: Record<string, string> = open ? { open } : {};
  if (isDev) {
    const url = new URL(process.env.VITE_DEV_SERVER_URL!);
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    void win.loadURL(url.toString());
  } else {
    void win.loadFile(join(here, '../renderer/index.html'), { query });
  }
  return win;
}

/**
 * Connects at launch when the settings say so, once there is a usable data folder (a first launch
 * waits for the choice, connectWaiting). After a reset Tape starts disconnected (the user reviews Settings ›
 * Connection first).
 */
function autoConnect(): void {
  connectWaiting = false;
  if (resetMarker || !ctx.store.getSettings().connection.autoConnect || process.env.TAPE_NO_CONNECT === '1') return;
  if (ctx.store.getVault().status !== 'ok') return void (connectWaiting = true);
  ctx.ib.connect().catch(() => undefined);
}

app.on('second-instance', () => ctx.showMainWindow());

// A failure in the main process must not leave a packaged app running without a window.
process.on('uncaughtException', (err) => {
  console.error('[main] uncaught exception', err);
  if (app.isPackaged) dialog.showErrorBox('Tape', `${err.message}\n\n${err.stack ?? ''}`);
});

app.whenReady().then(async () => {
  if (resetMarker) {
    // Renderer storage (localStorage, IndexedDB, caches) of the reset profile; the marker goes last.
    await session.defaultSession.clearStorageData().catch((err: unknown) => console.error('[reset] clearStorageData failed:', err));
    await session.defaultSession.clearCache().catch(() => undefined);
    removeResetMarker(fs, userData);
    if (resetResult?.failed.length) {
      const names = resetResult.failed.join(', ');
      ctx.notifier.notify({ kind: 'sys', title: m.both((t) => t.resetIncompleteTitle), body: m.both((t) => t.resetIncompleteBody(names)) });
    }
  }
  installMenu(ctx);
  createWindow();
  autoConnect();
  ctx.lock.startAutoLock();
  // Time asleep counts as idle; Touch ID availability changes with the lid and keyboard. Checked
  // only when the lock screen may offer it (Windows Hello's check starts a PowerShell helper);
  // Settings › Privacy & Security checks whenever it opens.
  const refreshBiometrics = () => {
    if (ctx.lock.hasPin() && ctx.store.getSettings().lock.unlockWith === 'biometric') void ctx.lock.refreshBiometrics();
  };
  powerMonitor.on('suspend', () => ctx.lock.checkIdle());
  powerMonitor.on('resume', () => {
    ctx.lock.checkIdle();
    refreshBiometrics();
  });
  refreshBiometrics();
  ctx.updater.start();
  app.on('activate', () => {
    if (replacingWindow) return;
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
    else ctx.showMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  ctx.lock.dispose();
  ctx.store.flush();
  void ctx.db.close();
  void ctx.ib.disconnect();
});
