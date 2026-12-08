// Domain models shared by the main process and the renderer.
// Everything here must stay serializable (structured clone) because it crosses IPC.

import type { AddOnProfile } from './quoteProfiles';
import type { ChartZone, TimeFormat, TopBarClockSettings } from './timeFormat';

export type SecType = 'STK' | 'OPT' | 'IND' | 'FUT' | 'FOP' | 'CASH' | 'BAG' | 'CFD' | 'BOND' | 'WAR' | 'CRYPTO';
export type OptionRight = 'C' | 'P';
export type Lang = 'en' | 'zh';
/** Text that is generated in the main process and shown in either language. */
export type LocalizedText = { en: string; zh: string };
/** User-defined names are plain strings; built-in names are localized. */
export type LocalizedName = string | LocalizedText;

/** Identifies an instrument. `conId` is filled in once IB has resolved the contract. */
export interface ContractRef {
  symbol: string;
  secType: SecType;
  exchange: string;
  currency: string;
  primaryExchange?: string;
  conId?: number;
  /** Derivatives: expiry as YYYYMMDD. */
  lastTradeDate?: string;
  strike?: number;
  right?: OptionRight;
  multiplier?: number;
  localSymbol?: string;
  tradingClass?: string;
  /** Combo legs, only for secType BAG. */
  comboLegs?: ComboLeg[];
}

export interface ComboLeg {
  conId: number;
  ratio: number;
  action: OrderAction;
  exchange: string;
}

/** Result of a symbol search (reqMatchingSymbols). */
export interface SymbolMatch {
  contract: ContractRef;
  description: string;
  derivativeSecTypes: string[];
}

/** Static contract information (reqContractDetails), cached in the main process. */
export interface ContractInfo {
  contract: ContractRef;
  longName: string;
  industry?: string;
  category?: string;
  subcategory?: string;
  minTick: number;
  timeZoneId?: string;
  tradingHours?: string;
  liquidHours?: string;
  validExchanges?: string[];
  orderTypes?: string[];
  /** IB's stock type for STK contracts: 'COMMON', 'ETF', 'ADR', 'REIT', 'PREFERRED', … */
  stockType?: string;
  /** IB's price magnifier: 100 when prices are in the currency's minor unit (pence on the LSE). */
  priceMagnifier?: number;
  /**
   * Version of the mapping that built the entry (shared/contract.ts → CONTRACT_DETAILS_VERSION);
   * absent: 1. Persisted entries below the current version are fetched again (market/contracts.ts).
   */
  v?: number;
  /** The ISIN from IB's secIdList (stocks and ETFs; options carry none). */
  isin?: string;
  /** IB's market name: 'NMS' for a Nasdaq stock, the trading class for options and futures. */
  marketName?: string;
  /** Derivatives: the contract month, YYYYMM. */
  contractMonth?: string;
  /** Derivatives: IB's real expiration date, YYYYMMDD. */
  realExpirationDate?: string;
  /** Derivatives: the last trading time, 'HH:MM:SS' (or 'HH:MM'), in `lastTradeZone`. */
  lastTradeTime?: string;
  lastTradeZone?: string;
  /** The underlying: its symbol (a futures option's is the future's local symbol, 'ESZ6'), conId and type. */
  underSymbol?: string;
  underConId?: number;
  underSecType?: string;
  /** Bonds: IB's bondContractDetails. */
  bond?: BondDetails;
}

/** A bond's own details as IB sends them (bondContractDetails). */
export interface BondDetails {
  cusip?: string;
  /** The coupon as IB sends it. */
  coupon?: number;
  /** YYYYMMDD. */
  maturity?: string;
  issueDate?: string;
  bondType?: string;
  couponType?: string;
  /** IB's ratings text of the bond, as sent. */
  ratings?: string;
  callable?: boolean;
  putable?: boolean;
  convertible?: boolean;
  descAppend?: string;
  notes?: string;
}

// ---------------------------------------------------------------------------
// Market data

/** IB market data type as reported by the marketDataType callback. */
export type MarketDataType = 1 | 2 | 3 | 4; // live, frozen, delayed, delayed-frozen

/**
 * Generic tick profiles. The main process maps each profile to a genericTickList:
 * - basic:      quotes for watchlists, positions, ticket (318 = last RTH trade on stocks)
 * - underlying: dividends + option volume/OI, real-time historical and implied volatility, 52w stats
 *               (indices: without 318 and 456)
 * - option:     option contract quotes with model greeks, volume and open interest
 * - dividends:  basic + IB's dividend summary (generic tick 456, stocks only; live data only)
 * - mark:       basic + IB's mark price (generic tick 221 → tick 37), the base profile of every
 *               position's line (the Portfolio page's Price column); options carry it in basic already
 * - add-ons:    basic + the extra ticks of one column family (shared/quoteProfiles.ts), asked for
 *               only while a column shows them
 */
export type QuoteProfile = 'basic' | 'underlying' | 'option' | 'dividends' | 'mark' | AddOnProfile;

export interface QuoteSubscription {
  contract: ContractRef;
  profile: QuoteProfile;
}

/**
 * What IB answered for one market in an active market data check (see main/market/marketCheck.ts):
 * live (type 1), frozen (type 2: live entitlement, market closed), delayed (type 3 / 4) or no data
 * (an error, or no answer in time).
 */
export type MarketCheckStatus = 'live' | 'frozen' | 'delayed' | 'nodata';

/** The markets the check covers (the rows of Settings › Market data). */
export type MarketCheckMarket = 'stk' | 'opt' | 'depth' | 'ind';

/** One line the check opened or reused, and what IB answered on it. */
export interface MarketCheckProbe {
  status: MarketCheckStatus;
  /** Exchange of the line: 'SMART', or a primary exchange such as 'ARCA' / 'NASDAQ'. */
  exchange: string;
  marketDataType?: MarketDataType;
  /** IB's error or notice for the line (354, 10167, 10168, 10197, 309, …); -1 for Tape's own (no answer, no free line). */
  code?: number;
  message?: string;
  /** The line was already open for another owner (nothing new was requested). */
  reused?: boolean;
  /**
   * Why Tape itself reports no data (code -1): IB did not answer in time, no market data line was
   * free, the session closed, or no contract to test was found.
   */
  own?: 'timeout' | 'lines' | 'closed' | 'contract';
}

export interface MarketCheckItem {
  market: MarketCheckMarket;
  /** The market's overall status: the SMART line, or the primary exchange's when only that one is live. */
  status: MarketCheckStatus;
  /** What was checked: "SPY", "SPY 10/06 670 Call", "SPX". */
  instrument: string;
  /** The line that decides `status` (stocks: SMART). */
  probe: MarketCheckProbe;
  /**
   * Stocks: the same instrument on its primary exchange. When SMART is delayed or has no data and
   * this line is live, `status` is live with `via` set to its exchange.
   */
  primary?: MarketCheckProbe;
  /**
   * Live from these exchanges only: stocks whose SMART line is delayed but whose primary exchange is
   * live ("Live · ARCA only"), Level 2 that IB sends from some exchanges only (2152: "Live · IEX only").
   */
  via?: string;
  /**
   * Stocks: those the quotes service found SMART delayed and live on their primary exchange in this
   * app session (served from the exchange then, whether or not their line is still open).
   */
  fallback?: Array<{ symbol: string; exchange: string }>;
  /**
   * Level 2: a book without a 2152 that is not confirmed as the full book, since IB can still send
   * one (the line is watched on for a while, main/market/marketCheck.ts); stays when the session
   * closed or IB dropped the market data before the watch was over.
   */
  unconfirmed?: true;
  /** Epoch ms when this market was checked (depth keeps its time when a later check skips it). */
  checkedAt: number;
}

