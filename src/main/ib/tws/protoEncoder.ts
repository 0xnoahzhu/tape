// Outgoing protobuf messages (server versions 201+): one function per request, with the
// arguments of its text form in encoder.ts. The client picks the form by the server version
// that moved the request to protobuf (PROTOBUF_SINCE).
//
// IB's protobuf messages mark a field as set by its presence, so a field is only written when it
// carries a value, as IB's own client does: text when not empty, flags when true, numbers when
// set (not undefined, Integer.MAX_VALUE or Double.MAX_VALUE).

import { ConjunctionConnection, OrderConditionType } from './enums.ts';
import { ErrorCode, TwsEncodeError } from './errors.ts';
import { checkOrder } from './encoder.ts';
import { OUT_MSG_ID } from './messageIds.ts';
import type { MessageName, MessageTypes, PContract, POrder, POrderCondition } from './protoSchema.ts';
import type { Contract, ExecutionFilter, Order, OrderCancel, OrderCondition, ScannerSubscription, TagValue, WshEventData } from './types.ts';

const INT_MAX = 2147483647;

/** An outgoing protobuf frame: the message id (without the protobuf offset) and the message. */
export interface ProtoFrame<N extends MessageName = MessageName> {
  readonly msgId: number;
  readonly message: N;
  readonly value: MessageTypes[N];
  /** The request or order id, when the message has one (what `sent` listeners match on). */
  readonly id?: number;
}

/** The protobuf message of each request this client sends as protobuf, by message id. */
export const REQUEST_MESSAGES: ReadonlyMap<number, MessageName> = new Map<number, MessageName>([
  [OUT_MSG_ID.CANCEL_ACCOUNT_SUMMARY, 'CancelAccountSummary'],
  [OUT_MSG_ID.CANCEL_HEAD_TIMESTAMP, 'CancelHeadTimestamp'],
  [OUT_MSG_ID.CANCEL_HISTORICAL_DATA, 'CancelHistoricalData'],
  [OUT_MSG_ID.CANCEL_MKT_DATA, 'CancelMarketData'],
  [OUT_MSG_ID.CANCEL_MKT_DEPTH, 'CancelMarketDepth'],
  [OUT_MSG_ID.CANCEL_ORDER, 'CancelOrderRequest'],
  [OUT_MSG_ID.CANCEL_PNL, 'CancelPnL'],
  [OUT_MSG_ID.CANCEL_PNL_SINGLE, 'CancelPnLSingle'],
  [OUT_MSG_ID.CANCEL_POSITIONS, 'CancelPositions'],
  [OUT_MSG_ID.CANCEL_SCANNER_SUBSCRIPTION, 'CancelScannerSubscription'],
  [OUT_MSG_ID.CANCEL_WSH_EVENT_DATA, 'CancelWshEventData'],
  [OUT_MSG_ID.CANCEL_WSH_META_DATA, 'CancelWshMetaData'],
  [OUT_MSG_ID.PLACE_ORDER, 'PlaceOrderRequest'],
  [OUT_MSG_ID.REQ_ACCOUNT_DATA, 'AccountDataRequest'],
  [OUT_MSG_ID.REQ_ACCOUNT_SUMMARY, 'AccountSummaryRequest'],
  [OUT_MSG_ID.REQ_ALL_OPEN_ORDERS, 'AllOpenOrdersRequest'],
  [OUT_MSG_ID.REQ_AUTO_OPEN_ORDERS, 'AutoOpenOrdersRequest'],
  [OUT_MSG_ID.REQ_COMPLETED_ORDERS, 'CompletedOrdersRequest'],
  [OUT_MSG_ID.REQ_CONTRACT_DATA, 'ContractDataRequest'],
  [OUT_MSG_ID.REQ_CURRENT_TIME, 'CurrentTimeRequest'],
  [OUT_MSG_ID.REQ_EXECUTIONS, 'ExecutionRequest'],
  [OUT_MSG_ID.REQ_GLOBAL_CANCEL, 'GlobalCancelRequest'],
  [OUT_MSG_ID.REQ_HEAD_TIMESTAMP, 'HeadTimestampRequest'],
  [OUT_MSG_ID.REQ_HISTORICAL_DATA, 'HistoricalDataRequest'],
  [OUT_MSG_ID.REQ_HISTORICAL_NEWS, 'HistoricalNewsRequest'],
  [OUT_MSG_ID.REQ_IDS, 'IdsRequest'],
  [OUT_MSG_ID.REQ_MANAGED_ACCTS, 'ManagedAccountsRequest'],
  [OUT_MSG_ID.REQ_MARKET_DATA_TYPE, 'MarketDataTypeRequest'],
  [OUT_MSG_ID.REQ_MATCHING_SYMBOLS, 'MatchingSymbolsRequest'],
  [OUT_MSG_ID.REQ_MKT_DATA, 'MarketDataRequest'],
  [OUT_MSG_ID.REQ_MKT_DEPTH, 'MarketDepthRequest'],
  [OUT_MSG_ID.REQ_NEWS_PROVIDERS, 'NewsProvidersRequest'],
  [OUT_MSG_ID.REQ_OPEN_ORDERS, 'OpenOrdersRequest'],
  [OUT_MSG_ID.REQ_PNL, 'PnLRequest'],
  [OUT_MSG_ID.REQ_PNL_SINGLE, 'PnLSingleRequest'],
  [OUT_MSG_ID.REQ_POSITIONS, 'PositionsRequest'],
  [OUT_MSG_ID.REQ_SCANNER_SUBSCRIPTION, 'ScannerSubscriptionRequest'],
  [OUT_MSG_ID.REQ_SEC_DEF_OPT_PARAMS, 'SecDefOptParamsRequest'],
  [OUT_MSG_ID.REQ_WSH_EVENT_DATA, 'WshEventDataRequest'],
  [OUT_MSG_ID.REQ_WSH_META_DATA, 'WshMetaDataRequest'],
  [OUT_MSG_ID.START_API, 'StartApiRequest'],
]);

