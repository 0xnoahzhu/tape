// Protobuf messages of the TWS API (server versions 201+) that this client sends or reads:
// field numbers, names and types, one interface per message. Field numbers and names are
// the interface of IB's protocol (TWS API 10.53); messages and fields Tape does not use are
// left out (unknown fields are skipped when decoding). Generated from the protocol definition;
// edit by hand when IB adds a field Tape needs.

/** Names of the messages below. */
export type MessageName =
  | 'AccountDataEnd'
  | 'AccountDataRequest'
  | 'AccountSummary'
  | 'AccountSummaryEnd'
  | 'AccountSummaryRequest'
  | 'AccountUpdateTime'
  | 'AccountValue'
  | 'AllOpenOrdersRequest'
  | 'AttachedOrders'
  | 'AutoOpenOrdersRequest'
  | 'CancelAccountSummary'
  | 'CancelHeadTimestamp'
  | 'CancelHistoricalData'
  | 'CancelMarketData'
  | 'CancelMarketDepth'
  | 'CancelOrderRequest'
  | 'CancelPnL'
  | 'CancelPnLSingle'
  | 'CancelPositions'
  | 'CancelScannerSubscription'
  | 'CancelWshEventData'
  | 'CancelWshMetaData'
  | 'ComboLeg'
  | 'CommissionAndFeesReport'
  | 'CompletedOrder'
  | 'CompletedOrdersEnd'
  | 'CompletedOrdersRequest'
  | 'Contract'
  | 'ContractData'
  | 'ContractDataEnd'
  | 'ContractDataRequest'
  | 'ContractDescription'
  | 'ContractDetails'
  | 'CurrentTime'
  | 'CurrentTimeRequest'
  | 'DeltaNeutralContract'
  | 'DepthMarketDataDescription'
  | 'ErrorMessage'
  | 'Execution'
  | 'ExecutionDetails'
  | 'ExecutionDetailsEnd'
  | 'ExecutionFilter'
  | 'ExecutionRequest'
  | 'GlobalCancelRequest'
  | 'HeadTimestamp'
  | 'HeadTimestampRequest'
  | 'HistoricalData'
  | 'HistoricalDataBar'
  | 'HistoricalDataEnd'
  | 'HistoricalDataRequest'
  | 'HistoricalDataUpdate'
  | 'HistoricalNews'
  | 'HistoricalNewsEnd'
  | 'HistoricalNewsRequest'
  | 'IdsRequest'
  | 'IneligibilityReason'
  | 'ManagedAccounts'
  | 'ManagedAccountsRequest'
  | 'MarketDataRequest'
  | 'MarketDataType'
  | 'MarketDataTypeRequest'
  | 'MarketDepth'
  | 'MarketDepthData'
  | 'MarketDepthExchanges'
  | 'MarketDepthL2'
  | 'MarketDepthRequest'
  | 'MatchingSymbolsRequest'
  | 'NewsProvider'
  | 'NewsProviders'
  | 'NewsProvidersRequest'
  | 'NextValidId'
  | 'OpenOrder'
  | 'OpenOrdersEnd'
  | 'OpenOrdersRequest'
  | 'Order'
  | 'OrderAllocation'
  | 'OrderBound'
  | 'OrderCancel'
  | 'OrderCondition'
  | 'OrderState'
  | 'OrderStatus'
  | 'PlaceOrderRequest'
  | 'PnL'
  | 'PnLRequest'
  | 'PnLSingle'
  | 'PnLSingleRequest'
  | 'PortfolioValue'
  | 'Position'
  | 'PositionEnd'
  | 'PositionsRequest'
  | 'RerouteMarketDataRequest'
  | 'RerouteMarketDepthRequest'
  | 'ScannerData'
  | 'ScannerDataElement'
  | 'ScannerSubscription'
  | 'ScannerSubscriptionRequest'
  | 'SecDefOptParameter'
  | 'SecDefOptParameterEnd'
  | 'SecDefOptParamsRequest'
  | 'SmartComponent'
  | 'SmartComponents'
  | 'SoftDollarTier'
  | 'StartApiRequest'
  | 'SymbolSamples'
  | 'TickGeneric'
  | 'TickOptionComputation'
  | 'TickPrice'
  | 'TickReqParams'
  | 'TickSize'
  | 'TickSnapshotEnd'
  | 'TickString'
  | 'WshEventData'
  | 'WshEventDataRequest'
  | 'WshMetaData'
  | 'WshMetaDataRequest';

/** Field type: s string, i int32, l int64, b bool, d double, M map<string, string>, or a message name. */
export type FieldType = 's' | 'i' | 'l' | 'b' | 'd' | 'M' | MessageName;
/** [field number, name, type, repeated] */
export type FieldDef = readonly [number, string, FieldType, boolean?];