/** The result of the last market data check (kept by main, persisted in tape.db). */
export interface MarketDataCheck {
  checkedAt: number;
  /** The account and client id that were connected. */
  account?: string;
  clientId?: number;
  /**
   * 'auto': after connecting, or started by Settings › Market Data (an old result, no Level 2 answer for
   * the account, a competing session over); 'user': Check now.
   */
  trigger: 'auto' | 'user';
  items: MarketCheckItem[];
}

/** The last result and whether a check runs now (snapshot field and `marketDataCheck` events). */
export interface MarketDataCheckState {
  result: MarketDataCheck | null;
  running: boolean;
  /** While running: whether this check tests Level 2 (Check now, and Settings › Market Data without a Level 2 answer for the account). */
  depth?: boolean;
}

export interface Quote {
  key: string;
  bid?: number;
  ask?: number;
  last?: number;
  bidSize?: number;
  askSize?: number;
  lastSize?: number;
  /**
   * Previous session close (tick 9), or for a US stock whose line sends none the last completed
   * session's close from IB's daily bars (market/quotes.ts). Used as the change reference.
   */
  close?: number;
  open?: number;
  high?: number;
  low?: number;
  volume?: number;
  /** Last regular-trading-hours trade (tick 57). */
  lastRthTrade?: number;
  /** Mark price (tick 37). */
  mark?: number;
  /** Unix ms of the last trade, when known (RTVolume / tick 45). */
  lastTime?: number;
  week52High?: number;
  week52Low?: number;
  avgVolume?: number;
  halted?: boolean;
  /** IB's halted code (tick 49 / 90): 0 trading, 1 halted, 2 volatility halt. */
  haltCode?: 0 | 1 | 2;
  // Option model computation (tick 13) for option contracts.
  iv?: number;
  delta?: number;
  gamma?: number;
  theta?: number;
  vega?: number;
  undPrice?: number;
  /** IB's model price of the option (tick 13 optPrice). */
  optPrice?: number;
  /** Present value of the underlying's dividends until expiry (tick 13 pvDividend). */
  pvDividend?: number;
  /** Open interest of an option contract (ticks 27/28). */
  openInterest?: number;
  // Underlying statistics (profile 'underlying', add-ons 'range', 'volatility', 'optionFlow').
  histVol?: number; // tick 23, 30-day historical volatility
  /** Tick 58 (generic 411), real-time historical volatility. */
  rtHistVol?: number;
  impliedVol?: number; // tick 24, 30-day implied volatility
  callVolume?: number; // tick 29
  putVolume?: number; // tick 30
  callOpenInterest?: number; // tick 27
  putOpenInterest?: number; // tick 28
  /** Tick 87 (generic 105), average option volume in contracts. */
  avgOptionVolume?: number;
  week13Low?: number; // tick 15 (generic 165)
  week13High?: number; // tick 16
  week26Low?: number; // tick 17
  week26High?: number; // tick 18
  // Short sale (add-on 'shortSale').
  /** IB's shortable code (tick 46): above 2.5 at least 1000 shares to borrow, above 1.5 on locate, else none. */
  shortable?: number;
  /** Shares available to borrow (tick 89). */
  shortableShares?: number;
  /** IB's securities-lending fee rate (tick 111, generic 499), as sent. */
  borrowFee?: number;
  // Trading activity (add-ons 'activity', 'vwap', 'auction').
  tradeCount?: number; // tick 54
  tradeRate?: number; // tick 55, trades per minute
  volumeRate?: number; // tick 56, shares (futures: contracts) per minute
  volume3m?: number; // tick 63
  volume5m?: number; // tick 64
  volume10m?: number; // tick 65
  /** The day's VWAP, field 5 of RTVolume (tick 48, generic 233). */
  vwap?: number;
  auctionVolume?: number; // tick 34
  auctionPrice?: number; // tick 35
  auctionImbalance?: number; // tick 36
  regulatoryImbalance?: number; // tick 61
  // ETF NAV, futures and bonds (add-ons 'etfNav', 'futuresOi', 'bondFactor'; bond yields come with every bond line).
  etfNav?: number; // tick 96, else the frozen 97
  etfNavHigh?: number; // tick 98
  etfNavLow?: number; // tick 99
  futuresOpenInterest?: number; // tick 86
  bidYield?: number; // tick 50 (delayed 103)
  askYield?: number; // tick 51 (delayed 104)
  lastYield?: number; // tick 52
  bondFactor?: number; // tick 60
  /**
   * The exchanges at the SMART bid, ask and last trade, as IB's letter codes (ticks 32, 33, 84):
   * "PQV", "Z". Live lines only.
   */
  bidExch?: string;
  askExch?: string;
  lastExch?: string;
  /**
   * IB refused the line's generic ticks (error 321) and it runs without them: 'addOns' without the
   * add-on profiles' ticks, 'all' without any generic tick. Prices keep coming (market/quotes.ts).
   */
  ticksRefused?: 'addOns' | 'all';
  /**
   * IB's dividend summary (profile 'dividends', tick 59), or the last one IB sent for the
   * instrument when its line sends none (kept on disk, market/quotes.ts). An empty object: IB
   * reports no dividend for the instrument. Absent: not asked, or never sent.
   */
  dividends?: QuoteDividends;
  marketDataType?: MarketDataType;
  /**
   * Where the quote comes from when not from SMART: the stock's primary exchange, used while IB
   * sends this account SMART (consolidated) data delayed but that exchange's own data live. Its
   * bid / ask are that exchange's best, not the consolidated quote (see market/quotes.ts).
   */
  source?: { kind: 'primary'; exchange: string };
  /**
   * Last error for this subscription (e.g. 10197 competing live session, 354 not subscribed).
   * `final`: the line is dead (no data will arrive until the subscription changes), e.g. 200,
   * 354, 10168, 10186 or the line limit; otherwise the error is transient.
   */
  error?: { code: number; message: string; final?: boolean };
  updatedAt: number;
}

/** IB's dividend summary of an instrument (generic tick 456 → tick 59 "IB Dividends"). */
export interface QuoteDividends {
  /** Dividends paid over the past 12 months, per share. */
  past12m?: number;
  /** Dividends expected over the next 12 months, per share. */
  next12m?: number;
  /** Next ex-dividend date, YYYYMMDD. */
  nextDate?: string;
  /** Next dividend amount, per share. */
  nextAmount?: number;
}

// ---------------------------------------------------------------------------
// Corporate events (Wall Street Horizon, else IB's market scanner)

/**
 * - ok: IB answered (the list may be empty)
 * - unsubscribed: the account has no Wall Street Horizon subscription (IB error 10276 and kin)
 *   and IB refused its market scanner too
 * - unavailable: not connected, or IB did not answer
 */
export type CorporateEventsStatus = 'ok' | 'unsubscribed' | 'unavailable';

export interface EarningsEvent {
  /** Contract key of the underlying (contractKey of the ContractRef passed to getEarnings). */
  key: string;
  /** Earnings date, YYYYMMDD. */
  date: string;
  /** Before market open, after market close, during market hours; absent when unknown. */
  time?: 'bmo' | 'amc' | 'dmh';
  /** The release time in minutes after midnight New York, only when pinned exactly. */
  minutes?: number;
  /** Found through IB's market scanner (its nextEarningsDateTime); IB marks no date as confirmed. */
  estimated?: boolean;
}

export interface CorporateEarnings {
  status: CorporateEventsStatus;
  /** Upcoming earnings, soonest first (empty unless status is 'ok'). */
  events: EarningsEvent[];
  /** Where the dates come from: Wall Street Horizon, or (for some or all stocks) IB's market scanner. */
  source?: 'wsh' | 'scanner';
  /** The scanner is still looking up some stocks; ask again shortly. */
  pending?: boolean;
  /** Some stocks have no source: IB refused WSH and the scanner covers US dollar stocks only. */
  partial?: boolean;
  /** Some stocks are looked up again after this many ms (a failed scan, no price yet): ask again then. */
  retryInMs?: number;
}