const frame = <N extends MessageName>(msgId: number, message: N, value: MessageTypes[N], id?: number): ProtoFrame =>
  ({ msgId, message, value, id }) as ProtoFrame;

// ---------------------------------------------------------------------------
// Presence

const text = (v: string | undefined | null): string | undefined => (v ? v : undefined);
const flag = (v: boolean | number | undefined | null): true | undefined => (v ? true : undefined);
const int = (v: number | undefined | null): number | undefined =>
  v == null || v === INT_MAX || !Number.isFinite(v) ? undefined : Math.trunc(v);
const dbl = (v: number | undefined | null): number | undefined => (v == null || v === Number.MAX_VALUE || Number.isNaN(v) ? undefined : v);
/** Decimals (quantities) travel as text. */
const decimal = (v: number | undefined | null): string | undefined => (v == null || v === Number.MAX_VALUE || !Number.isFinite(v) ? undefined : String(v));

function tagMap(list: readonly TagValue[] | undefined | null): Record<string, string> | undefined {
  if (!list?.length) return undefined;
  const out: Record<string, string> = {};
  for (const tv of list) out[tv.tag] = tv.value;
  return out;
}

function contractProto(c: Contract, order?: Order): PContract {
  const legs = c.comboLegs ?? [];
  const legPrices = order?.orderComboLegs ?? [];
  const dn = c.deltaNeutralContract;
  return {
    conId: int(c.conId),
    symbol: text(c.symbol),
    secType: text(c.secType),
    lastTradeDateOrContractMonth: text(c.lastTradeDateOrContractMonth),
    strike: dbl(c.strike),
    right: text(c.right),
    multiplier: c.multiplier ? dbl(c.multiplier) : undefined,
    exchange: text(c.exchange),
    primaryExch: text(c.primaryExch),
    currency: text(c.currency),
    localSymbol: text(c.localSymbol),
    tradingClass: text(c.tradingClass),
    secIdType: text(c.secIdType),
    secId: text(c.secId),
    includeExpired: flag(c.includeExpired),
    comboLegsDescrip: text(c.comboLegsDescription),
    description: text(c.description),
    issuerId: text(c.issuerId),
    comboLegs: legs.length
      ? legs.map((l, i) => ({
          conId: int(l.conId),
          ratio: int(l.ratio),
          action: text(l.action),
          exchange: text(l.exchange),
          openClose: int(l.openClose),
          shortSalesSlot: int(l.shortSaleSlot),
          designatedLocation: text(l.designatedLocation),
          exemptCode: int(l.exemptCode),
          perLegPrice: dbl(legPrices[i]?.price),
        }))
      : undefined,
    deltaNeutralContract: dn ? { conId: int(dn.conId), delta: dbl(dn.delta), price: dbl(dn.price) } : undefined,
  };
}

