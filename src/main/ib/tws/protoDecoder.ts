// Incoming protobuf messages (server versions 201+): the same events, with the same arguments
// and objects, as decoder.ts produces for their text form, so nothing above the client sees which
// form a frame had. A frame's message id tells its form (protobuf ids are offset by 200); the
// server chooses it, message by message, from the negotiated version.
//
// Absent fields follow the text decoder's reading of an empty field: text and flags become ''
// and false, integers read with int() become 0, and numbers that may be unset stay undefined
// (IB leaves unset values out of protobuf messages).

import { ExecutionCondition, MarginCondition, PercentChangeCondition, PriceCondition, TimeCondition, VolumeCondition } from './conditions.ts';
import { decodeUnicodeEscapedString, emitErrMsg, historicalDataEndEvent, type DecodedEvent } from './decoder.ts';
import { ConjunctionConnection, EventName, OptionType, OrderConditionType, OrderStatus, OrderType, SecType, isPegBenchOrder } from './enums.ts';
import type { OptionType as OptionTypeT, OrderStatus as OrderStatusT } from './enums.ts';
import { ErrorCode } from './errors.ts';
import { IN_MSG_ID, MIN_SERVER_VER } from './messageIds.ts';
import { decodeProto, ProtoDecodeError } from './proto.ts';
import type { MessageName, MessageTypes, PContract, PContractDetails, POrder, POrderState, PExecution } from './protoSchema.ts';
import { PRICE_TICK_SIZE_TYPE } from './tickTypes.ts';
import type {
  CommissionReport,
  Contract,
  ContractDescription,
  ContractDetails,
  DepthMktDataDescription,
  Execution,
  Order,
  OrderCondition,
  OrderState,
  TagValue,
} from './types.ts';

const INT_MAX = 2147483647;

type Emit = (name: string, ...args: unknown[]) => void;

// ---------------------------------------------------------------------------
// Field readers (the text decoder's rules for an empty field)

const str = (v: string | undefined): string => v ?? '';
const int = (v: number | undefined): number => v ?? 0;
const bool = (v: boolean | undefined): boolean => v ?? false;
/** Integers that may be unset (Integer.MAX_VALUE). */
const intU = (v: number | undefined): number | undefined => (v === INT_MAX ? undefined : v);
/** Doubles read with doubleOrUndefined(): absent or Double.MAX_VALUE -> undefined. */
const num = (v: number | undefined): number | undefined => (v === Number.MAX_VALUE ? undefined : v);
/** Doubles read with double(): absent -> 0, Double.MAX_VALUE -> undefined. */
const dbl = (v: number | undefined): number | undefined => (v === undefined ? 0 : num(v));
/** A double sent as text (minTick, multiplier), read with double(). */
const dblText = (v: string | undefined): number | undefined => (v ? num(parseFloat(v)) : 0);
/** Decimals sent as text ("100", "0.5"); empty, unset or infinite -> undefined. */
function dec(v: string | undefined): number | undefined {
  if (!v) return undefined;
  const n = parseFloat(v.replaceAll(',', ''));
  return Number.isNaN(n) || n === Number.MAX_VALUE || n === Infinity ? undefined : n;
}

const OPTION_TYPES: readonly string[] = Object.values(OptionType);
const right = (v: string | undefined): OptionTypeT | undefined => (v && OPTION_TYPES.includes(v) ? (v as OptionTypeT) : undefined);

const tagValues = (m: Record<string, string> | undefined): TagValue[] => Object.entries(m ?? {}).map(([tag, value]) => ({ tag, value }));

// ---------------------------------------------------------------------------
// Contracts

/** The fields every contract of an order, execution, position or portfolio row carries (text: conId .. tradingClass). */
function contractCore(p: PContract | undefined): Contract {
  const c = p ?? {};
  return {
    conId: int(c.conId),
    symbol: str(c.symbol),
    secType: str(c.secType) as SecType,
    lastTradeDateOrContractMonth: str(c.lastTradeDateOrContractMonth),
    strike: dbl(c.strike),
    right: right(c.right),
    multiplier: dbl(c.multiplier),
    exchange: str(c.exchange),
    currency: str(c.currency),
    localSymbol: str(c.localSymbol),
    tradingClass: str(c.tradingClass),
  };
}

/** lastTradeDateOrContractMonth of contract details: date, then time (and a bond's zone) after "-" (see decoder.ts). */
function splitLastTradeDate(value: string, details: ContractDetails, isBond: boolean): void {
  if (!value.length) return;
  const split = value.indexOf('-') > 0 ? value.split('-') : [value];
  if (isBond) details.maturity = split[0];
  else details.contract.lastTradeDateOrContractMonth = split[0];
  if (split.length > 1) details.lastTradeTime = split[1];
  if (isBond && split.length > 2) details.timeZoneId = split[2];
}

function secIdList(d: PContractDetails, details: ContractDetails): void {
  const list = tagValues(d.secIdList);
  if (list.length) details.secIdList = list;
}

