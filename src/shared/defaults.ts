// Defaults for first launch.

import { index, stock } from './contract';
import { defaultSounds } from './notificationSounds';
import { DEFAULT_CHART_ZONE, DEFAULT_CLOCK, DEFAULT_TIME_FORMAT } from './timeFormat';
import type { Lang, NotificationKind, Settings, UpColor, Watchlist } from './types';

export const NOTIFICATION_KINDS: readonly NotificationKind[] = ['fill', 'order', 'price', 'opt', 'conn', 'sys'];

export const DEFAULT_PORTS = { tws: { live: 7496, paper: 7497 }, gateway: { live: 4001, paper: 4002 } } as const;

/**
 * Price direction colours by language: red up for Chinese (the convention of Chinese markets and
 * apps), green up otherwise (the US convention, also for the US markets Tape trades). Only a new
 * profile gets it; a saved choice is kept whatever the language.
 */
export const defaultUpColor = (language: Lang): UpColor => (language === 'zh' ? 'cn' : 'us');

/** `platform` (process.platform) picks the default notification sounds. */
export function defaultSettings(language: Lang = 'en', platform = 'darwin'): Settings {
  return {
    connection: {
      mode: 'gateway',
      host: '127.0.0.1',
      port: DEFAULT_PORTS.gateway.paper,
      clientId: 7,
      autoConnect: true,
      autoReconnect: true,
    },
    trading: { defaultQty: 100, outsideRthDefault: false },
    appearance: { theme: 'system', language, timeFormat: DEFAULT_TIME_FORMAT, chartZone: DEFAULT_CHART_ZONE, clock: { ...DEFAULT_CLOCK }, tickerHideNoData: false, upColor: defaultUpColor(language), colorBlind: 'off', style: 'solid', showAccountId: true },
    features: { depth: false, depthSetByUser: false },
    notifications: {
      system: { fill: true, order: true, price: true, opt: true, conn: true, sys: true },
      sound: true,
      sounds: defaultSounds(platform),
      dndUntil: null,
    },
    apiLog: { writeFile: true, keepDays: 7 },
    updates: { auto: true },
    lock: { autoLock: '60', customMinutes: 90, unlockWith: 'biometric', sound: true },
  };
}

/**
 * The watchlist is one level of tabs: the groups of the TABS_LIST_ID list (the panel shows them as
 * tabs, with "All" before them). The TICKER_LIST_ID list holds the indices of the top bar's ticker;
 * indices cannot be traded, so they have their own place rather than a tab. These two are the
 * only lists, and both always exist (storeSchema.ts → sanitizeWatchlists).
 */
export const TABS_LIST_ID = 'main';
export const TICKER_LIST_ID = 'idx';

export function defaultWatchlists(): Watchlist[] {
  const s = (sym: string, name: string) => ({ contract: stock(sym), name });
  const i = (sym: string, exchange: string, en: string, zh: string) => ({ contract: index(sym, exchange), name: { en, zh } });
  return [
    {
      id: TABS_LIST_ID,
      name: { en: 'Watchlist', zh: '自选' },
      groups: [
        {
          id: 'g-tech',
          name: { en: 'Tech', zh: '科技' },
          items: [s('AAPL', 'Apple'), s('NVDA', 'NVIDIA'), s('MSFT', 'Microsoft'), s('AMD', 'AMD'), s('META', 'Meta'), s('AMZN', 'Amazon')],
        },
        { id: 'g-auto', name: { en: 'Auto', zh: '汽车' }, items: [s('TSLA', 'Tesla')] },
        { id: 'g-etf', name: 'ETF', items: [s('SPY', 'S&P 500 ETF'), s('QQQ', 'Nasdaq 100 ETF')] },
      ],
    },
    {
      id: TICKER_LIST_ID,
      name: { en: 'Indices', zh: '指数' },
      groups: [
        {
          id: 'g-us',
          name: { en: 'US', zh: '美股' },
          items: [
            i('SPX', 'CBOE', 'S&P 500', '标普 500'),
            i('NDX', 'NASDAQ', 'Nasdaq 100', '纳指 100'),
            i('INDU', 'CME', 'Dow Jones', '道琼斯'),
            i('RUT', 'RUSSELL', 'Russell 2000', '罗素 2000'),
            i('VIX', 'CBOE', 'Volatility index', '波动率指数'),
          ],
        },
        {
          id: 'g-macro',
          name: { en: 'Macro', zh: '宏观' },
          items: [i('TNX', 'CBOE', '10Y Treasury yield ×10', '10 年美债收益率 ×10'), i('DX', 'NYBOT', 'US Dollar index', '美元指数')],
        },
      ],
    },
  ];
}