function conditionProto(cond: OrderCondition): POrderCondition {
  const c = cond as OrderCondition & {
    isMore?: boolean;
    conId?: number;
    exchange?: string;
    triggerMethod?: number;
    secType?: string;
    symbol?: string;
    price?: number;
    time?: string;
    percent?: number;
    volume?: number;
  };
  const out: POrderCondition = {
    type: c.type,
    isConjunctionConnection: c.conjunctionConnection !== ConjunctionConnection.OR,
  };
  switch (c.type) {
    case OrderConditionType.Execution:
      out.secType = text(c.secType);
      out.exchange = text(c.exchange);
      out.symbol = text(c.symbol);
      break;
    case OrderConditionType.Margin:
      out.isMore = !!c.isMore;
      out.percent = int(c.percent);
      break;
    case OrderConditionType.Time:
      out.isMore = !!c.isMore;
      out.time = text(c.time);
      break;
    case OrderConditionType.Price:
      out.isMore = !!c.isMore;
      out.conId = int(c.conId);
      out.exchange = text(c.exchange);
      out.price = dbl(c.price);
      out.triggerMethod = int(c.triggerMethod);
      break;
    case OrderConditionType.Volume:
      out.isMore = !!c.isMore;
      out.conId = int(c.conId);
      out.exchange = text(c.exchange);
      out.volume = int(c.volume);
      break;
    case OrderConditionType.PercentChange:
      out.isMore = !!c.isMore;
      out.conId = int(c.conId);
      out.exchange = text(c.exchange);
      out.changePercent = dbl(c.percent);
      break;
  }
  return out;
}