function contractDetails(pc: PContract | undefined, pd: PContractDetails | undefined): ContractDetails {
  const p = pc ?? {};
  const d = pd ?? {};
  const details: ContractDetails = { contract: {} };
  const c = details.contract;
  c.symbol = str(p.symbol);
  c.secType = str(p.secType) as SecType;
  splitLastTradeDate(str(p.lastTradeDateOrContractMonth), details, false);
  c.lastTradeDate = str(p.lastTradeDate);
  c.strike = dbl(p.strike);
  c.right = right(p.right);
  c.exchange = str(p.exchange);
  c.currency = str(p.currency);
  c.localSymbol = str(p.localSymbol);
  details.marketName = str(d.marketName);
  c.tradingClass = str(p.tradingClass);
  c.conId = int(p.conId);
  details.minTick = dblText(d.minTick);
  c.multiplier = dbl(p.multiplier);
  details.orderTypes = str(d.orderTypes);
  details.validExchanges = str(d.validExchanges);
  details.priceMagnifier = int(d.priceMagnifier);
  details.underConId = int(d.underConId);
  details.longName = decodeUnicodeEscapedString(str(d.longName));
  c.primaryExch = str(p.primaryExch);
  details.contractMonth = str(d.contractMonth);
  details.industry = str(d.industry);
  details.category = str(d.category);
  details.subcategory = str(d.subcategory);
  details.timeZoneId = str(d.timeZoneId);
  details.tradingHours = str(d.tradingHours);
  details.liquidHours = str(d.liquidHours);
  details.evRule = str(d.evRule);
  details.evMultiplier = dbl(d.evMultiplier);
  secIdList(d, details);
  details.aggGroup = int(d.aggGroup);
  details.underSymbol = str(d.underSymbol);
  details.underSecType = str(d.underSecType) as SecType;
  details.marketRuleIds = str(d.marketRuleIds);
  details.realExpirationDate = str(d.realExpirationDate);
  details.stockType = str(d.stockType);
  details.minSize = dec(d.minSize);
  details.sizeIncrement = dec(d.sizeIncrement);
  details.suggestedSizeIncrement = dec(d.suggestedSizeIncrement);
  if (c.secType === SecType.FUND) {
    details.fundName = str(d.fundName);
    details.fundFamily = str(d.fundFamily);
    details.fundType = str(d.fundType);
    details.fundFrontLoad = str(d.fundFrontLoad);
    details.fundBackLoad = str(d.fundBackLoad);
    details.fundBackLoadTimeInterval = str(d.fundBackLoadTimeInterval);
    details.fundManagementFee = str(d.fundManagementFee);
    details.fundClosed = bool(d.fundClosed);
    details.fundClosedForNewInvestors = bool(d.fundClosedForNewInvestors);
    details.fundClosedForNewMoney = bool(d.fundClosedForNewMoney);
    details.fundNotifyAmount = str(d.fundNotifyAmount);
    details.fundMinimumInitialPurchase = str(d.fundMinimumInitialPurchase);
    details.fundSubsequentMinimumPurchase = str(d.fundMinimumSubsequentPurchase);
    details.fundBlueSkyStates = str(d.fundBlueSkyStates);
    details.fundBlueSkyTerritories = str(d.fundBlueSkyTerritories);
    details.fundDistributionPolicyIndicator = str(d.fundDistributionPolicyIndicator);
    details.fundAssetType = str(d.fundAssetType);
  }
  details.ineligibilityReasonList = (d.ineligibilityReasonList ?? []).map((x) => ({ id: str(x.id), description: str(x.description) }));
  return details;
}

function bondContractDetails(pc: PContract | undefined, pd: PContractDetails | undefined): ContractDetails {
  const p = pc ?? {};
  const d = pd ?? {};
  const details: ContractDetails = { contract: {} };
  const c = details.contract;
  c.symbol = str(p.symbol);
  c.secType = str(p.secType) as SecType;
  details.cusip = str(d.cusip);
  details.coupon = dbl(d.coupon);
  splitLastTradeDate(str(p.lastTradeDateOrContractMonth), details, true);
  details.issueDate = str(d.issueDate);
  details.ratings = str(d.ratings);
  details.bondType = str(d.bondType);
  details.couponType = str(d.couponType);
  details.convertible = bool(d.convertible);
  details.callable = bool(d.callable);
  details.putable = bool(d.puttable);
  details.descAppend = str(d.descAppend);
  c.exchange = str(p.exchange);
  c.currency = str(p.currency);
  details.marketName = str(d.marketName);
  c.tradingClass = str(p.tradingClass);
  c.conId = int(p.conId);
  details.minTick = dblText(d.minTick);
  details.orderTypes = str(d.orderTypes);
  details.validExchanges = str(d.validExchanges);
  details.nextOptionDate = str(d.nextOptionDate);
  details.nextOptionType = str(d.nextOptionType);
  details.nextOptionPartial = bool(d.nextOptionPartial);
  details.notes = str(d.bondNotes);
  details.longName = str(d.longName);
  details.timeZoneId = str(d.timeZoneId);
  details.tradingHours = str(d.tradingHours);
  details.liquidHours = str(d.liquidHours);
  details.evRule = str(d.evRule);
  details.evMultiplier = dbl(d.evMultiplier);
  secIdList(d, details);
  details.aggGroup = int(d.aggGroup);
  details.marketRuleIds = str(d.marketRuleIds);
  details.minSize = dec(d.minSize);
  details.sizeIncrement = dec(d.sizeIncrement);
  details.suggestedSizeIncrement = dec(d.suggestedSizeIncrement);
  return details;
}

// ---------------------------------------------------------------------------
// Orders (the fields decoder.ts's OrderReader reads, in the same order)

function conditions(p: POrder, o: Order): void {
  const list = p.conditions ?? [];
  if (!list.length) return;
  const out: OrderCondition[] = [];
  for (const c of list) {
    const conjunction = c.isConjunctionConnection === false ? ConjunctionConnection.OR : ConjunctionConnection.AND;
    const isMore = bool(c.isMore);
    switch (c.type) {
      case OrderConditionType.Execution:
        out.push(new ExecutionCondition(str(c.exchange), str(c.secType), str(c.symbol), conjunction));
        break;
      case OrderConditionType.Margin:
        out.push(new MarginCondition(int(c.percent), isMore, conjunction));
        break;
      case OrderConditionType.PercentChange:
        out.push(new PercentChangeCondition(dbl(c.changePercent) as number, int(c.conId), str(c.exchange), isMore, conjunction));
        break;
      case OrderConditionType.Price:
        out.push(new PriceCondition(dbl(c.price) as number, int(c.triggerMethod) as PriceCondition['triggerMethod'], int(c.conId), str(c.exchange), isMore, conjunction));
        break;
      case OrderConditionType.Time:
        out.push(new TimeCondition(str(c.time), isMore, conjunction));
        break;
      case OrderConditionType.Volume:
        out.push(new VolumeCondition(int(c.volume), int(c.conId), str(c.exchange), isMore, conjunction));
        break;
    }
  }
  o.conditions = out;
  o.conditionsIgnoreRth = bool(p.conditionsIgnoreRth);
  o.conditionsCancelOrder = bool(p.conditionsCancelOrder);
}