export interface PAccountDataEnd {
  accountName?: string;
}
export interface PAccountDataRequest {
  subscribe?: boolean;
  acctCode?: string;
}
export interface PAccountSummary {
  reqId?: number;
  account?: string;
  tag?: string;
  value?: string;
  currency?: string;
}
export interface PAccountSummaryEnd {
  reqId?: number;
}
export interface PAccountSummaryRequest {
  reqId?: number;
  group?: string;
  tags?: string;
}
export interface PAccountUpdateTime {
  timeStamp?: string;
}
export interface PAccountValue {
  key?: string;
  value?: string;
  currency?: string;
  accountName?: string;
}
export interface PAllOpenOrdersRequest {
}
export interface PAttachedOrders {
  slOrderId?: number;
  slOrderType?: string;
  ptOrderId?: number;
  ptOrderType?: string;
}
export interface PAutoOpenOrdersRequest {
  autoBind?: boolean;
}
export interface PCancelAccountSummary {
  reqId?: number;
}
export interface PCancelHeadTimestamp {
  reqId?: number;
}
export interface PCancelHistoricalData {
  reqId?: number;
}
export interface PCancelMarketData {
  reqId?: number;
}
export interface PCancelMarketDepth {
  reqId?: number;
  isSmartDepth?: boolean;
}
export interface PCancelOrderRequest {
  orderId?: number;
  orderCancel?: POrderCancel;
}
export interface PCancelPnL {
  reqId?: number;
}
export interface PCancelPnLSingle {
  reqId?: number;
}
export interface PCancelPositions {
}
export interface PCancelScannerSubscription {
  reqId?: number;
}
export interface PCancelWshEventData {
  reqId?: number;
}
export interface PCancelWshMetaData {
  reqId?: number;
}
export interface PComboLeg {
  conId?: number;
  ratio?: number;
  action?: string;
  exchange?: string;
  openClose?: number;
  shortSalesSlot?: number;
  designatedLocation?: string;
  exemptCode?: number;
  perLegPrice?: number;
}
export interface PCommissionAndFeesReport {
  execId?: string;
  commissionAndFees?: number;
  currency?: string;
  realizedPNL?: number;
  bondYield?: number;
  yieldRedemptionDate?: string;
}
export interface PCompletedOrder {
  contract?: PContract;
  order?: POrder;
  orderState?: POrderState;
}
export interface PCompletedOrdersEnd {
}
export interface PCompletedOrdersRequest {
  apiOnly?: boolean;
}
export interface PContract {
  conId?: number;
  symbol?: string;
  secType?: string;
  lastTradeDateOrContractMonth?: string;
  strike?: number;
  right?: string;
  multiplier?: number;
  exchange?: string;
  primaryExch?: string;
  currency?: string;
  localSymbol?: string;
  tradingClass?: string;
  secIdType?: string;
  secId?: string;
  description?: string;
  issuerId?: string;
  deltaNeutralContract?: PDeltaNeutralContract;
  includeExpired?: boolean;
  comboLegsDescrip?: string;
  comboLegs?: PComboLeg[];
  lastTradeDate?: string;
}
export interface PContractData {
  reqId?: number;
  contract?: PContract;
  contractDetails?: PContractDetails;
}
export interface PContractDataEnd {
  reqId?: number;
}
export interface PContractDataRequest {
  reqId?: number;
  contract?: PContract;
}
export interface PContractDescription {
  contract?: PContract;
  derivativeSecTypes?: string[];
}
export interface PContractDetails {
  marketName?: string;
  minTick?: string;
  orderTypes?: string;
  validExchanges?: string;
  priceMagnifier?: number;
  underConId?: number;
  longName?: string;
  contractMonth?: string;
  industry?: string;
  category?: string;
  subcategory?: string;
  timeZoneId?: string;
  tradingHours?: string;
  liquidHours?: string;
  evRule?: string;
  evMultiplier?: number;
  secIdList?: Record<string, string>;
  aggGroup?: number;
  underSymbol?: string;
  underSecType?: string;
  marketRuleIds?: string;
  realExpirationDate?: string;
  stockType?: string;
  minSize?: string;
  sizeIncrement?: string;
  suggestedSizeIncrement?: string;
  fundName?: string;
  fundFamily?: string;
  fundType?: string;
  fundFrontLoad?: string;
  fundBackLoad?: string;
  fundBackLoadTimeInterval?: string;
  fundManagementFee?: string;
  fundClosed?: boolean;
  fundClosedForNewInvestors?: boolean;
  fundClosedForNewMoney?: boolean;
  fundNotifyAmount?: string;
  fundMinimumInitialPurchase?: string;
  fundMinimumSubsequentPurchase?: string;
  fundBlueSkyStates?: string;
  fundBlueSkyTerritories?: string;
  fundDistributionPolicyIndicator?: string;
  fundAssetType?: string;
  cusip?: string;
  issueDate?: string;
  ratings?: string;
  bondType?: string;
  coupon?: number;
  couponType?: string;
  convertible?: boolean;
  callable?: boolean;
  puttable?: boolean;
  descAppend?: string;
  nextOptionDate?: string;
  nextOptionType?: string;
  nextOptionPartial?: boolean;
  bondNotes?: string;
  ineligibilityReasonList?: PIneligibilityReason[];
  eventContract1?: string;
  eventContractDescription1?: string;
  eventContractDescription2?: string;
  minAlgoSize?: string;
  lastPricePrecision?: string;
  lastSizePrecision?: string;
  settlementMethod?: string;
}
export interface PCurrentTime {
  currentTime?: number;
}
export interface PCurrentTimeRequest {
}
export interface PDeltaNeutralContract {
  conId?: number;
  delta?: number;
  price?: number;
}
export interface PDepthMarketDataDescription {
  exchange?: string;
  secType?: string;
  listingExch?: string;
  serviceDataType?: string;
  aggGroup?: number;
}
export interface PErrorMessage {
  id?: number;
  errorTime?: number;
  errorCode?: number;
  errorMsg?: string;
  advancedOrderRejectJson?: string;
}
export interface PExecution {
  orderId?: number;
  execId?: string;
  time?: string;
  acctNumber?: string;
  exchange?: string;
  side?: string;
  shares?: string;
  price?: number;
  permId?: number;
  clientId?: number;
  isLiquidation?: boolean;
  cumQty?: string;
  avgPrice?: number;
  orderRef?: string;
  evRule?: string;
  evMultiplier?: number;
  modelCode?: string;
  lastLiquidity?: number;
  isPriceRevisionPending?: boolean;
  submitter?: string;
  optExerciseOrLapseType?: number;
}
export interface PExecutionDetails {
  reqId?: number;
  contract?: PContract;
  execution?: PExecution;
}
export interface PExecutionDetailsEnd {
  reqId?: number;
}
export interface PExecutionFilter {
  clientId?: number;
  acctCode?: string;
  time?: string;
  symbol?: string;
  secType?: string;
  exchange?: string;
  side?: string;
  lastNDays?: number;
  specificDates?: number[];
}
export interface PExecutionRequest {
  reqId?: number;
  executionFilter?: PExecutionFilter;
}
export interface PGlobalCancelRequest {
  orderCancel?: POrderCancel;
}
export interface PHeadTimestamp {
  reqId?: number;
  headTimestamp?: string;
}
export interface PHeadTimestampRequest {
  reqId?: number;
  contract?: PContract;
  useRTH?: boolean;
  whatToShow?: string;
  formatDate?: number;
}
export interface PHistoricalData {
  reqId?: number;
  historicalDataBars?: PHistoricalDataBar[];
}
export interface PHistoricalDataBar {
  date?: string;
  open?: number;
  high?: number;
  low?: number;
  close?: number;
  volume?: string;
  WAP?: string;
  barCount?: number;
}
export interface PHistoricalDataEnd {
  reqId?: number;
  startDateStr?: string;
  endDateStr?: string;
}
export interface PHistoricalDataRequest {
  reqId?: number;
  contract?: PContract;
  endDateTime?: string;
  barSizeSetting?: string;
  duration?: string;
  useRTH?: boolean;
  whatToShow?: string;
  formatDate?: number;
  keepUpToDate?: boolean;
  chartOptions?: Record<string, string>;
}
export interface PHistoricalDataUpdate {
  reqId?: number;
  historicalDataBar?: PHistoricalDataBar;
}
export interface PHistoricalNews {
  reqId?: number;
  time?: string;
  providerCode?: string;
  articleId?: string;
  headline?: string;
}
export interface PHistoricalNewsEnd {
  reqId?: number;
  hasMore?: boolean;
}
export interface PHistoricalNewsRequest {
  reqId?: number;
  conId?: number;
  providerCodes?: string;
  startDateTime?: string;
  endDateTime?: string;
  totalResults?: number;
  historicalNewsOptions?: Record<string, string>;
}
export interface PIdsRequest {
  numIds?: number;
}
export interface PIneligibilityReason {
  id?: string;
  description?: string;
}
export interface PManagedAccounts {
  accountsList?: string;
}
export interface PManagedAccountsRequest {
}
export interface PMarketDataRequest {
  reqId?: number;
  contract?: PContract;
  genericTickList?: string;
  snapshot?: boolean;
  regulatorySnapshot?: boolean;
  marketDataOptions?: Record<string, string>;
}
export interface PMarketDataType {
  reqId?: number;
  marketDataType?: number;
}
export interface PMarketDataTypeRequest {
  marketDataType?: number;
}
export interface PMarketDepth {
  reqId?: number;
  marketDepthData?: PMarketDepthData;
}
export interface PMarketDepthData {
  position?: number;
  operation?: number;
  side?: number;
  price?: number;
  size?: string;
  marketMaker?: string;
  isSmartDepth?: boolean;
}
export interface PMarketDepthExchanges {
  depthMarketDataDescriptions?: PDepthMarketDataDescription[];
}
export interface PMarketDepthL2 {
  reqId?: number;
  marketDepthData?: PMarketDepthData;
}
export interface PMarketDepthRequest {
  reqId?: number;
  contract?: PContract;
  numRows?: number;
  isSmartDepth?: boolean;
  marketDepthOptions?: Record<string, string>;
}
export interface PMatchingSymbolsRequest {
  reqId?: number;
  pattern?: string;
}
export interface PNewsProvider {
  providerCode?: string;
  providerName?: string;
}
export interface PNewsProviders {
  newsProviders?: PNewsProvider[];
}
export interface PNewsProvidersRequest {
}
export interface PNextValidId {
  orderId?: number;
}
export interface POpenOrder {
  orderId?: number;
  contract?: PContract;
  order?: POrder;
  orderState?: POrderState;
}
export interface POpenOrdersEnd {
}
export interface POpenOrdersRequest {
}
export interface POrder {
  clientId?: number;
  orderId?: number;
  permId?: number;
  parentId?: number;
  action?: string;
  totalQuantity?: string;
  displaySize?: number;
  orderType?: string;
  lmtPrice?: number;
  auxPrice?: number;
  tif?: string;
  account?: string;
  settlingFirm?: string;
  clearingAccount?: string;
  clearingIntent?: string;
  allOrNone?: boolean;
  blockOrder?: boolean;
  hidden?: boolean;
  outsideRth?: boolean;
  sweepToFill?: boolean;
  percentOffset?: number;
  trailingPercent?: number;
  trailStopPrice?: number;
  minQty?: number;
  goodAfterTime?: string;
  goodTillDate?: string;
  ocaGroup?: string;
  orderRef?: string;
  rule80A?: string;
  ocaType?: number;
  triggerMethod?: number;
  activeStartTime?: string;
  activeStopTime?: string;
  faGroup?: string;
  faMethod?: string;
  faPercentage?: string;
  volatility?: number;
  volatilityType?: number;
  continuousUpdate?: boolean;
  referencePriceType?: number;
  deltaNeutralOrderType?: string;
  deltaNeutralAuxPrice?: number;
  deltaNeutralConId?: number;
  deltaNeutralOpenClose?: string;
  deltaNeutralShortSale?: boolean;
  deltaNeutralShortSaleSlot?: number;
  deltaNeutralDesignatedLocation?: string;
  scaleInitLevelSize?: number;
  scaleSubsLevelSize?: number;
  scalePriceIncrement?: number;
  scalePriceAdjustValue?: number;
  scalePriceAdjustInterval?: number;
  scaleProfitOffset?: number;
  scaleAutoReset?: boolean;
  scaleInitPosition?: number;
  scaleInitFillQty?: number;
  scaleRandomPercent?: boolean;
  scaleTable?: string;
  hedgeType?: string;
  hedgeParam?: string;
  algoStrategy?: string;
  algoParams?: Record<string, string>;
  algoId?: string;
  smartComboRoutingParams?: Record<string, string>;
  whatIf?: boolean;
  transmit?: boolean;
  overridePercentageConstraints?: boolean;
  openClose?: string;
  origin?: number;
  shortSaleSlot?: number;
  designatedLocation?: string;
  exemptCode?: number;
  deltaNeutralSettlingFirm?: string;
  deltaNeutralClearingAccount?: string;
  deltaNeutralClearingIntent?: string;
  discretionaryAmt?: number;
  optOutSmartRouting?: boolean;
  startingPrice?: number;
  stockRefPrice?: number;
  delta?: number;
  stockRangeLower?: number;
  stockRangeUpper?: number;
  notHeld?: boolean;
  orderMiscOptions?: Record<string, string>;
  solicited?: boolean;
  randomizeSize?: boolean;
  randomizePrice?: boolean;
  referenceContractId?: number;
  peggedChangeAmount?: number;
  isPeggedChangeAmountDecrease?: boolean;
  referenceChangeAmount?: number;
  referenceExchangeId?: string;
  adjustedOrderType?: string;
  triggerPrice?: number;
  adjustedStopPrice?: number;
  adjustedStopLimitPrice?: number;
  adjustedTrailingAmount?: number;
  adjustableTrailingUnit?: number;
  lmtPriceOffset?: number;
  conditions?: POrderCondition[];
  conditionsCancelOrder?: boolean;
  conditionsIgnoreRth?: boolean;
  modelCode?: string;
  extOperator?: string;
  softDollarTier?: PSoftDollarTier;
  cashQty?: number;
  mifid2DecisionMaker?: string;
  mifid2DecisionAlgo?: string;
  mifid2ExecutionTrader?: string;
  mifid2ExecutionAlgo?: string;
  dontUseAutoPriceForHedge?: boolean;
  isOmsContainer?: boolean;
  discretionaryUpToLimitPrice?: boolean;
  autoCancelDate?: string;
  filledQuantity?: string;
  refFuturesConId?: number;
  autoCancelParent?: boolean;
  shareholder?: string;
  imbalanceOnly?: boolean;
  routeMarketableToBbo?: number;
  parentPermId?: number;
  usePriceMgmtAlgo?: number;
  duration?: number;
  postToAts?: number;
  advancedErrorOverride?: string;
  manualOrderTime?: string;
  minTradeQty?: number;
  minCompeteSize?: number;
  competeAgainstBestOffset?: number;
  midOffsetAtWhole?: number;
  midOffsetAtHalf?: number;
  customerAccount?: string;
  professionalCustomer?: boolean;
  bondAccruedInterest?: string;
  includeOvernight?: boolean;
  manualOrderIndicator?: number;
  submitter?: string;
  deactivate?: boolean;
  postOnly?: boolean;
  allowPreOpen?: boolean;
  ignoreOpenAuction?: boolean;
  seekPriceImprovement?: number;
  whatIfType?: number;
  hedgeMaxSize?: number;
  conditionsIncludeOvernight?: boolean;
  includeEarly?: boolean;
  conditionsIncludeEarly?: boolean;
}
export interface POrderAllocation {
  account?: string;
  position?: string;
  positionDesired?: string;
  positionAfter?: string;
  desiredAllocQty?: string;
  allowedAllocQty?: string;
  isMonetary?: boolean;
}
export interface POrderBound {
  permId?: number;
  clientId?: number;
  orderId?: number;
}
export interface POrderCancel {
  manualOrderCancelTime?: string;
  extOperator?: string;
  manualOrderIndicator?: number;
}
export interface POrderCondition {
  type?: number;
  isConjunctionConnection?: boolean;
  isMore?: boolean;
  conId?: number;
  exchange?: string;
  symbol?: string;
  secType?: string;
  percent?: number;
  changePercent?: number;
  price?: number;
  triggerMethod?: number;
  time?: string;
  volume?: number;
}
export interface POrderState {
  status?: string;
  initMarginBefore?: number;
  maintMarginBefore?: number;
  equityWithLoanBefore?: number;
  initMarginChange?: number;
  maintMarginChange?: number;
  equityWithLoanChange?: number;
  initMarginAfter?: number;
  maintMarginAfter?: number;
  equityWithLoanAfter?: number;
  commissionAndFees?: number;
  minCommissionAndFees?: number;
  maxCommissionAndFees?: number;
  commissionAndFeesCurrency?: string;
  marginCurrency?: string;
  initMarginBeforeOutsideRTH?: number;
  maintMarginBeforeOutsideRTH?: number;
  equityWithLoanBeforeOutsideRTH?: number;
  initMarginChangeOutsideRTH?: number;
  maintMarginChangeOutsideRTH?: number;
  equityWithLoanChangeOutsideRTH?: number;
  initMarginAfterOutsideRTH?: number;
  maintMarginAfterOutsideRTH?: number;
  equityWithLoanAfterOutsideRTH?: number;
  suggestedSize?: string;
  rejectReason?: string;
  orderAllocations?: POrderAllocation[];
  warningText?: string;
  completedTime?: string;
  completedStatus?: string;
  averagePrice?: number;
  submittedQuantity?: string;
  currentPrice?: number;
  brokerToClientAssignedNumber?: string;
  exchangeToFund?: string;
  recentSubmitModifyTime?: string;
  submitTime?: string;
  routingStrategy?: string;
  assignedTo?: string;
  trailingKey?: string;
  crossType?: string;
  ticketOwnerSession?: string;
  scaleProgress?: number;
}
export interface POrderStatus {
  orderId?: number;
  status?: string;
  filled?: string;
  remaining?: string;
  avgFillPrice?: number;
  permId?: number;
  parentId?: number;
  lastFillPrice?: number;
  clientId?: number;
  whyHeld?: string;
  mktCapPrice?: number;
}
export interface PPlaceOrderRequest {
  orderId?: number;
  contract?: PContract;
  order?: POrder;
  attachedOrders?: PAttachedOrders;
}
export interface PPnL {
  reqId?: number;
  dailyPnL?: number;
  unrealizedPnL?: number;
  realizedPnL?: number;
}
export interface PPnLRequest {
  reqId?: number;
  account?: string;
  modelCode?: string;
}
export interface PPnLSingle {
  reqId?: number;
  position?: string;
  dailyPnL?: number;
  unrealizedPnL?: number;
  realizedPnL?: number;
  value?: number;
}
export interface PPnLSingleRequest {
  reqId?: number;
  account?: string;
  modelCode?: string;
  conId?: number;
}
export interface PPortfolioValue {
  contract?: PContract;
  position?: string;
  marketPrice?: number;
  marketValue?: number;
  averageCost?: number;
  unrealizedPNL?: number;
  realizedPNL?: number;
  accountName?: string;
}
export interface PPosition {
  account?: string;
  contract?: PContract;
  position?: string;
  avgCost?: number;
}
export interface PPositionEnd {
}
export interface PPositionsRequest {
}
export interface PRerouteMarketDataRequest {
  reqId?: number;
  conId?: number;
  exchange?: string;
}
export interface PRerouteMarketDepthRequest {
  reqId?: number;
  conId?: number;
  exchange?: string;
}
export interface PScannerData {
  reqId?: number;
  scannerDataElement?: PScannerDataElement[];
}
export interface PScannerDataElement {
  rank?: number;
  contract?: PContract;
  marketName?: string;
  distance?: string;
  benchmark?: string;
  projection?: string;
  comboKey?: string;
}
export interface PScannerSubscription {
  numberOfRows?: number;
  instrument?: string;
  locationCode?: string;
  scanCode?: string;
  abovePrice?: number;
  belowPrice?: number;
  aboveVolume?: number;
  marketCapAbove?: number;
  marketCapBelow?: number;
  moodyRatingAbove?: string;
  moodyRatingBelow?: string;
  spRatingAbove?: string;
  spRatingBelow?: string;
  maturityDateAbove?: string;
  maturityDateBelow?: string;
  couponRateAbove?: number;
  couponRateBelow?: number;
  excludeConvertible?: boolean;
  averageOptionVolumeAbove?: number;
  scannerSettingPairs?: string;
  stockTypeFilter?: string;
  scannerSubscriptionFilterOptions?: Record<string, string>;
  scannerSubscriptionOptions?: Record<string, string>;
}
export interface PScannerSubscriptionRequest {
  reqId?: number;
  scannerSubscription?: PScannerSubscription;
}
export interface PSecDefOptParameter {
  reqId?: number;
  exchange?: string;
  underlyingConId?: number;
  tradingClass?: string;
  multiplier?: string;
  expirations?: string[];
  strikes?: number[];
}
export interface PSecDefOptParameterEnd {
  reqId?: number;
}
export interface PSecDefOptParamsRequest {
  reqId?: number;
  underlyingSymbol?: string;
  futFopExchange?: string;
  underlyingSecType?: string;
  underlyingConId?: number;
}
export interface PSmartComponent {
  bitNumber?: number;
  exchange?: string;
  exchangeLetter?: string;
}
export interface PSmartComponents {
  reqId?: number;
  smartComponents?: PSmartComponent[];
}
export interface PSoftDollarTier {
  name?: string;
  value?: string;
  displayName?: string;
}
export interface PStartApiRequest {
  clientId?: number;
  optionalCapabilities?: string;
}
export interface PSymbolSamples {
  reqId?: number;
  contractDescriptions?: PContractDescription[];
}
export interface PTickGeneric {
  reqId?: number;
  tickType?: number;
  value?: number;
}
export interface PTickOptionComputation {
  reqId?: number;
  tickType?: number;
  tickAttrib?: number;
  impliedVol?: number;
  delta?: number;
  optPrice?: number;
  pvDividend?: number;
  gamma?: number;
  vega?: number;
  theta?: number;
  undPrice?: number;
}
export interface PTickPrice {
  reqId?: number;
  tickType?: number;
  price?: number;
  size?: string;
  attrMask?: number;
}
export interface PTickReqParams {
  reqId?: number;
  minTick?: string;
  bboExchange?: string;
  snapshotPermissions?: number;
  lastPricePrecision?: string;
  lastSizePrecision?: string;
}
export interface PTickSize {
  reqId?: number;
  tickType?: number;
  size?: string;
}
export interface PTickSnapshotEnd {
  reqId?: number;
}
export interface PTickString {
  reqId?: number;
  tickType?: number;
  value?: string;
}
export interface PWshEventData {
  reqId?: number;
  dataJson?: string;
}
export interface PWshEventDataRequest {
  reqId?: number;
  conId?: number;
  filter?: string;
  fillWatchlist?: boolean;
  fillPortfolio?: boolean;
  fillCompetitors?: boolean;
  startDate?: string;
  endDate?: string;
  totalLimit?: number;
}
export interface PWshMetaData {
  reqId?: number;
  dataJson?: string;
}
export interface PWshMetaDataRequest {
  reqId?: number;
}