function orderProto(o: Order): POrder {
  const conditions = o.conditions ?? [];
  const tier = o.softDollarTier;
  return {
    clientId: int(o.clientId),
    permId: int(o.permId),
    parentId: int(o.parentId),
    action: text(o.action),
    totalQuantity: decimal(o.totalQuantity),
    displaySize: int(o.displaySize),
    orderType: text(o.orderType),
    lmtPrice: dbl(o.lmtPrice),
    auxPrice: dbl(o.auxPrice),
    tif: text(o.tif),
    account: text(o.account),
    settlingFirm: text(o.settlingFirm),
    clearingAccount: text(o.clearingAccount),
    clearingIntent: text(o.clearingIntent),
    allOrNone: flag(o.allOrNone),
    blockOrder: flag(o.blockOrder),
    hidden: flag(o.hidden),
    outsideRth: flag(o.outsideRth),
    sweepToFill: flag(o.sweepToFill),
    percentOffset: dbl(o.percentOffset),
    trailingPercent: dbl(o.trailingPercent),
    trailStopPrice: dbl(o.trailStopPrice),
    minQty: int(o.minQty),
    goodAfterTime: text(o.goodAfterTime),
    goodTillDate: text(o.goodTillDate),
    ocaGroup: text(o.ocaGroup),
    orderRef: text(o.orderRef),
    rule80A: text(o.rule80A),
    ocaType: int(o.ocaType),
    triggerMethod: int(o.triggerMethod),
    activeStartTime: text(o.activeStartTime),
    activeStopTime: text(o.activeStopTime),
    faGroup: text(o.faGroup),
    faMethod: text(o.faMethod),
    faPercentage: text(o.faPercentage),
    volatility: dbl(o.volatility),
    volatilityType: int(o.volatilityType),
    continuousUpdate: flag(o.continuousUpdate),
    referencePriceType: int(o.referencePriceType),
    deltaNeutralOrderType: text(o.deltaNeutralOrderType),
    deltaNeutralAuxPrice: dbl(o.deltaNeutralAuxPrice),
    deltaNeutralConId: int(o.deltaNeutralConId),
    deltaNeutralOpenClose: text(o.deltaNeutralOpenClose),
    deltaNeutralShortSale: flag(o.deltaNeutralShortSale),
    deltaNeutralShortSaleSlot: int(o.deltaNeutralShortSaleSlot),
    deltaNeutralDesignatedLocation: text(o.deltaNeutralDesignatedLocation),
    scaleInitLevelSize: int(o.scaleInitLevelSize),
    scaleSubsLevelSize: int(o.scaleSubsLevelSize),
    scalePriceIncrement: dbl(o.scalePriceIncrement),
    scalePriceAdjustValue: dbl(o.scalePriceAdjustValue),
    scalePriceAdjustInterval: int(o.scalePriceAdjustInterval),
    scaleProfitOffset: dbl(o.scaleProfitOffset),
    scaleAutoReset: flag(o.scaleAutoReset),
    scaleInitPosition: int(o.scaleInitPosition),
    scaleInitFillQty: int(o.scaleInitFillQty),
    scaleRandomPercent: flag(o.scaleRandomPercent),
    scaleTable: text(o.scaleTable),
    hedgeType: text(o.hedgeType),
    hedgeParam: text(o.hedgeParam),
    algoStrategy: text(o.algoStrategy),
    algoParams: o.algoStrategy ? tagMap(o.algoParams) : undefined,
    algoId: text(o.algoId),
    smartComboRoutingParams: tagMap(o.smartComboRoutingParams),
    whatIf: flag(o.whatIf),
    transmit: flag(o.transmit),
    overridePercentageConstraints: flag(o.overridePercentageConstraints),
    openClose: text(o.openClose),
    origin: int(o.origin),
    shortSaleSlot: int(o.shortSaleSlot),
    designatedLocation: text(o.designatedLocation),
    exemptCode: int(o.exemptCode),
    deltaNeutralSettlingFirm: text(o.deltaNeutralSettlingFirm),
    deltaNeutralClearingAccount: text(o.deltaNeutralClearingAccount),
    deltaNeutralClearingIntent: text(o.deltaNeutralClearingIntent),
    discretionaryAmt: dbl(o.discretionaryAmt),
    optOutSmartRouting: flag(o.optOutSmartRouting),
    startingPrice: dbl(o.startingPrice),
    stockRefPrice: dbl(o.stockRefPrice),
    delta: dbl(o.delta),
    stockRangeLower: dbl(o.stockRangeLower),
    stockRangeUpper: dbl(o.stockRangeUpper),
    notHeld: flag(o.notHeld),
    orderMiscOptions: Array.isArray(o.orderMiscOptions) ? tagMap(o.orderMiscOptions) : undefined,
    solicited: flag(o.solicited),
    randomizeSize: flag(o.randomizeSize),
    randomizePrice: flag(o.randomizePrice),
    referenceContractId: int(o.referenceContractId),
    peggedChangeAmount: dbl(o.peggedChangeAmount),
    isPeggedChangeAmountDecrease: flag(o.isPeggedChangeAmountDecrease),
    referenceChangeAmount: dbl(o.referenceChangeAmount),
    referenceExchangeId: text(o.referenceExchangeId),
    adjustedOrderType: text(o.adjustedOrderType),
    triggerPrice: dbl(o.triggerPrice),
    adjustedStopPrice: dbl(o.adjustedStopPrice),
    adjustedStopLimitPrice: dbl(o.adjustedStopLimitPrice),
    adjustedTrailingAmount: dbl(o.adjustedTrailingAmount),
    adjustableTrailingUnit: int(o.adjustableTrailingUnit),
    lmtPriceOffset: dbl(o.lmtPriceOffset),
    conditions: conditions.length ? conditions.map(conditionProto) : undefined,
    conditionsCancelOrder: flag(o.conditionsCancelOrder),
    conditionsIgnoreRth: flag(o.conditionsIgnoreRth),
    conditionsIncludeEarly: flag(o.conditionsIncludeEarly),
    modelCode: text(o.modelCode),
    extOperator: text(o.extOperator),
    softDollarTier: tier && (tier.name || tier.value) ? { name: text(tier.name), value: text(tier.value) } : undefined,
    cashQty: dbl(o.cashQty),
    mifid2DecisionMaker: text(o.mifid2DecisionMaker),
    mifid2DecisionAlgo: text(o.mifid2DecisionAlgo),
    mifid2ExecutionTrader: text(o.mifid2ExecutionTrader),
    mifid2ExecutionAlgo: text(o.mifid2ExecutionAlgo),
    dontUseAutoPriceForHedge: flag(o.dontUseAutoPriceForHedge),
    isOmsContainer: flag(o.isOmsContainer),
    discretionaryUpToLimitPrice: flag(o.discretionaryUpToLimitPrice),
    usePriceMgmtAlgo: o.usePriceMgmtAlgo == null ? undefined : o.usePriceMgmtAlgo ? 1 : 0,
    duration: int(o.duration),
    postToAts: int(o.postToAts),
    advancedErrorOverride: text(o.advancedErrorOverride),
    manualOrderTime: text(o.manualOrderTime),
    minTradeQty: int(o.minTradeQty),
    minCompeteSize: int(o.minCompeteSize),
    competeAgainstBestOffset: dbl(o.competeAgainstBestOffset),
    midOffsetAtWhole: dbl(o.midOffsetAtWhole),
    midOffsetAtHalf: dbl(o.midOffsetAtHalf),
    customerAccount: text(o.customerAccount),
    professionalCustomer: flag(o.professionalCustomer),
    bondAccruedInterest: text(o.bondAccruedInterest),
    includeOvernight: flag(o.includeOvernight),
    includeEarly: flag(o.includeEarly),
    manualOrderIndicator: int(o.manualOrderIndicator),
    submitter: text(o.submitter),
    autoCancelParent: flag(o.autoCancelParent),
    imbalanceOnly: flag(o.imbalanceOnly),
    routeMarketableToBbo: o.routeMarketableToBbo == null ? undefined : o.routeMarketableToBbo ? 1 : 0,
  };
}