/** The fields openOrder and completedOrder share (orderBasics .. customerAccount of decoder.ts). */
function orderCommon(pc: PContract | undefined, p: POrder, open: boolean): { contract: Contract; order: Order } {
  const contract = contractCore(pc);
  const o: Order = { orderType: OrderType.MKT };
  // orderBasics
  o.action = str(p.action) as Order['action'];
  o.totalQuantity = dec(p.totalQuantity);
  o.orderType = str(p.orderType) as OrderType;
  o.lmtPrice = num(p.lmtPrice);
  o.auxPrice = num(p.auxPrice);
  o.tif = str(p.tif) as Order['tif'];
  o.ocaGroup = str(p.ocaGroup);
  o.account = str(p.account);
  o.openClose = str(p.openClose);
  o.origin = int(p.origin);
  o.orderRef = str(p.orderRef);
  if (open) o.clientId = int(p.clientId);
  // permIdToGoodAfterTime
  o.permId = int(p.permId);
  o.outsideRth = bool(p.outsideRth);
  o.hidden = bool(p.hidden);
  o.discretionaryAmt = dbl(p.discretionaryAmt);
  o.goodAfterTime = str(p.goodAfterTime);
  // faParams
  o.faGroup = str(p.faGroup);
  o.faMethod = str(p.faMethod);
  o.faPercentage = str(p.faPercentage);
  // modelCodeToStockRange
  o.modelCode = str(p.modelCode);
  o.goodTillDate = str(p.goodTillDate);
  o.rule80A = str(p.rule80A);
  o.percentOffset = num(p.percentOffset);
  o.settlingFirm = str(p.settlingFirm);
  o.shortSaleSlot = int(p.shortSaleSlot);
  o.designatedLocation = str(p.designatedLocation);
  o.exemptCode = int(p.exemptCode);
  if (open) o.auctionStrategy = 0; // not in the protobuf order (TWS reports none for API orders)
  o.startingPrice = num(p.startingPrice);
  o.stockRefPrice = num(p.stockRefPrice);
  o.delta = num(p.delta);
  o.stockRangeLower = num(p.stockRangeLower);
  o.stockRangeUpper = num(p.stockRangeUpper);
  o.displaySize = intU(p.displaySize);
  if (open) o.blockOrder = bool(p.blockOrder);
  o.sweepToFill = bool(p.sweepToFill);
  o.allOrNone = bool(p.allOrNone);
  o.minQty = intU(p.minQty);
  o.ocaType = int(p.ocaType);
  if (open) {
    o.eTradeOnly = false;
    o.firmQuoteOnly = false;
    o.nbboPriceCap = undefined;
    o.parentId = int(p.parentId);
  }
  o.triggerMethod = int(p.triggerMethod);
  // volOrderParams
  o.volatility = num(p.volatility);
  o.volatilityType = int(p.volatilityType);
  o.deltaNeutralOrderType = str(p.deltaNeutralOrderType);
  o.deltaNeutralAuxPrice = num(p.deltaNeutralAuxPrice);
  if (o.deltaNeutralOrderType) {
    o.deltaNeutralConId = int(p.deltaNeutralConId);
    if (open) {
      o.deltaNeutralSettlingFirm = str(p.deltaNeutralSettlingFirm);
      o.deltaNeutralClearingAccount = str(p.deltaNeutralClearingAccount);
      o.deltaNeutralClearingIntent = str(p.deltaNeutralClearingIntent);
      o.deltaNeutralOpenClose = str(p.deltaNeutralOpenClose);
    }
    o.deltaNeutralShortSale = bool(p.deltaNeutralShortSale);
    o.deltaNeutralShortSaleSlot = int(p.deltaNeutralShortSaleSlot);
    o.deltaNeutralDesignatedLocation = str(p.deltaNeutralDesignatedLocation);
  }
  o.continuousUpdate = p.continuousUpdate ? 1 : 0;
  o.referencePriceType = int(p.referencePriceType);
  // trailParams
  o.trailStopPrice = num(p.trailStopPrice);
  o.trailingPercent = num(p.trailingPercent);
  if (open) {
    o.basisPoints = undefined;
    o.basisPointsType = undefined;
  }
  // comboLegs
  contract.comboLegsDescription = str(pc?.comboLegsDescrip);
  const legs = pc?.comboLegs ?? [];
  if (legs.length) {
    contract.comboLegs = legs.map((l) => ({
      conId: int(l.conId),
      ratio: int(l.ratio),
      action: str(l.action) as Order['action'],
      exchange: str(l.exchange),
      openClose: int(l.openClose),
      shortSaleSlot: int(l.shortSalesSlot),
      designatedLocation: str(l.designatedLocation),
      exemptCode: int(l.exemptCode),
    }));
    if (legs.some((l) => l.perLegPrice !== undefined)) o.orderComboLegs = legs.map((l) => ({ price: num(l.perLegPrice) }));
  }
  const routing = tagValues(p.smartComboRoutingParams);
  if (routing.length) o.smartComboRoutingParams = routing;
  // scaleOrderParams
  o.scaleInitLevelSize = intU(p.scaleInitLevelSize);
  o.scaleSubsLevelSize = intU(p.scaleSubsLevelSize);
  o.scalePriceIncrement = num(p.scalePriceIncrement);
  if (o.scalePriceIncrement && o.scalePriceIncrement > 0) {
    o.scalePriceAdjustValue = num(p.scalePriceAdjustValue);
    o.scalePriceAdjustInterval = intU(p.scalePriceAdjustInterval);
    o.scaleProfitOffset = num(p.scaleProfitOffset);
    o.scaleAutoReset = bool(p.scaleAutoReset);
    o.scaleInitPosition = intU(p.scaleInitPosition);
    o.scaleInitFillQty = intU(p.scaleInitFillQty);
    o.scaleRandomPercent = bool(p.scaleRandomPercent);
  }
  // hedgeParams
  o.hedgeType = str(p.hedgeType);
  if (o.hedgeType) o.hedgeParam = str(p.hedgeParam);
  if (open) o.optOutSmartRouting = bool(p.optOutSmartRouting);
  o.clearingAccount = str(p.clearingAccount);
  o.clearingIntent = str(p.clearingIntent);
  o.notHeld = bool(p.notHeld);
  // deltaNeutral
  const dn = pc?.deltaNeutralContract;
  if (dn) contract.deltaNeutralContract = { conId: int(dn.conId), delta: dbl(dn.delta) as number, price: dbl(dn.price) as number };
  // algoParams
  o.algoStrategy = str(p.algoStrategy);
  if (o.algoStrategy) {
    const params = tagValues(p.algoParams);
    if (params.length) o.algoParams = params;
  }
  o.solicited = bool(p.solicited);
  return { contract, order: o };
}