/**
 * Chart intervals (bar sizes). Daily and longer keys keep their original names ('1D' … '1Y'),
 * which persisted preferences and cached series use; the UI labels them D, W, M, Q, Y.
 * See shared/timeframes.ts for their bar lengths and the picker groups.
 */
export type Timeframe =
  | '1s'
  | '5s'
  | '10s'
  | '15s'
  | '30s'
  | '45s'
  | '1m'
  | '3m'
  | '5m'
  | '10m'
  | '15m'
  | '30m'
  | '1h'
  | '2h'
  | '3h'
  | '4h'
  | '1D'
  | '1W'
  | '1M'
  | '1Q'
  | '1Y';

export interface HistoryRequest {
  contract: ContractRef;
  timeframe: Timeframe;
  /** Include extended-hours bars for intraday timeframes. */
  outsideRth?: boolean;
  /** TRADES by default; MIDPOINT for instruments without trades (indices fall back automatically). */
  whatToShow?: 'TRADES' | 'MIDPOINT' | 'OPTION_IMPLIED_VOLATILITY' | 'HISTORICAL_VOLATILITY';
  /**
   * The requesting view (e.g. "chart"): a newer request from the same slot supersedes older ones
   * that are still queued or loading (they reject with "superseded").
   */
  slot?: string;
  /** Bypass the cached result and fetch the newest bars (e.g. right after the close). */
  fresh?: boolean;
  /**
   * A background load (indicator alerts, main/market/alertBars.ts): it waits behind every view's
   * request, uses at most one request slot and its own small share of IB's historical requests;
   * a view asking for the same bars meanwhile lifts it to the view's priority.
   */
  background?: boolean;
  /**
   * A chart's request: a US stock's minute and hour bars with extended hours also take IB's
   * overnight session (the OVERNIGHT venue, 20:00–03:50 New York), merged in (main/market/history.ts).
   */
  overnight?: boolean;
}