const orderCancelProto = (c: OrderCancel) => ({
  manualOrderCancelTime: text(c.manualOrderCancelTime),
  extOperator: text(c.extOperator),
  manualOrderIndicator: int(c.manualOrderIndicator),
});

// ---------------------------------------------------------------------------
// Connection

export const startApi = (clientId: number, optionalCapabilities = ''): ProtoFrame =>
  frame(OUT_MSG_ID.START_API, 'StartApiRequest', { clientId: int(clientId), optionalCapabilities: text(optionalCapabilities) });
export const reqCurrentTime = (): ProtoFrame => frame(OUT_MSG_ID.REQ_CURRENT_TIME, 'CurrentTimeRequest', {});
export const reqManagedAccts = (): ProtoFrame => frame(OUT_MSG_ID.REQ_MANAGED_ACCTS, 'ManagedAccountsRequest', {});
export const reqIds = (numIds: number): ProtoFrame => frame(OUT_MSG_ID.REQ_IDS, 'IdsRequest', { numIds: int(numIds) });

// ---------------------------------------------------------------------------
// Market data

export const reqMktData = (reqId: number, contract: Contract, genericTickList: string, snapshot: boolean, regulatorySnapshot: boolean): ProtoFrame =>
  frame(
    OUT_MSG_ID.REQ_MKT_DATA,
    'MarketDataRequest',
    { reqId: int(reqId), contract: contractProto(contract), genericTickList: text(genericTickList), snapshot: flag(snapshot), regulatorySnapshot: flag(regulatorySnapshot) },
    reqId,
  );
export const cancelMktData = (reqId: number): ProtoFrame => frame(OUT_MSG_ID.CANCEL_MKT_DATA, 'CancelMarketData', { reqId: int(reqId) }, reqId);
export const reqMarketDataType = (marketDataType: number): ProtoFrame =>
  frame(OUT_MSG_ID.REQ_MARKET_DATA_TYPE, 'MarketDataTypeRequest', { marketDataType: int(marketDataType) });
export const reqMktDepth = (reqId: number, contract: Contract, numRows: number, isSmartDepth: boolean, options?: readonly TagValue[]): ProtoFrame =>
  frame(
    OUT_MSG_ID.REQ_MKT_DEPTH,
    'MarketDepthRequest',
    { reqId: int(reqId), contract: contractProto(contract), numRows: int(numRows), isSmartDepth: flag(isSmartDepth), marketDepthOptions: tagMap(options) },
    reqId,
  );