export const MESSAGES = {
  AccountDataEnd: [[1, 'accountName', 's']],
  AccountDataRequest: [[1, 'subscribe', 'b'], [2, 'acctCode', 's']],
  AccountSummary: [[1, 'reqId', 'i'], [2, 'account', 's'], [3, 'tag', 's'], [4, 'value', 's'], [5, 'currency', 's']],
  AccountSummaryEnd: [[1, 'reqId', 'i']],
  AccountSummaryRequest: [[1, 'reqId', 'i'], [2, 'group', 's'], [3, 'tags', 's']],
  AccountUpdateTime: [[1, 'timeStamp', 's']],
  AccountValue: [[1, 'key', 's'], [2, 'value', 's'], [3, 'currency', 's'], [4, 'accountName', 's']],
  AllOpenOrdersRequest: [],
  AttachedOrders: [[1, 'slOrderId', 'i'], [2, 'slOrderType', 's'], [3, 'ptOrderId', 'i'], [4, 'ptOrderType', 's']],
  AutoOpenOrdersRequest: [[1, 'autoBind', 'b']],
  CancelAccountSummary: [[1, 'reqId', 'i']],
  CancelHeadTimestamp: [[1, 'reqId', 'i']],
  CancelHistoricalData: [[1, 'reqId', 'i']],
  CancelMarketData: [[1, 'reqId', 'i']],
  CancelMarketDepth: [[1, 'reqId', 'i'], [2, 'isSmartDepth', 'b']],
  CancelOrderRequest: [[1, 'orderId', 'i'], [2, 'orderCancel', 'OrderCancel']],
  CancelPnL: [[1, 'reqId', 'i']],
  CancelPnLSingle: [[1, 'reqId', 'i']],
  CancelPositions: [],
  CancelScannerSubscription: [[1, 'reqId', 'i']],
  CancelWshEventData: [[1, 'reqId', 'i']],
  CancelWshMetaData: [[1, 'reqId', 'i']],
  ComboLeg: [[1, 'conId', 'i'], [2, 'ratio', 'i'], [3, 'action', 's'], [4, 'exchange', 's'], [5, 'openClose', 'i'], [6, 'shortSalesSlot', 'i'], [7, 'designatedLocation', 's'], [8, 'exemptCode', 'i'], [9, 'perLegPrice', 'd']],
  CommissionAndFeesReport: [[1, 'execId', 's'], [2, 'commissionAndFees', 'd'], [3, 'currency', 's'], [4, 'realizedPNL', 'd'], [5, 'bondYield', 'd'], [6, 'yieldRedemptionDate', 's']],
  CompletedOrder: [[1, 'contract', 'Contract'], [2, 'order', 'Order'], [3, 'orderState', 'OrderState']],
  CompletedOrdersEnd: [],
  CompletedOrdersRequest: [[1, 'apiOnly', 'b']],
  Contract: [[1, 'conId', 'i'], [2, 'symbol', 's'], [3, 'secType', 's'], [4, 'lastTradeDateOrContractMonth', 's'], [5, 'strike', 'd'], [6, 'right', 's'], [7, 'multiplier', 'd'], [8, 'exchange', 's'], [9, 'primaryExch', 's'], [10, 'currency', 's'], [11, 'localSymbol', 's'], [12, 'tradingClass', 's'], [13, 'secIdType', 's'], [14, 'secId', 's'], [15, 'description', 's'], [16, 'issuerId', 's'], [17, 'deltaNeutralContract', 'DeltaNeutralContract'], [18, 'includeExpired', 'b'], [19, 'comboLegsDescrip', 's'], [20, 'comboLegs', 'ComboLeg', true], [21, 'lastTradeDate', 's']],
  ContractData: [[1, 'reqId', 'i'], [2, 'contract', 'Contract'], [3, 'contractDetails', 'ContractDetails']],
  ContractDataEnd: [[1, 'reqId', 'i']],
  ContractDataRequest: [[1, 'reqId', 'i'], [2, 'contract', 'Contract']],
  ContractDescription: [[1, 'contract', 'Contract'], [2, 'derivativeSecTypes', 's', true]],
  ContractDetails: [[1, 'marketName', 's'], [2, 'minTick', 's'], [3, 'orderTypes', 's'], [4, 'validExchanges', 's'], [5, 'priceMagnifier', 'i'], [6, 'underConId', 'i'], [7, 'longName', 's'], [8, 'contractMonth', 's'], [9, 'industry', 's'], [10, 'category', 's'], [11, 'subcategory', 's'], [12, 'timeZoneId', 's'], [13, 'tradingHours', 's'], [14, 'liquidHours', 's'], [15, 'evRule', 's'], [16, 'evMultiplier', 'd'], [17, 'secIdList', 'M'], [18, 'aggGroup', 'i'], [19, 'underSymbol', 's'], [20, 'underSecType', 's'], [21, 'marketRuleIds', 's'], [22, 'realExpirationDate', 's'], [23, 'stockType', 's'], [24, 'minSize', 's'], [25, 'sizeIncrement', 's'], [26, 'suggestedSizeIncrement', 's'], [27, 'fundName', 's'], [28, 'fundFamily', 's'], [29, 'fundType', 's'], [30, 'fundFrontLoad', 's'], [31, 'fundBackLoad', 's'], [32, 'fundBackLoadTimeInterval', 's'], [33, 'fundManagementFee', 's'], [34, 'fundClosed', 'b'], [35, 'fundClosedForNewInvestors', 'b'], [36, 'fundClosedForNewMoney', 'b'], [37, 'fundNotifyAmount', 's'], [38, 'fundMinimumInitialPurchase', 's'], [39, 'fundMinimumSubsequentPurchase', 's'], [40, 'fundBlueSkyStates', 's'], [41, 'fundBlueSkyTerritories', 's'], [42, 'fundDistributionPolicyIndicator', 's'], [43, 'fundAssetType', 's'], [44, 'cusip', 's'], [45, 'issueDate', 's'], [46, 'ratings', 's'], [47, 'bondType', 's'], [48, 'coupon', 'd'], [49, 'couponType', 's'], [50, 'convertible', 'b'], [51, 'callable', 'b'], [52, 'puttable', 'b'], [53, 'descAppend', 's'], [54, 'nextOptionDate', 's'], [55, 'nextOptionType', 's'], [56, 'nextOptionPartial', 'b'], [57, 'bondNotes', 's'], [58, 'ineligibilityReasonList', 'IneligibilityReason', true], [59, 'eventContract1', 's'], [60, 'eventContractDescription1', 's'], [61, 'eventContractDescription2', 's'], [62, 'minAlgoSize', 's'], [63, 'lastPricePrecision', 's'], [64, 'lastSizePrecision', 's'], [65, 'settlementMethod', 's']],
  CurrentTime: [[1, 'currentTime', 'l']],
  CurrentTimeRequest: [],
  DeltaNeutralContract: [[1, 'conId', 'i'], [2, 'delta', 'd'], [3, 'price', 'd']],
  DepthMarketDataDescription: [[1, 'exchange', 's'], [2, 'secType', 's'], [3, 'listingExch', 's'], [4, 'serviceDataType', 's'], [5, 'aggGroup', 'i']],
  ErrorMessage: [[1, 'id', 'i'], [2, 'errorTime', 'l'], [3, 'errorCode', 'i'], [4, 'errorMsg', 's'], [5, 'advancedOrderRejectJson', 's']],
  Execution: [[1, 'orderId', 'i'], [2, 'execId', 's'], [3, 'time', 's'], [4, 'acctNumber', 's'], [5, 'exchange', 's'], [6, 'side', 's'], [7, 'shares', 's'], [8, 'price', 'd'], [9, 'permId', 'l'], [10, 'clientId', 'i'], [11, 'isLiquidation', 'b'], [12, 'cumQty', 's'], [13, 'avgPrice', 'd'], [14, 'orderRef', 's'], [15, 'evRule', 's'], [16, 'evMultiplier', 'd'], [17, 'modelCode', 's'], [18, 'lastLiquidity', 'i'], [19, 'isPriceRevisionPending', 'b'], [20, 'submitter', 's'], [21, 'optExerciseOrLapseType', 'i']],
  ExecutionDetails: [[1, 'reqId', 'i'], [2, 'contract', 'Contract'], [3, 'execution', 'Execution']],
  ExecutionDetailsEnd: [[1, 'reqId', 'i']],
  ExecutionFilter: [[1, 'clientId', 'i'], [2, 'acctCode', 's'], [3, 'time', 's'], [4, 'symbol', 's'], [5, 'secType', 's'], [6, 'exchange', 's'], [7, 'side', 's'], [8, 'lastNDays', 'i'], [9, 'specificDates', 'i', true]],
  ExecutionRequest: [[1, 'reqId', 'i'], [2, 'executionFilter', 'ExecutionFilter']],
  GlobalCancelRequest: [[1, 'orderCancel', 'OrderCancel']],
  HeadTimestamp: [[1, 'reqId', 'i'], [2, 'headTimestamp', 's']],
  HeadTimestampRequest: [[1, 'reqId', 'i'], [2, 'contract', 'Contract'], [3, 'useRTH', 'b'], [4, 'whatToShow', 's'], [5, 'formatDate', 'i']],
  HistoricalData: [[1, 'reqId', 'i'], [2, 'historicalDataBars', 'HistoricalDataBar', true]],
  HistoricalDataBar: [[1, 'date', 's'], [2, 'open', 'd'], [3, 'high', 'd'], [4, 'low', 'd'], [5, 'close', 'd'], [6, 'volume', 's'], [7, 'WAP', 's'], [8, 'barCount', 'i']],
  HistoricalDataEnd: [[1, 'reqId', 'i'], [2, 'startDateStr', 's'], [3, 'endDateStr', 's']],
  HistoricalDataRequest: [[1, 'reqId', 'i'], [2, 'contract', 'Contract'], [3, 'endDateTime', 's'], [4, 'barSizeSetting', 's'], [5, 'duration', 's'], [6, 'useRTH', 'b'], [7, 'whatToShow', 's'], [8, 'formatDate', 'i'], [9, 'keepUpToDate', 'b'], [10, 'chartOptions', 'M']],
  HistoricalDataUpdate: [[1, 'reqId', 'i'], [2, 'historicalDataBar', 'HistoricalDataBar']],
  HistoricalNews: [[1, 'reqId', 'i'], [2, 'time', 's'], [3, 'providerCode', 's'], [4, 'articleId', 's'], [5, 'headline', 's']],
  HistoricalNewsEnd: [[1, 'reqId', 'i'], [2, 'hasMore', 'b']],
  HistoricalNewsRequest: [[1, 'reqId', 'i'], [2, 'conId', 'i'], [3, 'providerCodes', 's'], [4, 'startDateTime', 's'], [5, 'endDateTime', 's'], [6, 'totalResults', 'i'], [7, 'historicalNewsOptions', 'M']],
  IdsRequest: [[1, 'numIds', 'i']],
  IneligibilityReason: [[1, 'id', 's'], [2, 'description', 's']],
  ManagedAccounts: [[1, 'accountsList', 's']],
  ManagedAccountsRequest: [],
  MarketDataRequest: [[1, 'reqId', 'i'], [2, 'contract', 'Contract'], [3, 'genericTickList', 's'], [4, 'snapshot', 'b'], [5, 'regulatorySnapshot', 'b'], [6, 'marketDataOptions', 'M']],
  MarketDataType: [[1, 'reqId', 'i'], [2, 'marketDataType', 'i']],
  MarketDataTypeRequest: [[1, 'marketDataType', 'i']],
  MarketDepth: [[1, 'reqId', 'i'], [2, 'marketDepthData', 'MarketDepthData']],
  MarketDepthData: [[1, 'position', 'i'], [2, 'operation', 'i'], [3, 'side', 'i'], [4, 'price', 'd'], [5, 'size', 's'], [6, 'marketMaker', 's'], [7, 'isSmartDepth', 'b']],
  MarketDepthExchanges: [[1, 'depthMarketDataDescriptions', 'DepthMarketDataDescription', true]],
  MarketDepthL2: [[1, 'reqId', 'i'], [2, 'marketDepthData', 'MarketDepthData']],
  MarketDepthRequest: [[1, 'reqId', 'i'], [2, 'contract', 'Contract'], [3, 'numRows', 'i'], [4, 'isSmartDepth', 'b'], [5, 'marketDepthOptions', 'M']],
  MatchingSymbolsRequest: [[1, 'reqId', 'i'], [2, 'pattern', 's']],
  NewsProvider: [[1, 'providerCode', 's'], [2, 'providerName', 's']],
  NewsProviders: [[1, 'newsProviders', 'NewsProvider', true]],
  NewsProvidersRequest: [],
  NextValidId: [[1, 'orderId', 'i']],
  OpenOrder: [[1, 'orderId', 'i'], [2, 'contract', 'Contract'], [3, 'order', 'Order'], [4, 'orderState', 'OrderState']],
  OpenOrdersEnd: [],
  OpenOrdersRequest: [],
  Order: [[1, 'clientId', 'i'], [2, 'orderId', 'i'], [3, 'permId', 'l'], [4, 'parentId', 'i'], [5, 'action', 's'], [6, 'totalQuantity', 's'], [7, 'displaySize', 'i'], [8, 'orderType', 's'], [9, 'lmtPrice', 'd'], [10, 'auxPrice', 'd'], [11, 'tif', 's'], [12, 'account', 's'], [13, 'settlingFirm', 's'], [14, 'clearingAccount', 's'], [15, 'clearingIntent', 's'], [16, 'allOrNone', 'b'], [17, 'blockOrder', 'b'], [18, 'hidden', 'b'], [19, 'outsideRth', 'b'], [20, 'sweepToFill', 'b'], [21, 'percentOffset', 'd'], [22, 'trailingPercent', 'd'], [23, 'trailStopPrice', 'd'], [24, 'minQty', 'i'], [25, 'goodAfterTime', 's'], [26, 'goodTillDate', 's'], [27, 'ocaGroup', 's'], [28, 'orderRef', 's'], [29, 'rule80A', 's'], [30, 'ocaType', 'i'], [31, 'triggerMethod', 'i'], [32, 'activeStartTime', 's'], [33, 'activeStopTime', 's'], [34, 'faGroup', 's'], [35, 'faMethod', 's'], [36, 'faPercentage', 's'], [37, 'volatility', 'd'], [38, 'volatilityType', 'i'], [39, 'continuousUpdate', 'b'], [40, 'referencePriceType', 'i'], [41, 'deltaNeutralOrderType', 's'], [42, 'deltaNeutralAuxPrice', 'd'], [43, 'deltaNeutralConId', 'i'], [44, 'deltaNeutralOpenClose', 's'], [45, 'deltaNeutralShortSale', 'b'], [46, 'deltaNeutralShortSaleSlot', 'i'], [47, 'deltaNeutralDesignatedLocation', 's'], [48, 'scaleInitLevelSize', 'i'], [49, 'scaleSubsLevelSize', 'i'], [50, 'scalePriceIncrement', 'd'], [51, 'scalePriceAdjustValue', 'd'], [52, 'scalePriceAdjustInterval', 'i'], [53, 'scaleProfitOffset', 'd'], [54, 'scaleAutoReset', 'b'], [55, 'scaleInitPosition', 'i'], [56, 'scaleInitFillQty', 'i'], [57, 'scaleRandomPercent', 'b'], [58, 'scaleTable', 's'], [59, 'hedgeType', 's'], [60, 'hedgeParam', 's'], [61, 'algoStrategy', 's'], [62, 'algoParams', 'M'], [63, 'algoId', 's'], [64, 'smartComboRoutingParams', 'M'], [65, 'whatIf', 'b'], [66, 'transmit', 'b'], [67, 'overridePercentageConstraints', 'b'], [68, 'openClose', 's'], [69, 'origin', 'i'], [70, 'shortSaleSlot', 'i'], [71, 'designatedLocation', 's'], [72, 'exemptCode', 'i'], [73, 'deltaNeutralSettlingFirm', 's'], [74, 'deltaNeutralClearingAccount', 's'], [75, 'deltaNeutralClearingIntent', 's'], [76, 'discretionaryAmt', 'd'], [77, 'optOutSmartRouting', 'b'], [78, 'startingPrice', 'd'], [79, 'stockRefPrice', 'd'], [80, 'delta', 'd'], [81, 'stockRangeLower', 'd'], [82, 'stockRangeUpper', 'd'], [83, 'notHeld', 'b'], [84, 'orderMiscOptions', 'M'], [85, 'solicited', 'b'], [86, 'randomizeSize', 'b'], [87, 'randomizePrice', 'b'], [88, 'referenceContractId', 'i'], [89, 'peggedChangeAmount', 'd'], [90, 'isPeggedChangeAmountDecrease', 'b'], [91, 'referenceChangeAmount', 'd'], [92, 'referenceExchangeId', 's'], [93, 'adjustedOrderType', 's'], [94, 'triggerPrice', 'd'], [95, 'adjustedStopPrice', 'd'], [96, 'adjustedStopLimitPrice', 'd'], [97, 'adjustedTrailingAmount', 'd'], [98, 'adjustableTrailingUnit', 'i'], [99, 'lmtPriceOffset', 'd'], [100, 'conditions', 'OrderCondition', true], [101, 'conditionsCancelOrder', 'b'], [102, 'conditionsIgnoreRth', 'b'], [103, 'modelCode', 's'], [104, 'extOperator', 's'], [105, 'softDollarTier', 'SoftDollarTier'], [106, 'cashQty', 'd'], [107, 'mifid2DecisionMaker', 's'], [108, 'mifid2DecisionAlgo', 's'], [109, 'mifid2ExecutionTrader', 's'], [110, 'mifid2ExecutionAlgo', 's'], [111, 'dontUseAutoPriceForHedge', 'b'], [112, 'isOmsContainer', 'b'], [113, 'discretionaryUpToLimitPrice', 'b'], [114, 'autoCancelDate', 's'], [115, 'filledQuantity', 's'], [116, 'refFuturesConId', 'i'], [117, 'autoCancelParent', 'b'], [118, 'shareholder', 's'], [119, 'imbalanceOnly', 'b'], [120, 'routeMarketableToBbo', 'i'], [121, 'parentPermId', 'l'], [122, 'usePriceMgmtAlgo', 'i'], [123, 'duration', 'i'], [124, 'postToAts', 'i'], [125, 'advancedErrorOverride', 's'], [126, 'manualOrderTime', 's'], [127, 'minTradeQty', 'i'], [128, 'minCompeteSize', 'i'], [129, 'competeAgainstBestOffset', 'd'], [130, 'midOffsetAtWhole', 'd'], [131, 'midOffsetAtHalf', 'd'], [132, 'customerAccount', 's'], [133, 'professionalCustomer', 'b'], [134, 'bondAccruedInterest', 's'], [135, 'includeOvernight', 'b'], [136, 'manualOrderIndicator', 'i'], [137, 'submitter', 's'], [138, 'deactivate', 'b'], [139, 'postOnly', 'b'], [140, 'allowPreOpen', 'b'], [141, 'ignoreOpenAuction', 'b'], [142, 'seekPriceImprovement', 'i'], [143, 'whatIfType', 'i'], [144, 'hedgeMaxSize', 'i'], [145, 'conditionsIncludeOvernight', 'b'], [146, 'includeEarly', 'b'], [147, 'conditionsIncludeEarly', 'b']],
  OrderAllocation: [[1, 'account', 's'], [2, 'position', 's'], [3, 'positionDesired', 's'], [4, 'positionAfter', 's'], [5, 'desiredAllocQty', 's'], [6, 'allowedAllocQty', 's'], [7, 'isMonetary', 'b']],
  OrderBound: [[1, 'permId', 'l'], [2, 'clientId', 'i'], [3, 'orderId', 'i']],
  OrderCancel: [[1, 'manualOrderCancelTime', 's'], [2, 'extOperator', 's'], [3, 'manualOrderIndicator', 'i']],
  OrderCondition: [[1, 'type', 'i'], [2, 'isConjunctionConnection', 'b'], [3, 'isMore', 'b'], [4, 'conId', 'i'], [5, 'exchange', 's'], [6, 'symbol', 's'], [7, 'secType', 's'], [8, 'percent', 'i'], [9, 'changePercent', 'd'], [10, 'price', 'd'], [11, 'triggerMethod', 'i'], [12, 'time', 's'], [13, 'volume', 'i']],
  OrderState: [[1, 'status', 's'], [2, 'initMarginBefore', 'd'], [3, 'maintMarginBefore', 'd'], [4, 'equityWithLoanBefore', 'd'], [5, 'initMarginChange', 'd'], [6, 'maintMarginChange', 'd'], [7, 'equityWithLoanChange', 'd'], [8, 'initMarginAfter', 'd'], [9, 'maintMarginAfter', 'd'], [10, 'equityWithLoanAfter', 'd'], [11, 'commissionAndFees', 'd'], [12, 'minCommissionAndFees', 'd'], [13, 'maxCommissionAndFees', 'd'], [14, 'commissionAndFeesCurrency', 's'], [15, 'marginCurrency', 's'], [16, 'initMarginBeforeOutsideRTH', 'd'], [17, 'maintMarginBeforeOutsideRTH', 'd'], [18, 'equityWithLoanBeforeOutsideRTH', 'd'], [19, 'initMarginChangeOutsideRTH', 'd'], [20, 'maintMarginChangeOutsideRTH', 'd'], [21, 'equityWithLoanChangeOutsideRTH', 'd'], [22, 'initMarginAfterOutsideRTH', 'd'], [23, 'maintMarginAfterOutsideRTH', 'd'], [24, 'equityWithLoanAfterOutsideRTH', 'd'], [25, 'suggestedSize', 's'], [26, 'rejectReason', 's'], [27, 'orderAllocations', 'OrderAllocation', true], [28, 'warningText', 's'], [29, 'completedTime', 's'], [30, 'completedStatus', 's'], [31, 'averagePrice', 'd'], [32, 'submittedQuantity', 's'], [33, 'currentPrice', 'd'], [34, 'brokerToClientAssignedNumber', 's'], [35, 'exchangeToFund', 's'], [36, 'recentSubmitModifyTime', 's'], [37, 'submitTime', 's'], [38, 'routingStrategy', 's'], [39, 'assignedTo', 's'], [40, 'trailingKey', 's'], [41, 'crossType', 's'], [42, 'ticketOwnerSession', 's'], [43, 'scaleProgress', 'i']],
  OrderStatus: [[1, 'orderId', 'i'], [2, 'status', 's'], [3, 'filled', 's'], [4, 'remaining', 's'], [5, 'avgFillPrice', 'd'], [6, 'permId', 'l'], [7, 'parentId', 'i'], [8, 'lastFillPrice', 'd'], [9, 'clientId', 'i'], [10, 'whyHeld', 's'], [11, 'mktCapPrice', 'd']],
  PlaceOrderRequest: [[1, 'orderId', 'i'], [2, 'contract', 'Contract'], [3, 'order', 'Order'], [4, 'attachedOrders', 'AttachedOrders']],
  PnL: [[1, 'reqId', 'i'], [2, 'dailyPnL', 'd'], [3, 'unrealizedPnL', 'd'], [4, 'realizedPnL', 'd']],
  PnLRequest: [[1, 'reqId', 'i'], [2, 'account', 's'], [3, 'modelCode', 's']],
  PnLSingle: [[1, 'reqId', 'i'], [2, 'position', 's'], [3, 'dailyPnL', 'd'], [4, 'unrealizedPnL', 'd'], [5, 'realizedPnL', 'd'], [6, 'value', 'd']],
  PnLSingleRequest: [[1, 'reqId', 'i'], [2, 'account', 's'], [3, 'modelCode', 's'], [4, 'conId', 'i']],
  PortfolioValue: [[1, 'contract', 'Contract'], [2, 'position', 's'], [3, 'marketPrice', 'd'], [4, 'marketValue', 'd'], [5, 'averageCost', 'd'], [6, 'unrealizedPNL', 'd'], [7, 'realizedPNL', 'd'], [8, 'accountName', 's']],
  Position: [[1, 'account', 's'], [2, 'contract', 'Contract'], [3, 'position', 's'], [4, 'avgCost', 'd']],
  PositionEnd: [],
  PositionsRequest: [],
  RerouteMarketDataRequest: [[1, 'reqId', 'i'], [2, 'conId', 'i'], [3, 'exchange', 's']],
  RerouteMarketDepthRequest: [[1, 'reqId', 'i'], [2, 'conId', 'i'], [3, 'exchange', 's']],
  ScannerData: [[1, 'reqId', 'i'], [2, 'scannerDataElement', 'ScannerDataElement', true]],
  ScannerDataElement: [[1, 'rank', 'i'], [2, 'contract', 'Contract'], [3, 'marketName', 's'], [4, 'distance', 's'], [5, 'benchmark', 's'], [6, 'projection', 's'], [7, 'comboKey', 's']],
  ScannerSubscription: [[1, 'numberOfRows', 'i'], [2, 'instrument', 's'], [3, 'locationCode', 's'], [4, 'scanCode', 's'], [5, 'abovePrice', 'd'], [6, 'belowPrice', 'd'], [7, 'aboveVolume', 'l'], [8, 'marketCapAbove', 'd'], [9, 'marketCapBelow', 'd'], [10, 'moodyRatingAbove', 's'], [11, 'moodyRatingBelow', 's'], [12, 'spRatingAbove', 's'], [13, 'spRatingBelow', 's'], [14, 'maturityDateAbove', 's'], [15, 'maturityDateBelow', 's'], [16, 'couponRateAbove', 'd'], [17, 'couponRateBelow', 'd'], [18, 'excludeConvertible', 'b'], [19, 'averageOptionVolumeAbove', 'l'], [20, 'scannerSettingPairs', 's'], [21, 'stockTypeFilter', 's'], [22, 'scannerSubscriptionFilterOptions', 'M'], [23, 'scannerSubscriptionOptions', 'M']],
  ScannerSubscriptionRequest: [[1, 'reqId', 'i'], [2, 'scannerSubscription', 'ScannerSubscription']],
  SecDefOptParameter: [[1, 'reqId', 'i'], [2, 'exchange', 's'], [3, 'underlyingConId', 'i'], [4, 'tradingClass', 's'], [5, 'multiplier', 's'], [6, 'expirations', 's', true], [7, 'strikes', 'd', true]],
  SecDefOptParameterEnd: [[1, 'reqId', 'i']],
  SecDefOptParamsRequest: [[1, 'reqId', 'i'], [2, 'underlyingSymbol', 's'], [3, 'futFopExchange', 's'], [4, 'underlyingSecType', 's'], [5, 'underlyingConId', 'i']],
  SmartComponent: [[1, 'bitNumber', 'i'], [2, 'exchange', 's'], [3, 'exchangeLetter', 's']],
  SmartComponents: [[1, 'reqId', 'i'], [2, 'smartComponents', 'SmartComponent', true]],
  SoftDollarTier: [[1, 'name', 's'], [2, 'value', 's'], [3, 'displayName', 's']],
  StartApiRequest: [[1, 'clientId', 'i'], [2, 'optionalCapabilities', 's']],
  SymbolSamples: [[1, 'reqId', 'i'], [2, 'contractDescriptions', 'ContractDescription', true]],
  TickGeneric: [[1, 'reqId', 'i'], [2, 'tickType', 'i'], [3, 'value', 'd']],
  TickOptionComputation: [[1, 'reqId', 'i'], [2, 'tickType', 'i'], [3, 'tickAttrib', 'i'], [4, 'impliedVol', 'd'], [5, 'delta', 'd'], [6, 'optPrice', 'd'], [7, 'pvDividend', 'd'], [8, 'gamma', 'd'], [9, 'vega', 'd'], [10, 'theta', 'd'], [11, 'undPrice', 'd']],
  TickPrice: [[1, 'reqId', 'i'], [2, 'tickType', 'i'], [3, 'price', 'd'], [4, 'size', 's'], [5, 'attrMask', 'i']],
  TickReqParams: [[1, 'reqId', 'i'], [2, 'minTick', 's'], [3, 'bboExchange', 's'], [4, 'snapshotPermissions', 'i'], [5, 'lastPricePrecision', 's'], [6, 'lastSizePrecision', 's']],
  TickSize: [[1, 'reqId', 'i'], [2, 'tickType', 'i'], [3, 'size', 's']],
  TickSnapshotEnd: [[1, 'reqId', 'i']],
  TickString: [[1, 'reqId', 'i'], [2, 'tickType', 'i'], [3, 'value', 's']],
  WshEventData: [[1, 'reqId', 'i'], [2, 'dataJson', 's']],
  WshEventDataRequest: [[1, 'reqId', 'i'], [2, 'conId', 'i'], [3, 'filter', 's'], [4, 'fillWatchlist', 'b'], [5, 'fillPortfolio', 'b'], [6, 'fillCompetitors', 'b'], [7, 'startDate', 's'], [8, 'endDate', 's'], [9, 'totalLimit', 'i']],
  WshMetaData: [[1, 'reqId', 'i'], [2, 'dataJson', 's']],
  WshMetaDataRequest: [[1, 'reqId', 'i']],
} as const satisfies Record<MessageName, readonly FieldDef[]>;