/** The fields after the order status (volRandomizeFlags .. conditions, stop price and limit offset). */
function orderMiddle(p: POrder, o: Order): void {
  o.randomizeSize = bool(p.randomizeSize);
  o.randomizePrice = bool(p.randomizePrice);
  if (isPegBenchOrder(o.orderType)) {
    o.referenceContractId = int(p.referenceContractId);
    o.isPeggedChangeAmountDecrease = bool(p.isPeggedChangeAmountDecrease);
    o.peggedChangeAmount = dbl(p.peggedChangeAmount);
    o.referenceChangeAmount = dbl(p.referenceChangeAmount);
    o.referenceExchangeId = str(p.referenceExchangeId);
  }
  conditions(p, o);
}

function pegBestPegMidAndCustomer(p: POrder, o: Order): void {
  o.minTradeQty = intU(p.minTradeQty);
  o.minCompeteSize = intU(p.minCompeteSize);
  o.competeAgainstBestOffset = num(p.competeAgainstBestOffset);
  o.midOffsetAtWhole = num(p.midOffsetAtWhole);
  o.midOffsetAtHalf = num(p.midOffsetAtHalf);
  o.customerAccount = str(p.customerAccount);
  o.professionalCustomer = bool(p.professionalCustomer);
}

function whatIfState(p: POrder, ps: POrderState | undefined, o: Order, s: OrderState): void {
  const st = ps ?? {};
  o.whatIf = bool(p.whatIf);
  s.status = str(st.status) as OrderStatusT;
  s.initMarginBefore = num(st.initMarginBefore);
  s.maintMarginBefore = num(st.maintMarginBefore);
  s.equityWithLoanBefore = num(st.equityWithLoanBefore);
  s.initMarginChange = num(st.initMarginChange);
  s.maintMarginChange = num(st.maintMarginChange);
  s.equityWithLoanChange = num(st.equityWithLoanChange);
  s.initMarginAfter = num(st.initMarginAfter);
  s.maintMarginAfter = num(st.maintMarginAfter);
  s.equityWithLoanAfter = num(st.equityWithLoanAfter);
  s.commission = num(st.commissionAndFees);
  s.minCommission = num(st.minCommissionAndFees);
  s.maxCommission = num(st.maxCommissionAndFees);
  s.commissionCurrency = str(st.commissionAndFeesCurrency);
  s.marginCurrency = str(st.marginCurrency);
  s.initMarginBeforeOutsideRTH = num(st.initMarginBeforeOutsideRTH);
  s.maintMarginBeforeOutsideRTH = num(st.maintMarginBeforeOutsideRTH);
  s.equityWithLoanBeforeOutsideRTH = num(st.equityWithLoanBeforeOutsideRTH);
  s.initMarginChangeOutsideRTH = num(st.initMarginChangeOutsideRTH);
  s.maintMarginChangeOutsideRTH = num(st.maintMarginChangeOutsideRTH);
  s.equityWithLoanChangeOutsideRTH = num(st.equityWithLoanChangeOutsideRTH);
  s.initMarginAfterOutsideRTH = num(st.initMarginAfterOutsideRTH);
  s.maintMarginAfterOutsideRTH = num(st.maintMarginAfterOutsideRTH);
  s.equityWithLoanAfterOutsideRTH = num(st.equityWithLoanAfterOutsideRTH);
  s.suggestedSize = dec(st.suggestedSize);
  s.rejectReason = str(st.rejectReason);
  const allocations = st.orderAllocations ?? [];
  if (allocations.length) {
    s.orderAllocations = allocations.map((a) => ({
      account: str(a.account),
      position: dec(a.position),
      positionDesired: dec(a.positionDesired),
      positionAfter: dec(a.positionAfter),
      desiredAllocQty: dec(a.desiredAllocQty),
      allowedAllocQty: dec(a.allowedAllocQty),
      isMonetary: bool(a.isMonetary),
    }));
  }
  s.warningText = str(st.warningText);
}