export const cancelMktDepth = (reqId: number, isSmartDepth: boolean): ProtoFrame =>
  frame(OUT_MSG_ID.CANCEL_MKT_DEPTH, 'CancelMarketDepth', { reqId: int(reqId), isSmartDepth: flag(isSmartDepth) }, reqId);

// ---------------------------------------------------------------------------
// Historical data

export const reqHistoricalData = (
  reqId: number,
  contract: Contract,
  endDateTime: string | undefined,
  durationStr: string,
  barSizeSetting: string,
  whatToShow: string,
  useRTH: number | boolean,
  formatDate: number,
  keepUpToDate: boolean,
  chartOptions?: readonly TagValue[],
): ProtoFrame =>
  frame(
    OUT_MSG_ID.REQ_HISTORICAL_DATA,
    'HistoricalDataRequest',
    {
      reqId: int(reqId),
      contract: contractProto(contract),
      endDateTime: text(endDateTime),
      barSizeSetting: text(barSizeSetting),
      duration: text(durationStr),
      useRTH: flag(useRTH),
      whatToShow: text(whatToShow),
      formatDate: int(formatDate),
      keepUpToDate: flag(keepUpToDate),
      chartOptions: tagMap(chartOptions),
    },
    reqId,
  );
export const cancelHistoricalData = (reqId: number): ProtoFrame => frame(OUT_MSG_ID.CANCEL_HISTORICAL_DATA, 'CancelHistoricalData', { reqId: int(reqId) }, reqId);
export const reqHeadTimestamp = (reqId: number, contract: Contract, whatToShow: string, useRTH: boolean, formatDate: number): ProtoFrame =>
  frame(
    OUT_MSG_ID.REQ_HEAD_TIMESTAMP,
    'HeadTimestampRequest',
    { reqId: int(reqId), contract: contractProto(contract), useRTH: flag(useRTH), whatToShow: text(whatToShow), formatDate: int(formatDate) },
    reqId,
  );
export const cancelHeadTimestamp = (reqId: number): ProtoFrame => frame(OUT_MSG_ID.CANCEL_HEAD_TIMESTAMP, 'CancelHeadTimestamp', { reqId: int(reqId) }, reqId);

// ---------------------------------------------------------------------------
// Contracts

export const reqContractDetails = (reqId: number, contract: Contract): ProtoFrame =>
  frame(OUT_MSG_ID.REQ_CONTRACT_DATA, 'ContractDataRequest', { reqId: int(reqId), contract: contractProto(contract) }, reqId);
export const reqMatchingSymbols = (reqId: number, pattern: string): ProtoFrame =>
  frame(OUT_MSG_ID.REQ_MATCHING_SYMBOLS, 'MatchingSymbolsRequest', { reqId: int(reqId), pattern: text(pattern) }, reqId);
export const reqSecDefOptParams = (reqId: number, underlyingSymbol: string, futFopExchange: string, underlyingSecType: string, underlyingConId: number): ProtoFrame =>
  frame(
    OUT_MSG_ID.REQ_SEC_DEF_OPT_PARAMS,
    'SecDefOptParamsRequest',
    { reqId: int(reqId), underlyingSymbol: text(underlyingSymbol), futFopExchange: text(futFopExchange), underlyingSecType: text(underlyingSecType), underlyingConId: int(underlyingConId) },
    reqId,
  );

// ---------------------------------------------------------------------------
// Wall Street Horizon