export interface Bar {
  /** Bar start, unix seconds. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/** A page of older bars, for scrolling a chart back in time. */
export interface HistoryPage {
  /** Ascending, all strictly older than the requested `before` time. */
  bars: Bar[];
  /** True when nothing older exists (the earliest data IB has was reached), or `limited`. */
  done: boolean;
  /**
   * Paging stopped at IB's limit for the bar size, not at the start of the data: bars of 30
   * seconds or less go back six months (shared/timeframes.ts → SECONDS_HISTORY_DAYS).
   */
  limited?: boolean;
}

export interface DepthLevel {
  price: number;
  size: number;
  marketMaker?: string;
}

export interface DepthBook {
  key: string;
  bids: DepthLevel[];
  asks: DepthLevel[];
  updatedAt: number;
  error?: { code: number; message: string };
}

/** Option chain definition from reqSecDefOptParams. */
export interface OptionChainParams {
  exchange: string;
  underlyingConId: number;
  tradingClass: string;
  multiplier: number;
  /** YYYYMMDD, ascending. */
  expirations: string[];
  /** Ascending. */
  strikes: number[];
}

/**
 * One option of an open-interest scan (main/market/positioning.ts): what IB sent on its line.
 * Fields IB did not send stay out.
 */
export interface PositioningRow {
  /** YYYYMMDD. */
  expiry: string;
  strike: number;
  right: 'C' | 'P';
  multiplier: number;
  /** Open interest (contracts; as of the previous session's close, as IB reports it). */
  oi?: number;
  /** The session's volume (contracts). */
  volume?: number;
  /** IB's implied volatility (fraction). */
  iv?: number;
  delta?: number;
  gamma?: number;
}

/**
 * The scanned options of one underlying on one trading day. A day's scans merge into it (a later
 * scan of a contract replaces its row); `spot` and `updatedAt` are the last scan's.
 */
export interface PositioningSnapshot {
  /** contractKey of the underlying. */
  underlying: string;
  /** The New York trading day (YYYYMMDD, shared/session.ts → tradingDay). */
  day: string;
  updatedAt: number;
  /** The underlying's price IB's option models used (their median), when they sent one. */
  spot?: number;
  rows: PositioningRow[];
}

/** A running or finished open-interest scan (the `positioningScan` event). */
export interface PositioningProgress {
  underlying: string;
  done: number;
  total: number;
  running: boolean;
  error?: string;
}

/** What the local database (tape.db) holds, for Settings › Market data. */
export interface CacheStats {
  /** Size on disk: the database file plus its write-ahead log. */
  bytes: number;
  /** Stored bar series (contract + bar size + whatToShow + useRTH). */
  series: number;
  bars: number;
  /** Unix ms of the least recently used series, when there is one. */
  oldestAccess?: number;
}

// ---------------------------------------------------------------------------
// Account

export interface AccountSummary {
  account: string;
  currency: string;
  netLiquidation?: number;
  totalCashValue?: number;
  buyingPower?: number;
  availableFunds?: number;
  excessLiquidity?: number;
  initMarginReq?: number;
  maintMarginReq?: number;
  accruedDividend?: number;
  /** IB's `Cushion`: excess liquidity / net liquidation, as a fraction (0.942 = 94.2 %). */
  cushion?: number;
  /**
   * IB's leverage, gross position value / net liquidation (1.38 = 1.38×), of the securities segment
   * (`Leverage-S`, which a live account sends with the account updates; `Leverage` when IB answers it).
   */
  leverage?: number;
  /** IB's `Leverage-C`: the commodities segment's (futures, futures options), as sent. */
  leverageC?: number;
  /** IB's `GrossPositionValue-C`: whether the commodities segment holds anything (its leverage then shows). */
  grossPositionValueC?: number;
  /** IB's StockMarketValue / OptionMarketValue (account updates, in the account currency). */
  stockMarketValue?: number;
  optionMarketValue?: number;
  /** Account-level P&L from reqPnL, as IB sends it. */
  dailyPnL?: number;
  unrealizedPnL?: number;
  realizedPnL?: number;
  /**
   * IB's exchange rates by currency (account updates' ExchangeRate, `$LEDGER-ExchangeRate` on paper
   * accounts): units of the account currency per unit of that currency.
   */
  exchangeRates?: Record<string, number>;
  updatedAt: number;
}

export interface Position {
  account: string;
  key: string;
  contract: ContractRef;
  /** Signed quantity (negative = short). */
  quantity: number;
  /** IB's average cost as sent (per contract: the multiplier is included; IB includes commissions). */
  averageCost?: number;
  /** IB's multiplier, else the instrument's usual one (multiplierOf). */
  multiplier: number;
  /** updatePortfolio's figures, as IB sends them (pushed when the position changes, else every 3 minutes). */
  marketPrice?: number;
  marketValue?: number;
  unrealizedPnL?: number;
  realizedPnL?: number;
  /**
   * reqPnLSingle's figures, as IB sends them (real time, about once a second): the daily P&L, the
   * market value and the unrealized and realized P&L. IB's "no value" clears them.
   */
  dailyPnL?: number;
  pnlValue?: number;
  pnlUnrealized?: number;
  pnlRealized?: number;
  /** Industry from contract details; used for the sector allocation chart. */
  industry?: string;
  category?: string;
  /** Stock type from contract details ('COMMON', 'ETF', …); ETFs get their own sector. */
  stockType?: string;
  updatedAt: number;
}

// ---------------------------------------------------------------------------
// Orders

export type OrderAction = 'BUY' | 'SELL';
/**
 * Order types Tape sends (shared/orderRules.ts says which instruments and sessions take which).
 * The first five are the ticket's main row; the others are IB's touched, auction, midpoint /
 * pegged and trailing variants.
 */
export type OrderType =
  | 'LMT'
  | 'MKT'
  | 'STP'
  | 'STP LMT'
  | 'TRAIL'
  | 'TRAIL LIMIT'
  | 'MIT'
  | 'LIT'
  | 'MOC'
  | 'LOC'
  | 'MTL'
  | 'MIDPRICE'
  | 'REL'
  | 'SNAP MID'
  | 'SNAP MKT'
  | 'PEG MID'
  | 'TRAIL MIT'
  | 'TRAIL LIT';
export type TimeInForce = 'DAY' | 'GTC' | 'IOC' | 'FOK' | 'OPG' | 'GTD';
/**
 * When an order may work (see shared/orderTiming.ts for what combines with what):
 * 'regular' regular trading hours; 'extended' also pre-market and after-hours (IB's outsideRth);
 * 'overnight' only IB's overnight session of US stocks / ETFs (20:00–03:50 ET, exchange
 * OVERNIGHT); 'overnightDay' the overnight session and then the next trading day, pre-market and
 * after-hours included (SMART with includeOvernight; IB reports its TIF as "OVERNIGHT + DAY").
 */
export type TradingSession = 'regular' | 'extended' | 'overnight' | 'overnightDay';

/**
 * IB's trigger methods of simulated stops, touched orders and price conditions: 0 default (double
 * bid/ask for US options, last otherwise), 1 double bid/ask, 2 last, 3 double last, 4 bid/ask,
 * 7 last or bid/ask, 8 midpoint.
 */
export type TriggerMethod = 0 | 1 | 2 | 3 | 4 | 7 | 8;

export interface PriceConditionSpec {
  /** The instrument whose price is monitored (usually the order's underlying). */
  contract: ContractRef;
  operator: '>=' | '<=';
  price: number;
  /** Also trigger outside regular trading hours. */
  outsideRth: boolean;
}

/** One condition of an order (IB's order conditions). */
export type OrderConditionSpec =
  /** Price of an instrument (an index too) at or above / below a value. */
  | { kind: 'price'; contract: ContractRef; operator: '>=' | '<='; price: number; triggerMethod?: TriggerMethod }
  /** After a time, "yyyyMMdd HH:mm:ss US/Eastern" (IB takes "after" only). */
  | { kind: 'time'; time: string }
  /** Change of an instrument since the last close, in percent (-5 = down 5 %). */
  | { kind: 'percentChange'; contract: ContractRef; operator: '>=' | '<='; percent: number }
  /** Today's traded volume of an instrument (a whole number, at most 2^31 - 1). */
  | { kind: 'volume'; contract: ContractRef; operator: '>=' | '<='; volume: number }
  /** The account's margin cushion, in whole percent. */
  | { kind: 'margin'; operator: '>=' | '<='; percent: number }
  /** A trade of this symbol / security type in the account. */
  | { kind: 'execution'; symbol: string; secType: SecType };

export type OrderConditionItem = OrderConditionSpec & {
  /** How this condition combines with the next one (default 'and'; the last one's is not used). */
  join?: 'and' | 'or';
};

export interface OrderConditions {
  items: OrderConditionItem[];
  /** Cancel the order when the conditions are met, instead of submitting it (LMT and MIDPRICE only). */
  cancel?: boolean;
  /** The conditions are also evaluated outside regular trading hours. */
  outsideRth: boolean;
}

/** IB algos Tape offers (shared/orderRules.ts › ALGOS lists their parameters). */
export type AlgoStrategy =
  | 'Adaptive'
  | 'Vwap'
  | 'Twap'
  | 'ArrivalPx'
  | 'ClosePx'
  | 'PctVol'
  | 'PctVolPx'
  | 'PctVolSz'
  | 'PctVolTm'
  | 'DarkIce'
  | 'AD'
  | 'MinImpact'
  | 'BalanceImpactRisk';

/** Algo parameter values: numbers, switches, choices and times ("HH:MM" New York time). */
export type AlgoParamValue = string | number | boolean;

export interface AlgoSpec {
  strategy: AlgoStrategy;
  params: Record<string, AlgoParamValue>;
}

/** Stop types of a bracket's stop-loss and of an adjusted stop. */
export type StopOrderType = 'STP' | 'STP LMT' | 'TRAIL' | 'TRAIL LIMIT';

/**
 * Adjustable stop: once the order's instrument trades at `trigger`, IB turns the stop into another
 * stop (e.g. moves it to break-even, or makes it trail).
 */
export interface AdjustedStop {
  trigger: number;
  type: 'STP' | 'STP LMT' | 'TRAIL';
  /** New stop price (STP, STP LMT; the initial stop of TRAIL). */
  stopPrice?: number;
  /** New limit price (STP LMT). */
  limitPrice?: number;
  /** New trailing amount (TRAIL), in price or percent per `trailUnit`. */
  trailAmount?: number;
  trailUnit?: 'amount' | 'percent';
}

/** Take-profit and stop-loss children attached to an order. */
export interface BracketSpec {
  /** Take-profit limit price. */
  takeProfit?: number;
  /** Stop-loss stop price; for trailing stop-losses the initial stop. */
  stopLoss?: number;
  /** The stop-loss order type (default STP). */
  stopType?: StopOrderType;
  /** STP LMT stop-loss: limit price. */
  stopLimit?: number;
  /** TRAIL / TRAIL LIMIT stop-loss: trailing amount or percent (one of them). */
  stopTrailAmount?: number;
  stopTrailPercent?: number;
  /** TRAIL LIMIT stop-loss: limit offset from the stop. */
  stopLimitOffset?: number;
  /** Adjustable stop-loss. */
  adjust?: AdjustedStop;
}

/** OCA type: 1 cancel the others (with block), 2 reduce the others (with block), 3 reduce (no block). */
export type OcaType = 1 | 2 | 3;

export interface OrderRequest {
  contract: ContractRef;
  action: OrderAction;
  orderType: OrderType;
  /** Shares / contracts; 0 for a forex order sized by `cashQty`. */
  quantity: number;
  /**
   * Limit price: LMT, STP LMT, LIT, LOC; the optional price cap of MIDPRICE, REL and PEG MID.
   */
  limitPrice?: number;
  /** STP and STP LMT stop price; MIT and LIT trigger price. */
  stopPrice?: number;
  /** TRAIL, TRAIL LIMIT, TRAIL MIT, TRAIL LIT: either a percentage or an amount, plus the initial stop. */
  trailingPercent?: number;
  trailingAmount?: number;
  trailStopPrice?: number;
  /** TRAIL LIMIT and TRAIL LIT: limit offset from the trailing stop (IB's lmtPriceOffset). */
  limitOffset?: number;
  /** REL, SNAP MID, SNAP MKT, PEG MID: offset from the reference price (IB's auxPrice). */
  offset?: number;
  /** REL: offset in percent of the reference price instead of `offset` (0.5 = 0.5 %). */
  percentOffset?: number;
  tif: TimeInForce;
  /** Pre-market and after-hours (IB's outsideRth); `session`, when set, decides it instead. */
  outsideRth: boolean;
  /** Trading session; absent: 'extended' with outsideRth, otherwise 'regular'. */
  session?: TradingSession;
  /** GTD expiry, "yyyyMMdd HH:mm:ss US/Eastern" (required with tif GTD). */
  goodTillDate?: string;
  /** Attach take-profit and stop-loss children. */
  bracket?: BracketSpec;
  /** One price condition (the ticket's simple form); `conditions` is the general one. Not both. */
  condition?: PriceConditionSpec;
  conditions?: OrderConditions;
  /** Iceberg display size. */
  displaySize?: number;
  /** Good-after time, "HH:MM" in US/Eastern on the next valid day. */
  goodAfterTime?: string;
  /** Fill attributes. */
  allOrNone?: boolean;
  /** Minimum quantity per fill (options). */
  minQty?: number;
  /** Not shown in the order book (US stocks). */
  hidden?: boolean;
  /** Takes all displayed liquidity up to the limit at once (US stocks via SMART). */
  sweepToFill?: boolean;
  /** Limit orders: hidden discretion beyond the limit price (US stocks). */
  discretionaryAmt?: number;
  /** Trigger method of stops and touched orders (0 / absent: IB's default). */
  triggerMethod?: TriggerMethod;
  /** Adjustable stop of a stop order (STP, STP LMT, TRAIL). */
  adjustStop?: AdjustedStop;
  algo?: AlgoSpec;
  /** One-cancels-all group: orders with the same group name cancel / reduce each other. */
  oca?: { group: string; type: OcaType };
  /** Directed routing: an exchange from the contract's valid exchanges instead of SMART (stocks). */
  route?: string;
  /** Combos: SMART routes the legs separately (leg risk) instead of as a guaranteed combo. */
  nonGuaranteed?: boolean;
  /** Forex: order size in the quote currency instead of `quantity` (IB computes the quantity). */
  cashQty?: number;
  /** Free-text note (IB's orderRef), shown in TWS and on executions. */
  orderRef?: string;
}

/** IB's margin and commission estimate of an order (whatIf), before it is placed. */
export interface OrderPreview {
  /** Commission; IB may give a range instead (minCommission..maxCommission). */
  commission?: number;
  minCommission?: number;
  maxCommission?: number;
  commissionCurrency?: string;
  /** Margin before / change / after; absent when IB returned none (e.g. for some limit orders). */
  initMargin?: { before?: number; change?: number; after?: number };
  maintMargin?: { before?: number; change?: number; after?: number };
  equityWithLoan?: { before?: number; change?: number; after?: number };
  /** IB's notice about the order (price bands, odd lots, …). */
  warningText?: string;
}

export interface PlaceOrderResult {
  orderId: number;
  childOrderIds: number[];
  /**
   * IB acknowledged every order of the request within the wait. False: they were sent and IB has
   * not answered yet (its updates, or a refusal, may still come), which is not reported as success.
   */
  confirmed: boolean;
}

export interface ModifyOrderResult {
  /** IB answered with the change (or an echo with no refusal after it); false: sent, not confirmed yet. */
  confirmed: boolean;
}

/**
 * The order a cancel is for, as the list showed it: main finds it by permId first (unique at IB),
 * then by client id + order id, and refuses when the order it finds disagrees with this.
 */
export interface OrderRef {
  orderId: number;
  clientId: number;
  permId?: number;
  account?: string;
}

/**
 * A cancel's answer: IB cancelled the order, IB has it pending ("PendingCancel"), or it was sent
 * and IB has not answered within the wait ('sent': never reported as cancelled).
 */
export interface CancelResult {
  status: 'Cancelled' | 'PendingCancel' | 'sent';
}

/**
 * What "Cancel all orders" was confirmed for: the account the dialog named, the permIds of every
 * active order it listed and the session it was opened on. Main refuses it when any differs.
 */
export interface CancelAllExpect {
  account: string;
  permIds: number[];
  session: number;
}

/**
 * IB's global cancel, once IB's lists were asked again and its completed orders said how the orders
 * they left out ended: of the orders listed, how many IB cancelled, how many filled (before the
 * cancel reached them), how many IB no longer lists without saying how (`unknown`: never counted as
 * cancelled), and how many still work.
 */
export interface CancelAllResult {
  requested: number;
  cancelled: number;
  filled: number;
  unknown: number;
  stillWorking: number;
}

/** Order states as reported by IB. */
export type OrderStatus =
  | 'ApiPending'
  | 'PendingSubmit'
  | 'PendingCancel'
  | 'PreSubmitted'
  | 'Submitted'
  | 'ApiCancelled'
  | 'Cancelled'
  | 'Filled'
  | 'Inactive'
  | 'Unknown';

export interface WorkingOrder {
  orderId: number;
  permId?: number;
  clientId: number;
  parentId?: number;
  account?: string;
  key: string;
  contract: ContractRef;
  action: OrderAction;
  orderType: string;
  totalQuantity: number;
  limitPrice?: number;
  auxPrice?: number;
  trailingPercent?: number;
  trailStopPrice?: number;
  /** IB's TIF, except "OVERNIGHT + DAY", which is DAY with session 'overnightDay'. */
  tif: string;
  /** IB's outsideRth flag as reported (IB also sets it for overnight + day, IOC and FOK orders). */
  outsideRth: boolean;
  /** Trading session (absent in orders recorded before sessions existed: see sessionOf). */
  session?: TradingSession;
  /** GTD expiry as IB reports it, e.g. "20261009 16:00:00 US/Eastern". */
  goodTillDate?: string;
  goodAfterTime?: string;
  displaySize?: number;
  /** Human-readable price condition, e.g. { symbol: 'AAPL', operator: '>=', price: 235 } (the first one). */
  condition?: { symbol: string; operator: '>=' | '<='; price: number; outsideRth: boolean };
  /**
   * Every condition, as a request carries them (watched contracts as { conId, symbol } refs; the
   * symbol is the conId until IB has named it).
   */
  conditions?: OrderConditions;
  /** TRAIL LIMIT / TRAIL LIT limit offset. */
  limitOffset?: number;
  /** REL percent offset. */
  percentOffset?: number;
  allOrNone?: boolean;
  minQty?: number;
  hidden?: boolean;
  sweepToFill?: boolean;
  discretionaryAmt?: number;
  /** Absent for IB's default (0). */
  triggerMethod?: TriggerMethod;
  /** The adjustable-stop rule of a stop order (a bracket's stop-loss child included). */
  adjustStop?: AdjustedStop;
  algo?: AlgoSpec;
  oca?: { group: string; type: OcaType };
  /** Directed exchange (not SMART / OVERNIGHT). */
  route?: string;
  nonGuaranteed?: boolean;
  cashQty?: number;
  orderRef?: string;
  status: OrderStatus;
  filled: number;
  remaining: number;
  avgFillPrice: number;
  /** Rejection or warning text from IB (error callback or orderState.warningText). */
  message?: string;
  whyHeld?: string;
  /**
   * IB's full list of open orders (after a reconnect, every 30 s, around Cancel all) no longer has
   * this order, which was working: it ended meanwhile, and reqCompletedOrders may still say how.
   * Shown as not reported, never cancelled or modified; it goes once that answer is in (see orders.ts).
   */
  notReported?: true;
  /** Unix ms when this client first saw the order. */
  createdAt: number;
  updatedAt: number;
}

export interface Execution {
  execId: string;
  orderId: number;
  permId?: number;
  account?: string;
  key: string;
  contract: ContractRef;
  side: OrderAction;
  shares: number;
  price: number;
  /** Unix ms. */
  time: number;
  exchange?: string;
  commission?: number;
  realizedPnL?: number;
}

export function isOrderActive(status: OrderStatus): boolean {
  return status !== 'Cancelled' && status !== 'ApiCancelled' && status !== 'Filled' && status !== 'Inactive';
}

// ---------------------------------------------------------------------------
// Connection

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

export interface ConnectionState {
  status: ConnectionStatus;
  host: string;
  port: number;
  clientId: number;
  serverVersion?: number;
  /** Server connection time string as sent by TWS. */
  connTime?: string;
  /**
   * The session epoch: increments when Tape moves to another Gateway, client id or account (host,
   * port or client id changed, or the Gateway reports other accounts). Everything of the previous
   * session is gone then: its orders, fills and account values, and whatever was opened on them (an
   * order review, a cancel confirmation). A plain reconnect to the same Gateway and account keeps it.
   */
  session: number;
  accounts: string[];
  account?: string;
  /** Paper accounts start with "D" (DU…, DF…). */
  isPaper: boolean;
  reconnectAttempt?: number;
  /** Farm status from info codes 2103/2104/2105/2106/2107/2108/2158. */
  farms: Record<string, 'ok' | 'inactive' | 'broken'>;
  /** Market-wide data problem, e.g. 10197 "No market data during competing live session". */
  marketDataIssue?: { code: number; message: string };
  /**
   * IB answered a request with 321 "The API interface is currently in Read-Only mode" (TWS / IB
   * Gateway has Read-Only API on): it refuses orders and cancels. Cleared by the next handshake and
   * when IB accepts an order request of this client, so it can be stale for a moment after the user
   * turns the setting off; nothing is refused on it, the UI only warns.
   */
  readOnlyApi?: boolean;
  /**
   * TWS / IB Gateway reported 1100 (it lost its own connection to IB) or 2110 (the link is broken,
   * as said to a socket that connects during an outage) and not yet 1101 / 1102: orders and modifies
   * cannot reach IB, so they are refused until it is restored (a cancel is still sent). Cleared by the
   * next handshake (which learns it again from a 2110) and by a new session.
   */
  ibLinkLost?: boolean;
  /**
   * The socket is open but TWS / IB Gateway has not answered the heartbeat (reqCurrentTime) for
   * 10 s: it hangs. Orders and modifies are refused meanwhile; when it stays silent through the next
   * heartbeat, Tape closes the socket and auto-reconnect takes over.
   */
  unresponsive?: boolean;
  lastError?: { code: number; message: string; time: number };
  /** Round-trip time of the last reqCurrentTime heartbeat, in ms. */
  latencyMs?: number;
}

// ---------------------------------------------------------------------------
// API log

export interface ApiLogEntry {
  seq: number;
  /** Unix ms. */
  t: number;
  dir: 'out' | 'in';
  /** Protocol message id, or a label such as "API" for the handshake. */
  msgId: string;
  name: string;
  /** reqId / orderId / tickerId when the message has one. */
  reqId?: string;
  fields: Array<[string, string]>;
  bytes: number;
  err: boolean;
  /** Raw frame with NUL separators shown as ␀. */
  raw: string;
}

// ---------------------------------------------------------------------------
// Watchlists, alerts, notifications

export interface WatchItem {
  contract: ContractRef;
  /** Company or index name, cached for display. Built-in index names are localized. */
  name?: LocalizedName;
}

export interface WatchGroup {
  id: string;
  name: LocalizedName;
  items: WatchItem[];
}

export interface Watchlist {
  id: string;
  name: LocalizedName;
  groups: WatchGroup[];
}

/**
 * How often an alert notifies (moomoo's Only once / Once a day / Always on):
 * - once: fires once, then turns itself off (resuming it arms it again);
 * - daily: at most once per New York trading day while the condition holds (shared/session.ts → tradingDay);
 * - always: every time the condition is met again (after it has gone back, per metric, and a cooldown).
 */
export type AlertFrequency = 'once' | 'daily' | 'always';

/** US stock sessions an alert is evaluated in (moomoo: US_PRE / OPEN / US_AFTER / US_OVERNIGHT). */
export type AlertSession = 'pre' | 'regular' | 'post' | 'overnight';

/** Bar intervals indicator alerts read (shared/alerts.ts → ALERT_TIMEFRAMES). */
export type AlertTimeframe = Extract<Timeframe, '1m' | '5m' | '15m' | '30m' | '1h' | '1D' | '1W'>;

/** Direction of a cross: up = crosses above (a golden cross for two lines), down = crosses below (a dead cross). */
export type AlertCross = 'up' | 'down';

/**
 * What an indicator alert watches (formulas in shared/indicators.ts, Futu / TDX conventions):
 * - ma / ema price: the close crosses MA(period); lines: MA(fast) crosses MA(slow);
 * - macd signal: DIF crosses DEA (golden / dead cross); zero: DIF crosses 0;
 * - kdj cross: K crosses D; level: K, D or J crosses a level;
 * - rsi level: RSI(period) crosses a level; lines: RSI(fast) crosses RSI(slow);
 * - boll band: the close crosses the upper, middle or lower band of BOLL(period, k).
 */
export type IndicatorSignal =
  | { ind: 'ma' | 'ema'; kind: 'price'; period: number; cross: AlertCross }
  | { ind: 'ma' | 'ema'; kind: 'lines'; fast: number; slow: number; cross: AlertCross }
  | { ind: 'macd'; kind: 'signal' | 'zero'; fast: number; slow: number; signal: number; cross: AlertCross }
  | { ind: 'kdj'; kind: 'cross'; n: number; m1: number; m2: number; cross: AlertCross }
  | { ind: 'kdj'; kind: 'level'; n: number; m1: number; m2: number; line: 'k' | 'd' | 'j'; level: number; cross: AlertCross }
  | { ind: 'rsi'; kind: 'level'; period: number; level: number; cross: AlertCross }
  | { ind: 'rsi'; kind: 'lines'; fast: number; slow: number; cross: AlertCross }
  | { ind: 'boll'; kind: 'band'; period: number; k: number; band: 'upper' | 'middle' | 'lower'; cross: AlertCross };

/** The condition of an alert (evaluated by main/market/alertEval.ts). */
export type AlertRule =
  // Uptrend / downtrend
  | { type: 'priceAbove'; value: number }
  | { type: 'priceBelow'; value: number }
  /** Change on the day in percent (5 = 5%): against the previous close, after the close against today's close. */
  | { type: 'dayRise'; pct: number }
  | { type: 'dayFall'; pct: number }
  /** Change against the price `minutes` ago, in percent. */
  | { type: 'windowRise'; minutes: 3 | 5; pct: number }
  | { type: 'windowFall'; minutes: 3 | 5; pct: number }
  // Market data
  /** IB's day volume (shares; contracts for options and futures), extended hours included. */
  | { type: 'volumeAbove'; shares: number }
  /** Traded value in the contract's currency, approximated as volume × the day's VWAP (stocks only). */
  | { type: 'turnoverAbove'; amount: number }
  | { type: 'bidAbove'; value: number }
  | { type: 'askBelow'; value: number }
  | { type: 'bidSizeAbove'; shares: number }
  | { type: 'askSizeAbove'; shares: number }
  // Indicators
  /** `on`: 'close' tests closed bars when a new bar starts; 'live' tests the forming bar (at most one fire per bar). */
  | { type: 'indicator'; timeframe: AlertTimeframe; on: 'close' | 'live'; signal: IndicatorSignal }
  // Events
  | { type: 'halt'; dir: 'halted' | 'resumed' }
  /**
   * New headlines about the stock from IB's API news providers (provider codes, at least one), polled
   * about every 5 minutes outside the quote path (main/market/news.ts).
   */
  | { type: 'news'; providers: string[] };

export type AlertRuleType = AlertRule['type'];

/**
 * An alert on one instrument. Main is the only writer of `active`, `lastTriggeredAt` and
 * `lastValue` (IPC upsertPriceAlert / setPriceAlertsActive / deletePriceAlerts).
 */
export interface PriceAlert {
  id: string;
  contract: ContractRef;
  /**
   * The condition. When `unsupported` is set it is whatever a newer Tape wrote (only `type` can be
   * relied on; `frequency` and `sessions` are kept as written too) and is never evaluated.
   */
  rule: AlertRule;
  frequency: AlertFrequency;
  /** US stocks only; absent = DEFAULT_ALERT_SESSIONS (shared/alerts.ts). Other instruments ignore it. */
  sessions?: AlertSession[];
  /** Remarks, trimmed, at most NOTE_MAX code points. */
  note?: string;
  /** false: paused by the user, or spent ('once' after firing). */
  active: boolean;
  createdAt: number;
  /**
   * The user's last change of the trigger (rule, frequency, sessions) or of `active` (pause,
   * resume); a note-only edit does not count. A trigger before it belongs to the previous setup:
   * it neither holds back a 'daily' alert nor marks the alert triggered.
   */
  updatedAt?: number;
  lastTriggeredAt?: number;
  /** The measured value at the last trigger (price, percent, shares, the indicator's value). */
  lastValue?: number;
  /**
   * A rule or frequency this version does not know (written by a newer Tape) or cannot read: kept
   * as it was, `active` included, and never evaluated here, so a downgrade neither deletes nor turns
   * off what the newer Tape runs. Its `active` means nothing to this version (shown as off).
   */
  unsupported?: true;
  // Legacy mirror of priceAbove / priceBelow, written for Tape 0.12 and older, whose loader
  // requires these fields: a downgrade keeps price alerts. Never read when `rule` is present.
  condition?: 'above' | 'below';
  price?: number;
  repeat?: boolean;
}

/**
 * Whether main is watching an alert now (not persisted; getAlertStatuses / `alertStatuses` events):
 * - ok: evaluated on live data;
 * - triggered: a 'once' alert that fired (now off), or a 'daily' one that fired this trading day;
 * - paused: turned off by the user;
 * - unsupported: written by a newer Tape (see PriceAlert.unsupported);
 * - offline: Tape is not connected to IB;
 * - noLine: no market data line was free (Tape's 95-line limit);
 * - noData: IB sent an error for the line (permissions, a competing session, …), the indicator's
 *   bars could not be loaded or are too few, or a news alert has no provider on this login or IB
 *   refused its headline request (`reason`, `message`);
 * - outOfSession: a US stock outside the alert's sessions (nothing fires; re-arming goes on);
 * - frozen: the quote is frozen (IB market data type 2 / 4): nothing fires;
 * - delayed: delayed data (type 3): price and day-change rules fire, marked "Delayed 15 min";
 *   the others (`needsLive`) wait for live data;
 * - waiting: no quote yet, the 3 / 5-minute window is filling, the bars are loading, the quote
 *   lacks what the rule measures, or a news alert waits for the providers or its first headline
 *   check (`reason`).
 */
export type AlertState =
  | 'ok'
  | 'triggered'
  | 'paused'
  | 'unsupported'
  | 'offline'
  | 'noLine'
  | 'noData'
  | 'outOfSession'
  | 'frozen'
  | 'delayed'
  | 'waiting';

/**
 * Why an alert waits, has no data or is not evaluated (the UI has a text for each):
 * - noQuote: no quote since Tape (re)connected or subscribed (waiting);
 * - window: the 3 / 5-minute price window is filling (waiting, `readyIn`);
 * - bars: the indicator's bars are loading (waiting);
 * - noValue: the quote lacks what the rule measures: no previous close yet, no VWAP (turnover), no
 *   size, no halt status (waiting);
 * - lineError: IB's error on the market data line (noData, `message`);
 * - barsError: the bars could not be loaded (noData, `message`);
 * - tooFewBars: the interval's bars are fewer than the indicator's period needs (noData);
 * - seriesLimit: more indicator series than MAX_INDICATOR_SERIES are active (noData);
 * - newerVersion: a rule written by a newer Tape (unsupported);
 * - newsProviders: the login's news providers are being asked for (news; waiting);
 * - news: the first headline check since the alert was armed has not answered yet; headlines from
 *   before it are never announced (news; waiting);
 * - noProviders: none of the alert's news providers is available to this IB login (news; noData);
 * - newsError: IB refused or did not answer the headline request (news; noData, `message`).
 */
export type AlertStatusReason =
  | 'noQuote'
  | 'window'
  | 'bars'
  | 'noValue'
  | 'lineError'
  | 'barsError'
  | 'tooFewBars'
  | 'seriesLimit'
  | 'newerVersion'
  | 'newsProviders'
  | 'news'
  | 'noProviders'
  | 'newsError';

export interface AlertStatus {
  id: string;
  state: AlertState;
  reason?: AlertStatusReason;
  /** The measured value now: price, percent, shares, amount, or the indicator's main line. */
  value?: number;
  /** Indicator lines at the evaluated bar, e.g. { DIF: 1.21, DEA: 1.31, MACD: −0.2 }. */
  detail?: Record<string, number>;
  /** A day-change rule measured against today's close (after hours), not the previous close. */
  afterHours?: true;
  /** The rule needs live data (window, volume, turnover, bid / ask, sizes, indicators, halts): it waits on delayed or frozen data. */
  needsLive?: true;
  /** Waiting for a 3 / 5-minute window: milliseconds until it covers the rule's minutes. */
  readyIn?: number;
  /** IB's error text (noLine, noData lineError, newsError) or the load's (barsError), English as given. */
  message?: string;
  /** News alerts: when IB last answered the alert's headline check (epoch ms). */
  checkedAt?: number;
  /** News alerts: the newest headline IB listed for the alert's providers (without IB's metadata prefix). */
  headline?: string;
}

/** An API news provider of the IB login (reqNewsProviders), e.g. { code: 'BRFUPDN', name: 'Briefing.com Analyst Actions' }. */
export interface NewsProvider {
  code: string;
  name: string;
}

/**
 * The IB login's API news providers (IPC getNewsProviders; main asks once per session):
 * - ok: IB's answer for this session (empty: the login has no API news subscription);
 * - loading: asked, no answer yet;
 * - offline: not connected, and not known for this session yet;
 * - error: IB did not answer (`message`).
 */
export interface NewsProviders {
  status: 'ok' | 'loading' | 'offline' | 'error';
  providers: NewsProvider[];
  message?: string;
}

export type NotificationKind = 'fill' | 'order' | 'price' | 'opt' | 'conn' | 'sys';

export interface AppNotification {
  id: string;
  /** Unix ms. */
  t: number;
  kind: NotificationKind;
  title: LocalizedText;
  body: LocalizedText;
  /** Instrument to open when the notification is clicked. */
  contract?: ContractRef;
  /**
   * An order notice about an order that is no longer working (cancelled or rejected): Portfolio ›
   * Orders does not list it, so a click opens its instrument as other notifications do.
   */
  orderDone?: true;
  /**
   * Needs attention now (an order rejected, the connection to IB lost, an option at risk of
   * assignment): its OS notification comes through do-not-disturb. Only on order, conn and opt
   * notices.
   */
  critical?: true;
  /**
   * The account an order, fill or option risk notice is about (its title names it too: PAPER / LIVE
   * and the id). A click leads to Portfolio › Orders or Trades only while that account's login is
   * connected: those lists are the connected login's, so another account's notice opens its
   * instrument instead.
   */
  account?: string;
  read: boolean;
}

// ---------------------------------------------------------------------------
// Settings

export type ThemeSetting = 'system' | 'dark' | 'light';
/** cn = red up / green down, us = green up / red down. */
export type UpColor = 'cn' | 'us';
/**
 * Color-blind mode: off; redGreen keeps red and green, set further apart (a teal-leaning green,
 * lighter in dark, an orange-leaning red in light) for color weakness; blueOrange puts blue in
/**
 * The app's appearance (the root's data-sk, styles/tokens.css): 'solid' is the dense, square skin "a";
 * 'glass' (skin "g") floats rounded, translucent, blurred panels over the window, which on macOS
 * shows the desktop through the native vibrancy material (main/appearance.ts).
 */
export type UiStyle = 'solid' | 'glass';
 * green's place and orange in red's for red–green color blindness. Both draw up candles hollow.
 */
export type ColorBlind = 'off' | 'redGreen' | 'blueOrange';
/** Auto-lock after this many idle minutes; 'custom' uses `lock.customMinutes`. */
export type AutoLock = '15' | '30' | '60' | 'custom' | 'never';

export interface Settings {
  connection: {
    mode: 'tws' | 'gateway';
    host: string;
    port: number;
    clientId: number;
    autoConnect: boolean;
    autoReconnect: boolean;
  };
  trading: {
    defaultQty: number;
    outsideRthDefault: boolean;
  };
  appearance: {
    theme: ThemeSetting;
    language: Lang;
    /** Clock times: '12h' "09:41 AM" (the default) or '24h' "09:41" (shared/timeFormat.ts). */
    timeFormat: TimeFormat;
    /** The time zone of the chart's time axis and crosshair, and of the top bar's clock (shared/timeFormat.ts → ChartZone). */
    chartZone: ChartZone;
    /** The top bar's clock (layout/TopBarClock.tsx); its 12 / 24-hour format is `timeFormat`. */
    clock: TopBarClockSettings;
    /** The top bar's index ticker leaves out indices IB sends no price for (features/watchlist/IndexTicker.tsx). */
    style: UiStyle;
    tickerHideNoData: boolean;
    upColor: UpColor;
    colorBlind: ColorBlind;
    showAccountId: boolean;
  };
  /** Features that depend on extra market data subscriptions. */
  features: {
    /** Level 2: the order ticket's Book, docked or floating (while shown it uses one of IB's depth lines). */
    depth: boolean;
    /**
     * The user has set `depth` in Settings. Until then a market data check that finds a full book
     * from IB turns it on (main/market/marketCheck.ts); nothing turns it off by itself.
     */
    depthSetByUser: boolean;
  };
  notifications: {
    /** Whether each kind is also pushed to the OS notification center. */
    system: Record<NotificationKind, boolean>;
    /** Play a sound with system notifications. */
    sound: boolean;
    /** Sound id per category (shared/notificationSounds.ts): orders, fills, everything else. */
    sounds: Record<'order' | 'fill' | 'other', string>;
    /**
     * Do-not-disturb ends at this time (Unix ms); null: off. It always ends by itself (shared/dnd.ts)
     * and never holds back critical notifications.
     */
    dndUntil: number | null;
  };
  apiLog: {
    writeFile: boolean;
    keepDays: number;
  };
  /** Tape's own updates (main/updater.ts): it always checks; `auto` also downloads a new version by itself. */
  updates: {
    auto: boolean;
  };
  /** Lock screen preferences. The PIN itself is not a setting (main keeps its hash in lock.json). */
  lock: {
    autoLock: AutoLock;
    /** 1–1440, used when autoLock is 'custom'. */
    customMinutes: number;
    /** 'biometric' = Touch ID / Windows Hello when available, PIN otherwise. */
    unlockWith: 'biometric' | 'pin';
    /** Play the clack when Tape locks and unlocks (`features/lock/clack.ts`). */
    sound: boolean;
  };
}

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

/** Everything the renderer needs on startup. */
export interface AppSnapshot {
  platform: string;
  appVersion: string;
  /** True when market data comes from the built-in simulator (TAPE_DEMO=1, development builds only). */
  demo: boolean;
  settings: Settings;
  /** Resolved theme ('system' resolved via nativeTheme). */
  dark: boolean;
  connection: ConnectionState;
  account: AccountSummary | null;
  positions: Position[];
  /** IB has listed the positions since the last handshake (the `positions` event's `loaded`). */
  positionsLoaded: boolean;
  orders: WorkingOrder[];
  executions: Execution[];
  watchlists: Watchlist[];
  priceAlerts: PriceAlert[];
  /** Whether main is watching each alert now (updates: `alertStatuses` events). */
  alertStatuses: AlertStatus[];
  notifications: AppNotification[];
  logFilePath: string;
  lock: LockState;
  /** This launch follows a Forgot-PIN reset (Settings › Connection opens, no auto-connect). */
  afterReset: boolean;
  /** The last market data check and whether one runs now. */
  marketDataCheck: MarketDataCheckState;
  /** The data folder and the account whose data it serves now (updates: `vault` events). */
  vault: VaultState;
  /** Tape's own updates (updates: `update` events). */
  update: UpdateState;
}

/**
 * Tape updating itself from the project's GitHub Releases (main/updater.ts). It checks by itself; a
 * new version downloads in the background with Settings › About › Automatic updates on, or when the
 * user asks, and installs when Tape quits, or at once with a restart the user confirms. `off`: this
 * build does not update itself (development, a build without update info, Linux).
 */
export type UpdateState =
  | { status: 'off' }
  /** Up to date as of `checkedAt`; null before the first check. */
  | { status: 'idle'; checkedAt: number | null }
  | { status: 'checking' }
  /** A new version, not downloaded (automatic updates are off): downloadUpdate fetches it. */
  | { status: 'available'; version: string }
  | { status: 'downloading'; version: string; percent: number }
  /** Downloaded: installs at the next quit, or now with installUpdate. */
  | { status: 'ready'; version: string }
  | { status: 'error'; message: string; checkedAt: number | null };

/**
 * The data folder (main/vault.ts): watchlists, price alerts and notifications, one folder per IB
 * account. Only the account named here is read and written. Tape cannot be used without a usable
 * folder: the renderer covers the app with VaultSetup until it is.
 */
export interface VaultState {
  /** The folder the user chose; null before the first launch's choice. */
  path: string | null;
  /**
   * 'unset': none chosen yet; 'unavailable': the chosen folder is not there (moved, deleted, an
   * unplugged drive), also when it goes away while Tape runs; 'newer': written by a later version
   * of Tape. Nothing is read or written unless 'ok'.
   */
  status: 'ok' | 'unset' | 'unavailable' | 'newer';
  /**
   * The account whose data is shown: the connected login's, else the last one connected on this
   * computer; null before the first. Watchlists and alerts cannot be changed without one.
   */
  account: string | null;
}

// ---------------------------------------------------------------------------
// Lock screen

export type BiometricKind = 'touchId' | 'windowsHello';

/** Whether Touch ID / Windows Hello can be used right now (`kind` null: no provider on this platform). */
export interface LockBiometrics {
  kind: BiometricKind | null;
  available: boolean;
  /**
   * Why it is unavailable (see src/main/lock/types.ts → BiometricUnavailableReason). 'checking':
   * not known yet (the first check after launch is still running); not a reason to warn about.
   */
  reason?: 'unsupported' | 'noHardware' | 'notEnrolled' | 'disabledByPolicy' | 'error' | 'checking';
}

/** What the renderer needs to draw the lock; never the PIN hash. Main is the only authority. */
export interface LockState {
  hasPin: boolean;
  locked: boolean;
  biometrics: LockBiometrics;
  /** Consecutive wrong PINs. */
  failures: number;
  /** Unix ms before which PIN attempts are refused; null when not throttled. */
  retryAt: number | null;
}

/** Why a biometric check did not verify the user (never shown as "Incorrect PIN"). */
export type BiometricFailure = 'canceled' | 'failed' | 'busy' | 'unavailable' | 'timeout' | 'error';

export type PinCheckFailure =
  | { ok: false; reason: 'wrongPin'; failures: number; retryAt: number | null }
  | { ok: false; reason: 'throttled'; retryAt: number }
  | { ok: false; reason: 'noPin' }
  /** lock.json exists but cannot be read: Tape stays locked; Forgot PIN is the way out. */
  | { ok: false; reason: 'pinUnreadable' };

/** Result of an unlock attempt. */
export type UnlockResult = { ok: true } | PinCheckFailure | { ok: false; reason: 'biometric'; failure: BiometricFailure };

/**
 * Result of re-verifying the user before a PIN change or removal. `token` is single-use and
 * expires after a few minutes; pass it to setLockPin / removeLockPin.
 */
export type VerifyResult = { ok: true; token: string } | PinCheckFailure | { ok: false; reason: 'biometric'; failure: BiometricFailure };