/** The interface of each message, by name. */
export interface MessageTypes {
  AccountDataEnd: PAccountDataEnd;
  AccountDataRequest: PAccountDataRequest;
  AccountSummary: PAccountSummary;
  AccountSummaryEnd: PAccountSummaryEnd;
  AccountSummaryRequest: PAccountSummaryRequest;
  AccountUpdateTime: PAccountUpdateTime;
  AccountValue: PAccountValue;
  AllOpenOrdersRequest: PAllOpenOrdersRequest;
  AttachedOrders: PAttachedOrders;
  AutoOpenOrdersRequest: PAutoOpenOrdersRequest;
  CancelAccountSummary: PCancelAccountSummary;
  CancelHeadTimestamp: PCancelHeadTimestamp;
  CancelHistoricalData: PCancelHistoricalData;
  CancelMarketData: PCancelMarketData;
  CancelMarketDepth: PCancelMarketDepth;
  CancelOrderRequest: PCancelOrderRequest;
  CancelPnL: PCancelPnL;
  CancelPnLSingle: PCancelPnLSingle;
  CancelPositions: PCancelPositions;
  CancelScannerSubscription: PCancelScannerSubscription;
  CancelWshEventData: PCancelWshEventData;
  CancelWshMetaData: PCancelWshMetaData;
  ComboLeg: PComboLeg;
  CommissionAndFeesReport: PCommissionAndFeesReport;
  CompletedOrder: PCompletedOrder;
  CompletedOrdersEnd: PCompletedOrdersEnd;
  CompletedOrdersRequest: PCompletedOrdersRequest;
  Contract: PContract;
  ContractData: PContractData;
  ContractDataEnd: PContractDataEnd;
  ContractDataRequest: PContractDataRequest;
  ContractDescription: PContractDescription;
  ContractDetails: PContractDetails;
  CurrentTime: PCurrentTime;
  CurrentTimeRequest: PCurrentTimeRequest;
  DeltaNeutralContract: PDeltaNeutralContract;
  DepthMarketDataDescription: PDepthMarketDataDescription;
  ErrorMessage: PErrorMessage;
  Execution: PExecution;
  ExecutionDetails: PExecutionDetails;
  ExecutionDetailsEnd: PExecutionDetailsEnd;
  ExecutionFilter: PExecutionFilter;
  ExecutionRequest: PExecutionRequest;
  GlobalCancelRequest: PGlobalCancelRequest;
  HeadTimestamp: PHeadTimestamp;
  HeadTimestampRequest: PHeadTimestampRequest;
  HistoricalData: PHistoricalData;
  HistoricalDataBar: PHistoricalDataBar;
  HistoricalDataEnd: PHistoricalDataEnd;
  HistoricalDataRequest: PHistoricalDataRequest;
  HistoricalDataUpdate: PHistoricalDataUpdate;
  HistoricalNews: PHistoricalNews;
  HistoricalNewsEnd: PHistoricalNewsEnd;
  HistoricalNewsRequest: PHistoricalNewsRequest;
  IdsRequest: PIdsRequest;
  IneligibilityReason: PIneligibilityReason;
  ManagedAccounts: PManagedAccounts;
  ManagedAccountsRequest: PManagedAccountsRequest;
  MarketDataRequest: PMarketDataRequest;
  MarketDataType: PMarketDataType;
  MarketDataTypeRequest: PMarketDataTypeRequest;
  MarketDepth: PMarketDepth;
  MarketDepthData: PMarketDepthData;
  MarketDepthExchanges: PMarketDepthExchanges;
  MarketDepthL2: PMarketDepthL2;
  MarketDepthRequest: PMarketDepthRequest;
  MatchingSymbolsRequest: PMatchingSymbolsRequest;
  NewsProvider: PNewsProvider;
  NewsProviders: PNewsProviders;
  NewsProvidersRequest: PNewsProvidersRequest;
  NextValidId: PNextValidId;
  OpenOrder: POpenOrder;
  OpenOrdersEnd: POpenOrdersEnd;
  OpenOrdersRequest: POpenOrdersRequest;
  Order: POrder;
  OrderAllocation: POrderAllocation;
  OrderBound: POrderBound;
  OrderCancel: POrderCancel;
  OrderCondition: POrderCondition;
  OrderState: POrderState;
  OrderStatus: POrderStatus;
  PlaceOrderRequest: PPlaceOrderRequest;
  PnL: PPnL;
  PnLRequest: PPnLRequest;
  PnLSingle: PPnLSingle;
  PnLSingleRequest: PPnLSingleRequest;
  PortfolioValue: PPortfolioValue;
  Position: PPosition;
  PositionEnd: PPositionEnd;
  PositionsRequest: PPositionsRequest;
  RerouteMarketDataRequest: PRerouteMarketDataRequest;
  RerouteMarketDepthRequest: PRerouteMarketDepthRequest;
  ScannerData: PScannerData;
  ScannerDataElement: PScannerDataElement;
  ScannerSubscription: PScannerSubscription;
  ScannerSubscriptionRequest: PScannerSubscriptionRequest;
  SecDefOptParameter: PSecDefOptParameter;
  SecDefOptParameterEnd: PSecDefOptParameterEnd;
  SecDefOptParamsRequest: PSecDefOptParamsRequest;
  SmartComponent: PSmartComponent;
  SmartComponents: PSmartComponents;
  SoftDollarTier: PSoftDollarTier;
  StartApiRequest: PStartApiRequest;
  SymbolSamples: PSymbolSamples;
  TickGeneric: PTickGeneric;
  TickOptionComputation: PTickOptionComputation;
  TickPrice: PTickPrice;
  TickReqParams: PTickReqParams;
  TickSize: PTickSize;
  TickSnapshotEnd: PTickSnapshotEnd;
  TickString: PTickString;
  WshEventData: PWshEventData;
  WshEventDataRequest: PWshEventDataRequest;
  WshMetaData: PWshMetaData;
  WshMetaDataRequest: PWshMetaDataRequest;
}