export const reqWshMetaData = (reqId: number): ProtoFrame => frame(OUT_MSG_ID.REQ_WSH_META_DATA, 'WshMetaDataRequest', { reqId: int(reqId) }, reqId);
export const cancelWshMetaData = (reqId: number): ProtoFrame => frame(OUT_MSG_ID.CANCEL_WSH_META_DATA, 'CancelWshMetaData', { reqId: int(reqId) }, reqId);
export function reqWshEventData(sv: number, reqId: number, data: WshEventData): ProtoFrame {
  const conId = int(data.conId);
  if (conId !== undefined && data.filter) {
    throw new TwsEncodeError(sv, 'reqWshEventData: a conId and a filter cannot be combined', ErrorCode.FAIL_SEND, reqId);
  }
  return frame(
    OUT_MSG_ID.REQ_WSH_EVENT_DATA,
    'WshEventDataRequest',
    {
      reqId: int(reqId),
      conId,
      filter: text(data.filter),
      fillWatchlist: flag(data.fillWatchlist),
      fillPortfolio: flag(data.fillPortfolio),
      fillCompetitors: flag(data.fillCompetitors),
      startDate: text(data.startDate),
      endDate: text(data.endDate),
      totalLimit: int(data.totalLimit),
    },
    reqId,
  );
}
export const cancelWshEventData = (reqId: number): ProtoFrame => frame(OUT_MSG_ID.CANCEL_WSH_EVENT_DATA, 'CancelWshEventData', { reqId: int(reqId) }, reqId);

// ---------------------------------------------------------------------------
// News

export const reqNewsProviders = (): ProtoFrame => frame(OUT_MSG_ID.REQ_NEWS_PROVIDERS, 'NewsProvidersRequest', {});
export const reqHistoricalNews = (
  reqId: number,
  conId: number,
  providerCodes: string,
  startDateTime: string,
  endDateTime: string,
  totalResults: number,
  options?: readonly TagValue[],
): ProtoFrame =>
  frame(
    OUT_MSG_ID.REQ_HISTORICAL_NEWS,
    'HistoricalNewsRequest',
    {
      reqId: int(reqId),
      conId: int(conId),
      providerCodes: text(providerCodes),
      startDateTime: text(startDateTime),
      endDateTime: text(endDateTime),
      totalResults: int(totalResults),
      historicalNewsOptions: tagMap(options),
    },
    reqId,
  );

// ---------------------------------------------------------------------------
// Market scanner

export const reqScannerSubscription = (
  reqId: number,
  sub: ScannerSubscription,
  options?: readonly TagValue[],
  filterOptions?: readonly TagValue[],
): ProtoFrame =>
  frame(
    OUT_MSG_ID.REQ_SCANNER_SUBSCRIPTION,
    'ScannerSubscriptionRequest',
    {
      reqId: int(reqId),
      scannerSubscription: {
        numberOfRows: int(sub.numberOfRows),
        instrument: text(sub.instrument),
        locationCode: text(sub.locationCode),
        scanCode: text(sub.scanCode),
        abovePrice: dbl(sub.abovePrice),
        belowPrice: dbl(sub.belowPrice),
        aboveVolume: int(sub.aboveVolume),
        marketCapAbove: dbl(sub.marketCapAbove),
        marketCapBelow: dbl(sub.marketCapBelow),
        moodyRatingAbove: text(sub.moodyRatingAbove),
        moodyRatingBelow: text(sub.moodyRatingBelow),
        spRatingAbove: text(sub.spRatingAbove),
        spRatingBelow: text(sub.spRatingBelow),
        maturityDateAbove: text(sub.maturityDateAbove),
        maturityDateBelow: text(sub.maturityDateBelow),
        couponRateAbove: dbl(sub.couponRateAbove),
        couponRateBelow: dbl(sub.couponRateBelow),
        excludeConvertible: flag(sub.excludeConvertible),
        averageOptionVolumeAbove: int(sub.averageOptionVolumeAbove),
        scannerSettingPairs: text(sub.scannerSettingPairs),
        stockTypeFilter: text(sub.stockTypeFilter),
        scannerSubscriptionFilterOptions: tagMap(filterOptions),
        scannerSubscriptionOptions: tagMap(options),
      },
    },
    reqId,
  );
export const cancelScannerSubscription = (reqId: number): ProtoFrame =>
  frame(OUT_MSG_ID.CANCEL_SCANNER_SUBSCRIPTION, 'CancelScannerSubscription', { reqId: int(reqId) }, reqId);

// ---------------------------------------------------------------------------
// Account and portfolio

export const reqAccountUpdates = (subscribe: boolean, acctCode: string): ProtoFrame =>
  frame(OUT_MSG_ID.REQ_ACCOUNT_DATA, 'AccountDataRequest', { subscribe: flag(subscribe), acctCode: text(acctCode) });