function openOrder(pc: PContract | undefined, p: POrder, ps: POrderState | undefined, orderId: number | undefined): [number, Contract, Order, OrderState] {
  const { contract, order: o } = orderCommon(pc, p, true);
  const s: OrderState = { status: OrderStatus.Unknown };
  o.orderId = int(orderId ?? p.orderId);
  whatIfState(p, ps, o, s);
  orderMiddle(p, o);
  o.adjustedOrderType = str(p.adjustedOrderType);
  o.triggerPrice = num(p.triggerPrice);
  o.trailStopPrice = num(p.trailStopPrice);
  o.lmtPriceOffset = num(p.lmtPriceOffset);
  o.adjustedStopPrice = num(p.adjustedStopPrice);
  o.adjustedStopLimitPrice = num(p.adjustedStopLimitPrice);
  o.adjustedTrailingAmount = num(p.adjustedTrailingAmount);
  o.adjustableTrailingUnit = int(p.adjustableTrailingUnit);
  const tier = p.softDollarTier ?? {};
  o.softDollarTier = { name: str(tier.name), value: str(tier.value), displayName: str(tier.displayName) };
  o.cashQty = num(p.cashQty);
  o.dontUseAutoPriceForHedge = bool(p.dontUseAutoPriceForHedge);
  o.isOmsContainer = bool(p.isOmsContainer);
  o.discretionaryUpToLimitPrice = bool(p.discretionaryUpToLimitPrice);
  o.usePriceMgmtAlgo = !!p.usePriceMgmtAlgo;
  o.duration = int(p.duration);
  o.postToAts = intU(p.postToAts);
  o.autoCancelParent = bool(p.autoCancelParent);
  pegBestPegMidAndCustomer(p, o);
  o.bondAccruedInterest = str(p.bondAccruedInterest);
  o.includeOvernight = bool(p.includeOvernight);
  o.includeEarly = bool(p.includeEarly);
  o.conditionsIncludeEarly = bool(p.conditionsIncludeEarly);
  o.extOperator = str(p.extOperator);
  o.manualOrderIndicator = intU(p.manualOrderIndicator);
  o.submitter = str(p.submitter);
  o.imbalanceOnly = bool(p.imbalanceOnly);
  return [o.orderId, contract, o, s];
}

function completedOrder(pc: PContract | undefined, p: POrder, ps: POrderState | undefined): [Contract, Order, OrderState] {
  const { contract, order: o } = orderCommon(pc, p, false);
  const st = ps ?? {};
  const s: OrderState = { status: str(st.status) as OrderStatusT };
  orderMiddle(p, o);
  o.trailStopPrice = num(p.trailStopPrice);
  o.lmtPriceOffset = num(p.lmtPriceOffset);
  o.cashQty = num(p.cashQty);
  o.dontUseAutoPriceForHedge = bool(p.dontUseAutoPriceForHedge);
  o.isOmsContainer = bool(p.isOmsContainer);
  o.autoCancelDate = str(p.autoCancelDate);
  o.filledQuantity = dec(p.filledQuantity);
  o.refFuturesConId = int(p.refFuturesConId);
  o.autoCancelParent = bool(p.autoCancelParent);
  o.shareholder = str(p.shareholder);
  o.imbalanceOnly = bool(p.imbalanceOnly);
  o.routeMarketableToBbo = !!p.routeMarketableToBbo;
  o.parentPermId = int(p.parentPermId);
  s.completedTime = str(st.completedTime);
  s.completedStatus = str(st.completedStatus);
  pegBestPegMidAndCustomer(p, o);
  o.submitter = str(p.submitter);
  return [contract, o, s];
}

function execution(p: PExecution | undefined): Execution {
  const e = p ?? {};
  return {
    orderId: int(e.orderId),
    execId: str(e.execId),
    time: str(e.time),
    acctNumber: str(e.acctNumber),
    exchange: str(e.exchange),
    side: str(e.side),
    shares: dec(e.shares),
    price: dbl(e.price),
    permId: int(e.permId),
    clientId: int(e.clientId),
    liquidation: e.isLiquidation ? 1 : 0,
    cumQty: dec(e.cumQty),
    avgPrice: dbl(e.avgPrice),
    orderRef: str(e.orderRef),
    evRule: str(e.evRule),
    evMultiplier: dbl(e.evMultiplier),
    modelCode: str(e.modelCode),
    lastLiquidity: int(e.lastLiquidity) as Execution['lastLiquidity'],
    pendingPriceRevision: bool(e.isPriceRevisionPending),
    submitter: str(e.submitter),
  };
}

// ---------------------------------------------------------------------------
// Messages

interface Handler {
  message: MessageName;
  decode(m: unknown, emit: Emit): void;
}

function h<N extends MessageName>(message: N, decode: (m: MessageTypes[N], emit: Emit) => void): Handler {
  return { message, decode: decode as Handler['decode'] };
}