export const reqAccountSummary = (reqId: number, group: string, tags: string): ProtoFrame =>
  frame(OUT_MSG_ID.REQ_ACCOUNT_SUMMARY, 'AccountSummaryRequest', { reqId: int(reqId), group: text(group), tags: text(tags) }, reqId);
export const cancelAccountSummary = (reqId: number): ProtoFrame => frame(OUT_MSG_ID.CANCEL_ACCOUNT_SUMMARY, 'CancelAccountSummary', { reqId: int(reqId) }, reqId);
export const reqPositions = (): ProtoFrame => frame(OUT_MSG_ID.REQ_POSITIONS, 'PositionsRequest', {});
export const cancelPositions = (): ProtoFrame => frame(OUT_MSG_ID.CANCEL_POSITIONS, 'CancelPositions', {});
export const reqPnL = (reqId: number, account: string, modelCode: string): ProtoFrame =>
  frame(OUT_MSG_ID.REQ_PNL, 'PnLRequest', { reqId: int(reqId), account: text(account), modelCode: text(modelCode) }, reqId);
export const cancelPnL = (reqId: number): ProtoFrame => frame(OUT_MSG_ID.CANCEL_PNL, 'CancelPnL', { reqId: int(reqId) }, reqId);
export const reqPnLSingle = (reqId: number, account: string, modelCode: string, conId: number): ProtoFrame =>
  frame(OUT_MSG_ID.REQ_PNL_SINGLE, 'PnLSingleRequest', { reqId: int(reqId), account: text(account), modelCode: text(modelCode), conId: int(conId) }, reqId);
export const cancelPnLSingle = (reqId: number): ProtoFrame => frame(OUT_MSG_ID.CANCEL_PNL_SINGLE, 'CancelPnLSingle', { reqId: int(reqId) }, reqId);

// ---------------------------------------------------------------------------
// Orders and executions

export const reqOpenOrders = (): ProtoFrame => frame(OUT_MSG_ID.REQ_OPEN_ORDERS, 'OpenOrdersRequest', {});
export const reqAllOpenOrders = (): ProtoFrame => frame(OUT_MSG_ID.REQ_ALL_OPEN_ORDERS, 'AllOpenOrdersRequest', {});
export const reqAutoOpenOrders = (autoBind: boolean): ProtoFrame => frame(OUT_MSG_ID.REQ_AUTO_OPEN_ORDERS, 'AutoOpenOrdersRequest', { autoBind: flag(autoBind) });
export const reqCompletedOrders = (apiOnly: boolean): ProtoFrame => frame(OUT_MSG_ID.REQ_COMPLETED_ORDERS, 'CompletedOrdersRequest', { apiOnly: flag(apiOnly) });

export function reqExecutions(reqId: number, filter: ExecutionFilter): ProtoFrame {
  const clientId = filter.clientId === undefined || filter.clientId === '' ? undefined : int(Number(filter.clientId));
  return frame(
    OUT_MSG_ID.REQ_EXECUTIONS,
    'ExecutionRequest',
    {
      reqId: int(reqId),
      executionFilter: {
        clientId,
        acctCode: text(filter.acctCode),
        time: text(filter.time),
        symbol: text(filter.symbol),
        secType: text(filter.secType),
        exchange: text(filter.exchange),
        side: text(filter.side),
      },
    },
    reqId,
  );
}

export function placeOrder(sv: number, id: number, contract: Contract, order: Order): ProtoFrame {
  checkOrder(sv, id, order);
  return frame(OUT_MSG_ID.PLACE_ORDER, 'PlaceOrderRequest', { orderId: int(id), contract: contractProto(contract, order), order: orderProto(order) }, id);
}

export const cancelOrder = (orderId: number, orderCancel: OrderCancel): ProtoFrame =>
  frame(OUT_MSG_ID.CANCEL_ORDER, 'CancelOrderRequest', { orderId: int(orderId), orderCancel: orderCancelProto(orderCancel) }, orderId);
export const reqGlobalCancel = (orderCancel: OrderCancel): ProtoFrame =>
  frame(OUT_MSG_ID.REQ_GLOBAL_CANCEL, 'GlobalCancelRequest', { orderCancel: orderCancelProto(orderCancel) });