const HANDLERS: ReadonlyMap<number, Handler> = new Map<number, Handler>([
  // market data
  [
    IN_MSG_ID.TICK_PRICE,
    h('TickPrice', (m, emit) => {
      const reqId = int(m.reqId);
      const tickType = int(m.tickType);
      emit(EventName.tickPrice, reqId, tickType, dbl(m.price), !!m.attrMask);
      // as decoder.ts: the size of bid / ask / last arrives with the price
      const sizeTickType = PRICE_TICK_SIZE_TYPE[tickType];
      if (sizeTickType) emit(EventName.tickSize, reqId, sizeTickType, dec(m.size));
    }),
  ],
  [IN_MSG_ID.TICK_SIZE, h('TickSize', (m, emit) => emit(EventName.tickSize, int(m.reqId), int(m.tickType), dec(m.size)))],
  [IN_MSG_ID.TICK_GENERIC, h('TickGeneric', (m, emit) => emit(EventName.tickGeneric, int(m.reqId), int(m.tickType), dbl(m.value)))],
  [IN_MSG_ID.TICK_STRING, h('TickString', (m, emit) => emit(EventName.tickString, int(m.reqId), int(m.tickType), str(m.value)))],
  [
    IN_MSG_ID.TICK_OPTION_COMPUTATION,
    h('TickOptionComputation', (m, emit) => {
      // -1 / -2 mean "not computed yet"
      const unset = (v: number | undefined, marker: number) => {
        const x = dbl(v);
        return x === marker ? undefined : x;
      };
      emit(
        EventName.tickOptionComputation,
        int(m.reqId),
        int(m.tickType),
        int(m.tickAttrib),
        unset(m.impliedVol, -1),
        unset(m.delta, -2),
        unset(m.optPrice, -1),
        unset(m.pvDividend, -1),
        unset(m.gamma, -2),
        unset(m.vega, -2),
        unset(m.theta, -2),
        unset(m.undPrice, -1),
      );
    }),
  ],
  [IN_MSG_ID.TICK_SNAPSHOT_END, h('TickSnapshotEnd', (m, emit) => emit(EventName.tickSnapshotEnd, int(m.reqId)))],
  [
    IN_MSG_ID.TICK_REQ_PARAMS,
    h('TickReqParams', (m, emit) => emit(EventName.tickReqParams, int(m.reqId), dblText(m.minTick), str(m.bboExchange), int(m.snapshotPermissions))),
  ],
  [IN_MSG_ID.MARKET_DATA_TYPE, h('MarketDataType', (m, emit) => emit(EventName.marketDataType, int(m.reqId), int(m.marketDataType)))],
  [IN_MSG_ID.REROUTE_MKT_DATA, h('RerouteMarketDataRequest', (m, emit) => emit(EventName.rerouteMktDataReq, int(m.reqId), int(m.conId), str(m.exchange)))],
  [IN_MSG_ID.REROUTE_MKT_DEPTH, h('RerouteMarketDepthRequest', (m, emit) => emit(EventName.rerouteMktDepthReq, int(m.reqId), int(m.conId), str(m.exchange)))],
  [
    IN_MSG_ID.MARKET_DEPTH,
    h('MarketDepth', (m, emit) => {
      const d = m.marketDepthData ?? {};
      emit(EventName.updateMktDepth, int(m.reqId), int(d.position), int(d.operation), int(d.side), dbl(d.price), dec(d.size));
    }),
  ],
  [
    IN_MSG_ID.MARKET_DEPTH_L2,
    h('MarketDepthL2', (m, emit) => {
      const d = m.marketDepthData ?? {};
      emit(EventName.updateMktDepthL2, int(m.reqId), int(d.position), str(d.marketMaker), int(d.operation), int(d.side), dbl(d.price), dec(d.size), bool(d.isSmartDepth));
    }),
  ],
  [
    IN_MSG_ID.MKT_DEPTH_EXCHANGES,
    h('MarketDepthExchanges', (m, emit) => {
      const list: DepthMktDataDescription[] = (m.depthMarketDataDescriptions ?? []).map((d) => ({
        exchange: str(d.exchange),
        secType: str(d.secType),
        listingExch: str(d.listingExch),
        serviceDataType: str(d.serviceDataType),
        aggGroup: intU(d.aggGroup),
      }));
      emit(EventName.mktDepthExchanges, list);
    }),
  ],
  [
    IN_MSG_ID.SMART_COMPONENTS,
    h('SmartComponents', (m, emit) => {
      const map = new Map<number, [string, string]>();
      for (const c of m.smartComponents ?? []) map.set(int(c.bitNumber), [str(c.exchange), str(c.exchangeLetter)]);
      emit(EventName.smartComponents, int(m.reqId), map);
    }),
  ],
  // historical data
  [
    IN_MSG_ID.HISTORICAL_DATA,
    h('HistoricalData', (m, emit) => {
      const reqId = int(m.reqId);
      for (const b of m.historicalDataBars ?? []) {
        emit(EventName.historicalData, reqId, str(b.date), dbl(b.open), dbl(b.high), dbl(b.low), dbl(b.close), dec(b.volume), int(b.barCount), dec(b.WAP), undefined);
      }
    }),
  ],
  [
    IN_MSG_ID.HISTORICAL_DATA_END,
    h('HistoricalDataEnd', (m, emit) => {
      const end = historicalDataEndEvent(int(m.reqId), str(m.startDateStr), str(m.endDateStr));
      emit(end.name, ...end.args);
    }),
  ],
  [
    IN_MSG_ID.HISTORICAL_DATA_UPDATE,
    h('HistoricalDataUpdate', (m, emit) => {
      const b = m.historicalDataBar ?? {};
      emit(EventName.historicalDataUpdate, int(m.reqId), str(b.date), dbl(b.open), dbl(b.high), dbl(b.low), dbl(b.close), dec(b.volume), int(b.barCount), dec(b.WAP));
    }),
  ],
  [IN_MSG_ID.HEAD_TIMESTAMP, h('HeadTimestamp', (m, emit) => emit(EventName.headTimestamp, int(m.reqId), str(m.headTimestamp)))],
  // contracts
  [IN_MSG_ID.CONTRACT_DATA, h('ContractData', (m, emit) => emit(EventName.contractDetails, int(m.reqId), contractDetails(m.contract, m.contractDetails)))],
  [IN_MSG_ID.BOND_CONTRACT_DATA, h('ContractData', (m, emit) => emit(EventName.bondContractDetails, int(m.reqId), bondContractDetails(m.contract, m.contractDetails)))],
  [IN_MSG_ID.CONTRACT_DATA_END, h('ContractDataEnd', (m, emit) => emit(EventName.contractDetailsEnd, int(m.reqId)))],
  [
    IN_MSG_ID.SYMBOL_SAMPLES,
    h('SymbolSamples', (m, emit) => {
      const list: ContractDescription[] = (m.contractDescriptions ?? []).map((d) => {
        const p = d.contract ?? {};
        const contract: Contract = {
          conId: int(p.conId),
          symbol: str(p.symbol),
          secType: str(p.secType) as SecType,
          primaryExch: str(p.primaryExch),
          currency: str(p.currency),
          description: str(p.description),
          issuerId: str(p.issuerId),
        };
        return { contract, derivativeSecTypes: (d.derivativeSecTypes ?? []) as SecType[] };
      });
      emit(EventName.symbolSamples, int(m.reqId), list);
    }),
  ],
  [
    IN_MSG_ID.SECURITY_DEFINITION_OPTION_PARAMETER,
    h('SecDefOptParameter', (m, emit) => {
      const multiplier = dblText(m.multiplier);
      const strikes = (m.strikes ?? []).filter((s) => s !== Number.MAX_VALUE);
      emit(EventName.securityDefinitionOptionParameter, int(m.reqId), str(m.exchange), int(m.underlyingConId), str(m.tradingClass), multiplier, m.expirations ?? [], strikes);
    }),
  ],
  [IN_MSG_ID.SECURITY_DEFINITION_OPTION_PARAMETER_END, h('SecDefOptParameterEnd', (m, emit) => emit(EventName.securityDefinitionOptionParameterEnd, int(m.reqId)))],
  // account and portfolio
  [IN_MSG_ID.ACCT_VALUE, h('AccountValue', (m, emit) => emit(EventName.updateAccountValue, str(m.key), str(m.value), str(m.currency), str(m.accountName)))],
  [
    IN_MSG_ID.PORTFOLIO_VALUE,
    h('PortfolioValue', (m, emit) => {
      const p = m.contract ?? {};
      const contract: Contract = {
        conId: int(p.conId),
        symbol: str(p.symbol),
        secType: str(p.secType) as SecType,
        lastTradeDateOrContractMonth: str(p.lastTradeDateOrContractMonth),
        strike: dbl(p.strike),
        right: right(p.right),
        multiplier: dbl(p.multiplier),
        primaryExch: str(p.primaryExch),
        currency: str(p.currency),
        localSymbol: str(p.localSymbol),
        tradingClass: str(p.tradingClass),
      };
      emit(
        EventName.updatePortfolio,
        contract,
        dec(m.position),
        dbl(m.marketPrice),
        dbl(m.marketValue),
        dbl(m.averageCost),
        dbl(m.unrealizedPNL),
        dbl(m.realizedPNL),
        str(m.accountName),
      );
    }),
  ],
  [IN_MSG_ID.ACCT_UPDATE_TIME, h('AccountUpdateTime', (m, emit) => emit(EventName.updateAccountTime, str(m.timeStamp)))],
  [IN_MSG_ID.ACCT_DOWNLOAD_END, h('AccountDataEnd', (m, emit) => emit(EventName.accountDownloadEnd, str(m.accountName)))],
  [
    IN_MSG_ID.ACCOUNT_SUMMARY,
    h('AccountSummary', (m, emit) => emit(EventName.accountSummary, int(m.reqId), str(m.account), str(m.tag), str(m.value), str(m.currency))),
  ],
  [IN_MSG_ID.ACCOUNT_SUMMARY_END, h('AccountSummaryEnd', (m, emit) => emit(EventName.accountSummaryEnd, int(m.reqId)))],
  [
    IN_MSG_ID.POSITION,
    h('Position', (m, emit) => {
      const p = m.contract ?? {};
      const contract: Contract = {
        conId: int(p.conId),
        symbol: str(p.symbol),
        secType: str(p.secType) as SecType,
        lastTradeDateOrContractMonth: str(p.lastTradeDateOrContractMonth),
        strike: dbl(p.strike),
        right: right(p.right),
        multiplier: dbl(p.multiplier),
        exchange: str(p.exchange),
        currency: str(p.currency),
        localSymbol: str(p.localSymbol),
        tradingClass: str(p.tradingClass),
      };
      emit(EventName.position, str(m.account), contract, dec(m.position), dbl(m.avgCost));
    }),
  ],
  [IN_MSG_ID.POSITION_END, h('PositionEnd', (_m, emit) => emit(EventName.positionEnd))],
  [IN_MSG_ID.PNL, h('PnL', (m, emit) => emit(EventName.pnl, int(m.reqId), dbl(m.dailyPnL), dbl(m.unrealizedPnL), dbl(m.realizedPnL)))],
  [
    IN_MSG_ID.PNL_SINGLE,
    h('PnLSingle', (m, emit) =>
      emit(EventName.pnlSingle, int(m.reqId), dec(m.position), dbl(m.dailyPnL), dbl(m.unrealizedPnL), dbl(m.realizedPnL), dbl(m.value)),
    ),
  ],
  // connection
  [IN_MSG_ID.NEXT_VALID_ID, h('NextValidId', (m, emit) => emit(EventName.nextValidId, int(m.orderId)))],
  [IN_MSG_ID.MANAGED_ACCTS, h('ManagedAccounts', (m, emit) => emit(EventName.managedAccounts, str(m.accountsList)))],
  [IN_MSG_ID.CURRENT_TIME, h('CurrentTime', (m, emit) => emit(EventName.currentTime, int(m.currentTime)))],
  [
    IN_MSG_ID.ERR_MSG,
    h('ErrorMessage', (m, emit) => {
      let advancedOrderReject: unknown;
      const json = str(m.advancedOrderRejectJson);
      if (json.length > 0) {
        const text = decodeUnicodeEscapedString(json);
        try {
          advancedOrderReject = JSON.parse(text);
        } catch {
          advancedOrderReject = text;
        }
      }
      emitErrMsg(emit, m.id ?? ErrorCode.NO_VALID_ID, int(m.errorCode), decodeUnicodeEscapedString(str(m.errorMsg)), advancedOrderReject);
    }),
  ],
  // orders
  [
    IN_MSG_ID.ORDER_STATUS,
    h('OrderStatus', (m, emit) =>
      emit(
        EventName.orderStatus,
        int(m.orderId),
        str(m.status),
        dec(m.filled),
        dec(m.remaining),
        dbl(m.avgFillPrice),
        int(m.permId),
        int(m.parentId),
        dbl(m.lastFillPrice),
        int(m.clientId),
        str(m.whyHeld),
        dbl(m.mktCapPrice),
      ),
    ),
  ],
  [IN_MSG_ID.OPEN_ORDER, h('OpenOrder', (m, emit) => emit(EventName.openOrder, ...openOrder(m.contract, m.order ?? {}, m.orderState, m.orderId)))],
  [IN_MSG_ID.OPEN_ORDER_END, h('OpenOrdersEnd', (_m, emit) => emit(EventName.openOrderEnd))],
  [IN_MSG_ID.COMPLETED_ORDER, h('CompletedOrder', (m, emit) => emit(EventName.completedOrder, ...completedOrder(m.contract, m.order ?? {}, m.orderState)))],
  [IN_MSG_ID.COMPLETED_ORDERS_END, h('CompletedOrdersEnd', (_m, emit) => emit(EventName.completedOrdersEnd))],
  [IN_MSG_ID.ORDER_BOUND, h('OrderBound', (m, emit) => emit(EventName.orderBound, int(m.permId), int(m.clientId), int(m.orderId)))],
  [
    IN_MSG_ID.EXECUTION_DATA,
    h('ExecutionDetails', (m, emit) => {
      const contract = contractCore(m.contract);
      emit(EventName.execDetails, int(m.reqId), contract, execution(m.execution));
    }),
  ],
  [IN_MSG_ID.EXECUTION_DATA_END, h('ExecutionDetailsEnd', (m, emit) => emit(EventName.execDetailsEnd, int(m.reqId)))],
  [
    IN_MSG_ID.COMMISSION_REPORT,
    h('CommissionAndFeesReport', (m, emit) => {
      const report: CommissionReport = {
        execId: str(m.execId),
        commission: dbl(m.commissionAndFees),
        currency: str(m.currency),
        realizedPNL: dbl(m.realizedPNL),
        yield: dbl(m.bondYield),
        yieldRedemptionDate: m.yieldRedemptionDate ? parseInt(m.yieldRedemptionDate, 10) : 0,
      };
      emit(EventName.commissionReport, report);
    }),
  ],
  // Wall Street Horizon
  [IN_MSG_ID.WSH_META_DATA, h('WshMetaData', (m, emit) => emit(EventName.wshMetaData, int(m.reqId), str(m.dataJson)))],
  [IN_MSG_ID.WSH_EVENT_DATA, h('WshEventData', (m, emit) => emit(EventName.wshEventData, int(m.reqId), str(m.dataJson)))],
  // news
  [
    IN_MSG_ID.NEWS_PROVIDERS,
    h('NewsProviders', (m, emit) =>
      emit(
        EventName.newsProviders,
        (m.newsProviders ?? []).map((p) => ({ providerCode: str(p.providerCode), providerName: str(p.providerName) })),
      ),
    ),
  ],
  [
    IN_MSG_ID.HISTORICAL_NEWS,
    h('HistoricalNews', (m, emit) => emit(EventName.historicalNews, int(m.reqId), str(m.time), str(m.providerCode), str(m.articleId), str(m.headline))),
  ],
  [IN_MSG_ID.HISTORICAL_NEWS_END, h('HistoricalNewsEnd', (m, emit) => emit(EventName.historicalNewsEnd, int(m.reqId), bool(m.hasMore)))],
  // market scanner
  [
    IN_MSG_ID.SCANNER_DATA,
    h('ScannerData', (m, emit) => {
      const reqId = int(m.reqId);
      for (const e of m.scannerDataElement ?? []) {
        const p = e.contract ?? {};
        const contract: Contract = {
          conId: int(p.conId),
          symbol: str(p.symbol),
          secType: str(p.secType) as SecType,
          lastTradeDateOrContractMonth: str(p.lastTradeDateOrContractMonth),
          strike: dbl(p.strike),
          right: right(p.right),
          exchange: str(p.exchange),
          currency: str(p.currency),
          localSymbol: str(p.localSymbol),
          tradingClass: str(p.tradingClass),
        };
        const details: ContractDetails = { contract, marketName: str(e.marketName) };
        emit(EventName.scannerData, reqId, int(e.rank), details, str(e.distance), str(e.benchmark), str(e.projection), str(e.comboKey));
      }
      emit(EventName.scannerDataEnd, reqId);
    }),
  ],
]);

/** The protobuf message of an incoming message id (undefined: not decoded by this client). */
export const protoMessageOf = (msgId: number): MessageName | undefined => HANDLERS.get(msgId)?.message;

export interface ProtoDecoded {
  /** The decoded message (field names as in IB's protocol), undefined when it could not be read. */
  message: unknown;
  events: DecodedEvent[];
}

/**
 * Decodes one protobuf frame (`msgId` without the protobuf offset) into the events to emit, like
 * decodeMessage() does for a text frame: unknown ids yield no events, a malformed message an
 * `error` event with code 505 (UNKNOWN_ID).
 */
export function decodeProtoMessage(msgId: number, bytes: Uint8Array, _serverVersion: number = MIN_SERVER_VER.PROTOBUF): ProtoDecoded {
  const handler = HANDLERS.get(msgId);
  if (!handler) return { message: undefined, events: [] };
  const events: DecodedEvent[] = [];
  let message: unknown;
  try {
    message = decodeProto(handler.message, bytes);
  } catch (err) {
    if (!(err instanceof ProtoDecodeError)) throw err;
    const name = IN_MSG_ID[msgId] ?? String(msgId);
    return {
      message: undefined,
      events: [{ name: EventName.error, args: [new Error(`Decoding error on ${name} (protobuf): ${err.message}`), ErrorCode.UNKNOWN_ID, ErrorCode.NO_VALID_ID, undefined] }],
    };
  }
  handler.decode(message, (name, ...args) => void events.push({ name, args }));
  return { message, events };
}
