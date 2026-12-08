// IBApi: a dependency-free client for TWS / IB Gateway with the public surface of
// @stoqey/ib's IBApi for the requests and events Tape uses (same method names, parameter
// order, event names and listener arguments).
//
// Lifecycle (same order as @stoqey/ib):
//   connect() -> TCP connect -> handshake "API\0" + "v176..228" -> server version frame
//   -> START_API -> `connected` -> `server` (version, connection time)
//   -> managedAccounts / nextValidId / farm status (`info`) ...
// Requests made before nextValidId (or while disconnected) are held and flushed right after
// the next nextValidId event; afterwards they are sent at once. Those held when the socket
// closes, or made while it closes, are dropped: they never go out on the next socket, which may
// carry another login (a cancel would hit its order with that id). Every frame goes through the
// send queue (sendQueue.ts): at most 45 messages per second, spread evenly past a burst of 10
// (halved for 10 s after IB's error 100), orders before control before market data when frames
// wait, IB's pacing of symbol searches and historical data checked at write time (pacing.ts),
// and a cancel whose request has not been sent yet removes both. Socket errors are reported as
// `error` (code 502), a closed socket as `disconnected`.
//
// Server versions 201+ carry message ids as 4-byte integers, and from the version IB moved it
// (PROTOBUF_SINCE) each request goes out as protobuf (protoEncoder.ts); protobuf answers are
// decoded into the same events as text ones (protoDecoder.ts).
//
// Wire format follows the IB TWS API (EClient/EDecoder). Portions derived from @stoqey/ib (MIT, Copyright (c) the @stoqey/ib authors)

import { EventEmitter } from 'node:events';
import { TwsConnection } from './connection.ts';
import { decodeMessage, decodeServerVersion, type DecodedEvent } from './decoder.ts';
import * as encoder from './encoder.ts';
import type { Token } from './encoder.ts';
import { encodeOutFrame, isProtoFrame, outMsgId, parseInFrame, protoJson, splitFields, type OutFrame, type ProtoFrame } from './frames.ts';
import { decodeProtoMessage } from './protoDecoder.ts';
import * as proto from './protoEncoder.ts';
import { EventName } from './enums.ts';
import type { BarSizeSetting, MarketDataType, OrderStatus, WhatToShow } from './enums.ts';
import { ErrorCode, TwsEncodeError } from './errors.ts';
import { MAX_SERVER_VERSION, MIN_SERVER_VERSION, OUT_MSG_ID, usesBinaryMsgId, usesProtobuf } from './messageIds.ts';
import { pacesOf } from './pacing.ts';
import { BACKOFF_MS, laneOf, pairingOf, SendQueue, type QueueStats } from './sendQueue.ts';
import type { TickType } from './tickTypes.ts';
import type {
  CommissionReport,
  Contract,
  ContractDescription,
  ContractDetails,
  DepthMktDataDescription,
  Execution,
  ExecutionFilter,
  IBApiCreationOptions,
  NewsProvider,
  Order,
  OrderCancel,
  OrderState,
  ScannerSubscription,
  TagValue,
  WshEventData,
} from './types.ts';

/** Listener signatures of the events this client emits (argument order of @stoqey/ib). */
export interface IBApiEventMap {
  all: (event: string, args: unknown[]) => void;
  result: (event: string, args: unknown[]) => void;
  connected: () => void;
  disconnected: () => void;
  server: (serverVersion: number, serverConnectionTime: string) => void;
  error: (error: Error, code: number, reqId: number, advancedOrderReject?: unknown) => void;
  info: (message: string, code: number) => void;
  /** Every incoming frame (before it is decoded): its fields and its raw text. */
  received: (tokens: string[], raw: string) => void;
  /** Every outgoing frame (when written): its tokens and its text. */
  sent: (tokens: unknown[], raw: string) => void;
  /** Send queue diagnostics: at most once per second while frames wait, once more when drained. */
  queueStats: (stats: IBApiQueueStats) => void;
  accountDownloadEnd: (account: string) => void;
  accountSummary: (reqId: number, account: string, tag: string, value: string, currency: string) => void;
  accountSummaryEnd: (reqId: number) => void;
  bondContractDetails: (reqId: number, contractDetails: ContractDetails) => void;
  commissionReport: (commissionReport: CommissionReport) => void;
  completedOrder: (contract: Contract, order: Order, orderState: OrderState) => void;
  completedOrdersEnd: () => void;
  contractDetails: (reqId: number, contractDetails: ContractDetails) => void;
  contractDetailsEnd: (reqId: number) => void;
  currentTime: (time: number) => void;
  execDetails: (reqId: number, contract: Contract, execution: Execution) => void;
  execDetailsEnd: (reqId: number) => void;
  headTimestamp: (reqId: number, headTimestamp: string) => void;
  /** One bar; the data set ends with time = "finished-<start>-<end>" and -1 values. */
  historicalData: (
    reqId: number,
    time: string,
    open: number,
    high: number,
    low: number,
    close: number,
    volume: number,
    count: number | undefined,
    WAP: number,
    hasGaps: boolean | undefined,
  ) => void;
  historicalDataUpdate: (reqId: number, time: string, open: number, high: number, low: number, close: number, volume: number, count: number, WAP: number) => void;
  managedAccounts: (accountsList: string) => void;
  marketDataType: (reqId: number, marketDataType: number) => void;
  mktDepthExchanges: (depthMktDataDescriptions: DepthMktDataDescription[]) => void;
  nextValidId: (orderId: number) => void;
  openOrder: (orderId: number, contract: Contract, order: Order, orderState: OrderState) => void;
  openOrderEnd: () => void;
  orderBound: (permId: number, clientId: number, orderId: number) => void;
  orderStatus: (
    orderId: number,
    status: OrderStatus,
    filled: number,
    remaining: number,
    avgFillPrice: number,
    permId?: number,
    parentId?: number,
    lastFillPrice?: number,
    clientId?: number,
    whyHeld?: string,
    mktCapPrice?: number,
  ) => void;
  pnl: (reqId: number, dailyPnL: number, unrealizedPnL?: number, realizedPnL?: number) => void;
  pnlSingle: (reqId: number, pos: number, dailyPnL: number, unrealizedPnL: number | undefined, realizedPnL: number | undefined, value: number) => void;
  position: (account: string, contract: Contract, pos: number, avgCost?: number) => void;
  positionEnd: () => void;
  rerouteMktDataReq: (reqId: number, conId: number, exchange: string) => void;
  rerouteMktDepthReq: (reqId: number, conId: number, exchange: string) => void;
  securityDefinitionOptionParameter: (
    reqId: number,
    exchange: string,
    underlyingConId: number,
    tradingClass: string,
    multiplier: number,
    expirations: string[],
    strikes: number[],
  ) => void;
  securityDefinitionOptionParameterEnd: (reqId: number) => void;
  smartComponents: (reqId: number, theMap: Map<number, [string, string]>) => void;
  symbolSamples: (reqId: number, contractDescriptions: ContractDescription[]) => void;
  tickGeneric: (reqId: number, field: TickType, value: number) => void;
  tickOptionComputation: (
    reqId: number,
    field: TickType,
    tickAttrib: number | undefined,
    impliedVolatility?: number,
    delta?: number,
    optPrice?: number,
    pvDividend?: number,
    gamma?: number,
    vega?: number,
    theta?: number,
    undPrice?: number,
  ) => void;
  tickPrice: (reqId: number, field: TickType, value: number, attribs?: unknown) => void;
  tickReqParams: (reqId: number, minTick: number, bboExchange: string, snapshotPermissions: number) => void;
  tickSize: (reqId: number, field?: TickType, value?: number) => void;
  tickSnapshotEnd: (reqId: number) => void;
  tickString: (reqId: number, field: TickType, value: string) => void;
  updateAccountTime: (timestamp: string) => void;
  updateAccountValue: (key: string, value: string, currency: string, accountName: string) => void;
  updatePortfolio: (
    contract: Contract,
    position: number,
    marketPrice: number,
    marketValue: number,
    averageCost?: number,
    unrealizedPNL?: number,
    realizedPNL?: number,
    accountName?: string,
  ) => void;
  updateMktDepth: (reqId: number, position: number, operation: number, side: number, price: number, size: number) => void;
  /** Wall Street Horizon: the JSON of the meta data (event types, filters). */
  wshMetaData: (reqId: number, dataJson: string) => void;
  /** Wall Street Horizon: the JSON of the events. */
  wshEventData: (reqId: number, dataJson: string) => void;
  /** The login's API news providers (the answer to reqNewsProviders, which has no request id). */
  newsProviders: (newsProviders: NewsProvider[]) => void;
  /** One headline of reqHistoricalNews (newest first); `time` as IB writes it, "2026-10-14 13:30:00.0". */
  historicalNews: (reqId: number, time: string, providerCode: string, articleId: string, headline: string) => void;
  /** The headlines of reqHistoricalNews are complete; `hasMore`: IB has older ones than it sent. */
  historicalNewsEnd: (reqId: number, hasMore: boolean) => void;
  /** Market scanner: one row of a snapshot, in rank order (`contractDetails` holds the contract and its market name). */
  scannerData: (
    reqId: number,
    rank: number,
    contractDetails: ContractDetails,
    distance: string,
    benchmark: string,
    projection: string,
    legsStr?: string,
  ) => void;
  /** Market scanner: the rows of this snapshot are complete; IB keeps the subscription open until it is cancelled. */
  scannerDataEnd: (reqId: number) => void;
  updateMktDepthL2: (
    reqId: number,
    position: number,
    marketMaker: string,
    operation: number,
    side: number,
    price: number,
    size: number,
    isSmartDepth?: boolean,
  ) => void;
}

/** Send queue diagnostics of the client. */
export interface IBApiQueueStats extends QueueStats {
  /** Requests waiting for nextValidId (not encoded yet). */
  held: number;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyListener = (...args: any[]) => void;

/** Encodes a request for the connected server version. */
type Encode = (serverVersion: number) => OutFrame;

interface PendingRequest {
  encode: Encode;
  /** Request id that pairs a subscription with its cancel (elision of unsent pairs). */
  reqId: number | undefined;
}

const Status = { Disconnected: 0, Disconnecting: 1, Connecting: 2, Connected: 3 } as const;
type Status = (typeof Status)[keyof typeof Status];

/** Events not repeated as `result` (same list as @stoqey/ib). */
const NO_RESULT_EVENTS: ReadonlySet<string> = new Set([
  EventName.connected,
  EventName.disconnected,
  EventName.error,
  EventName.received,
  EventName.sent,
  EventName.server,
]);

const DEFAULT_ORDER_CANCEL: OrderCancel = { manualOrderCancelTime: undefined, extOperator: '', manualOrderIndicator: undefined };

/** IB's "Max rate of messages per second has been exceeded". */
const MAX_RATE_EXCEEDED = 100;

const isRateExceeded = (event: DecodedEvent): boolean =>
  (event.name === EventName.error || event.name === EventName.info) && event.args[1] === MAX_RATE_EXCEEDED;

/** Rethrows outside the current call stack (the stream keeps being processed). */
const rethrowLater = (err: unknown): void =>
  queueMicrotask(() => {
    throw err;
  });

export class IBApi extends EventEmitter {
  private readonly host: string;
  private readonly port: number;
  private clientId: number;
  private conn: TwsConnection | null = null;
  private status: Status = Status.Disconnected;
  private awaitingServerVersion = false;
  private _serverVersion = 0;
  private _serverConnectionTime = '';
  /** Requests flow (set by nextValidId, cleared by connect / disconnect / close). */
  private ready = false;
  /** Requests waiting for the next nextValidId, encoded when sent. */
  private readonly held: PendingRequest[] = [];
  /** Outgoing frames of every connection (window, backoff and counters span reconnects). */
  private readonly queue: SendQueue<OutFrame>;
  /** Highest server version offered in the handshake. */
  private readonly maxServerVersion: number;

  constructor(options: IBApiCreationOptions = {}) {
    super();
    this.setMaxListeners(0);
    this.host = options.host ?? '127.0.0.1';
    this.port = options.port ?? 7496;
    this.clientId = options.clientId !== undefined ? Math.floor(options.clientId) : 0;
    this.maxServerVersion = Math.max(MIN_SERVER_VERSION, Math.min(MAX_SERVER_VERSION, Math.floor(options.maxServerVersion ?? MAX_SERVER_VERSION)));
    this.queue = new SendQueue<OutFrame>({
      maxPerSecond: options.maxReqPerSec,
      write: (frame) => this.conn?.write(encodeOutFrame(frame, usesBinaryMsgId(this._serverVersion))) ?? false,
      onStats: (stats) => this.emit('queueStats', { ...stats, held: this.held.length }),
    });
  }

  /** Server version of the current (or last) connection, 0 before the first handshake. */
  get serverVersion(): number {
    return this._serverVersion;
  }

  /** Connection time reported by the server in the handshake. */
  get serverConnectionTime(): string {
    return this._serverConnectionTime;
  }

  /** True once the server version is known, until the socket closes. */
  get isConnected(): boolean {
    return this.status === Status.Connected;
  }

  /** Send queue diagnostics (frames waiting per lane, rate, elided pairs, backoff). */
  getQueueStats(): IBApiQueueStats {
    return { ...this.queue.stats(), held: this.held.length };
  }

  // ---------------------------------------------------------------------------
  // Events

  override on<E extends keyof IBApiEventMap>(event: E, listener: IBApiEventMap[E]): this;
  override on(event: string | symbol, listener: AnyListener): this;
  override on(event: string | symbol, listener: AnyListener): this {
    return super.on(event, listener);
  }

  override once<E extends keyof IBApiEventMap>(event: E, listener: IBApiEventMap[E]): this;
  override once(event: string | symbol, listener: AnyListener): this;
  override once(event: string | symbol, listener: AnyListener): this {
    return super.once(event, listener);
  }

  override off<E extends keyof IBApiEventMap>(event: E, listener: IBApiEventMap[E]): this;
  override off(event: string | symbol, listener: AnyListener): this;
  override off(event: string | symbol, listener: AnyListener): this {
    return super.off(event, listener);
  }

  /** Like eventemitter3 (used by @stoqey/ib), an `error` without listeners is ignored instead of thrown. */
  override emit(event: string | symbol, ...args: unknown[]): boolean {
    if (event === EventName.error && this.listenerCount(EventName.error) === 0) return false;
    return super.emit(event, ...args);
  }

  /** Emits an event plus `result` / `all` (as @stoqey/ib's controller does). */
  private dispatch(name: string, args: unknown[]): void {
    this.emit(name, ...args);
    if (!NO_RESULT_EVENTS.has(name)) this.emit(EventName.result, name, args);
    this.emit(EventName.all, name, args);
    if (name === EventName.nextValidId) this.resume();
  }

  /** Dispatches without letting a listener exception break frame processing. */
  private safeDispatch(name: string, args: unknown[]): void {
    try {
      this.dispatch(name, args);
    } catch (err) {
      rethrowLater(err);
    }
  }

  private emitError(message: string, code: number, reqId: number = ErrorCode.NO_VALID_ID, advancedOrderReject?: unknown): void {
    this.dispatch(EventName.error, [new Error(message), code, reqId, advancedOrderReject]);
  }

  private emitInfo(message: string, code: number): void {
    this.dispatch(EventName.info, [message, code]);
  }

  // ---------------------------------------------------------------------------
  // Connection

  /**
   * Connects to TWS / IB Gateway. `clientId` defaults to the constructor option (or 0).
   * Ignored while connecting; reports info 501 when already connected.
   */
  connect(clientId?: number): this {
    if (this.status === Status.Connected) {
      this.emitInfo('Cannot connect if already connected.', ErrorCode.ALREADY_CONNECTED);
      return this;
    }
    if (this.status === Status.Connecting) return this;
    // A previous socket still closing: finish it first so its close cannot hit the new one.
    if (this.conn) this.conn.closeNow();

    if (clientId !== undefined) this.clientId = Math.floor(clientId);
    this.status = Status.Connecting;
    this.ready = false;
    this.awaitingServerVersion = true;

    const conn: TwsConnection = new TwsConnection({
      host: this.host,
      port: this.port,
      events: {
        open: () => {
          if (this.conn === conn && conn.sendHandshake(`v${MIN_SERVER_VERSION}..${this.maxServerVersion}`)) this.queue.record();
        },
        frame: (payload) => this.conn === conn && this.onFrame(conn, payload),
        sent: (tokens, text) => this.conn === conn && this.dispatch(EventName.sent, [tokens, text]),
        error: (err) => this.conn === conn && this.emitError(err.message, ErrorCode.CONNECT_FAIL),
        close: () => this.conn === conn && this.onClose(),
      },
    });
    this.conn = conn;
    try {
      conn.open();
    } catch (err) {
      // e.g. an invalid port: no socket was created, so no close event will follow
      this.conn = null;
      this.status = Status.Disconnected;
      throw err;
    }
    return this;
  }

  /** Closes the connection; `disconnected` follows. Reports info 504 when not connected. */
  disconnect(): this {
    if (this.status >= Status.Connecting && this.conn) {
      this.status = Status.Disconnecting;
      this.ready = false;
      this.queue.clear();
      // A request held for this socket never goes out on the next one (another login, maybe).
      this.held.length = 0;
      this.conn.close();
    } else {
      this.emitInfo('Cannot disconnect if already disconnected.', ErrorCode.NOT_CONNECTED);
    }
    return this;
  }

  private onClose(): void {
    this.conn = null;
    this.ready = false;
    this.queue.clear();
    // Including those made while it closed (see disconnect); requests made from now on wait for the next session.
    this.held.length = 0;
    this.awaitingServerVersion = false;
    const was = this.status;
    this.status = Status.Disconnected;
    if (was !== Status.Disconnected) this.safeDispatch(EventName.disconnected, []);
  }

  private onFrame(conn: TwsConnection, payload: Buffer): void {
    if (this.awaitingServerVersion) {
      const text = payload.toString('utf8');
      const fields = splitFields(text);
      this.safeDispatch(EventName.received, [fields.slice(), text]);
      if (this.conn !== conn) return; // a listener disconnected
      this.onServerVersion(conn, fields);
      return;
    }
    const frame = parseInFrame(payload, usesBinaryMsgId(this._serverVersion));
    let events: DecodedEvent[];
    if (frame.proto) {
      const decoded = decodeProtoMessage(frame.msgId, frame.proto, this._serverVersion);
      const fields = [frame.fields[0], protoJson(decoded.message)];
      this.safeDispatch(EventName.received, [fields, fields.join('\0') + '\0']);
      events = decoded.events;
    } else {
      this.safeDispatch(EventName.received, [frame.fields.slice(), frame.fields.join('\0') + '\0']);
      events = decodeMessage(frame.fields, this._serverVersion);
    }
    if (this.conn !== conn) return; // a listener disconnected
    for (const event of events) {
      if (isRateExceeded(event)) this.onRateExceeded();
      this.safeDispatch(event.name, event.args);
    }
  }

  /** IB rejected a message for exceeding its rate: send at half the rate for a while. */
  private onRateExceeded(): void {
    if (!this.queue.backoff()) return;
    const { maxPerSecond } = this.queue.stats();
    console.warn(`[tws] error ${MAX_RATE_EXCEEDED} (message rate exceeded): sending at most ${maxPerSecond} messages/s for ${BACKOFF_MS / 1000} s`);
  }

  private onServerVersion(conn: TwsConnection, fields: string[]): void {
    this.awaitingServerVersion = false;
    const { serverVersion, connTime } = decodeServerVersion(fields);
    this.status = Status.Connected;
    this._serverVersion = serverVersion;
    this._serverConnectionTime = connTime;
    if (!Number.isFinite(serverVersion) || serverVersion > this.maxServerVersion) {
      this.disconnect();
      this.safe(() => this.emitError(`Unsupported Version ${fields[0] ?? ''}`, ErrorCode.UNSUPPORTED_VERSION));
      return;
    }
    if (serverVersion < MIN_SERVER_VERSION) {
      this.disconnect();
      this.safe(() =>
        this.emitError(
          `The TWS is out of date and must be upgraded: server version ${serverVersion} is older than the minimum supported version ${MIN_SERVER_VERSION}.`,
          ErrorCode.UPDATE_TWS,
        ),
      );
      return;
    }
    // START_API goes ahead of everything (the queue is empty until nextValidId) and counts.
    const start = usesProtobuf(serverVersion, OUT_MSG_ID.START_API) ? proto.startApi(this.clientId, '') : encoder.startApi(serverVersion, this.clientId, '');
    if (conn.write(encodeOutFrame(start, usesBinaryMsgId(serverVersion)))) this.queue.record();
    this.safeDispatch(EventName.connected, []);
    this.safeDispatch(EventName.server, [serverVersion, connTime]);
  }

  private safe(fn: () => void): void {
    try {
      fn();
    } catch (err) {
      rethrowLater(err);
    }
  }

  // ---------------------------------------------------------------------------
  // Request queue

  /**
   * Queues a request when the session is ready, otherwise holds it until the next
   * nextValidId. `reqId` pairs a subscription with its cancel. Encoding problems become
   * `error` events.
   */
  private request(encode: Encode, reqId?: number): this {
    const req: PendingRequest = { encode, reqId };
    if (this.ready && this.held.length === 0) this.run(req, true);
    else this.held.push(req);
    return this;
  }

  /** A request in its text form below the version IB moved it to protobuf, as protobuf from there on. */
  private send(msgId: number, text: (sv: number) => Token[], protobuf: (sv: number) => ProtoFrame, reqId?: number): this {
    return this.request((sv) => (usesProtobuf(sv, msgId) ? protobuf(sv) : text(sv)), reqId);
  }

  private run(req: PendingRequest, immediate: boolean): void {
    let frame: OutFrame;
    try {
      frame = req.encode(this._serverVersion);
      if (!isProtoFrame(frame)) encoder.checkFieldText(this._serverVersion, frame, req.reqId);
    } catch (err) {
      if (err instanceof TwsEncodeError) {
        this.safe(() => this.emitError(err.message, err.code, err.reqId));
        return;
      }
      // Invalid arguments: thrown to the caller, or reported when the request was held.
      if (immediate) throw err;
      this.safe(() => this.emitError(`Could not encode a request: ${err instanceof Error ? err.message : String(err)}`, ErrorCode.FAIL_SEND));
      return;
    }
    const msgId = outMsgId(frame);
    this.queue.push(frame, laneOf(msgId), pairingOf(msgId, req.reqId), pacesOf(frame));
  }

  /** Sends the held requests (after nextValidId) as one batch: by lane, unsent pairs elided. */
  private resume(): void {
    this.ready = true;
    this.queue.cork();
    try {
      while (this.ready && this.held.length > 0) {
        const req = this.held.shift() as PendingRequest;
        this.safe(() => this.run(req, false));
      }
    } finally {
      this.queue.uncork();
    }
  }

  // ---------------------------------------------------------------------------
  // Market data

  reqMktData(reqId: number, contract: Contract, genericTickList: string | null, snapshot: boolean, regulatorySnapshot: boolean): this {
    return this.send(
      OUT_MSG_ID.REQ_MKT_DATA,
      (sv) => encoder.reqMktData(sv, reqId, contract, genericTickList ?? '', snapshot, regulatorySnapshot),
      () => proto.reqMktData(reqId, contract, genericTickList ?? '', snapshot, regulatorySnapshot),
      reqId,
    );
  }

  cancelMktData(reqId: number): this {
    return this.send(
      OUT_MSG_ID.CANCEL_MKT_DATA,
      (sv) => encoder.cancelMktData(sv, reqId),
      () => proto.cancelMktData(reqId),
      reqId,
    );
  }

  /** 1 = live, 2 = frozen, 3 = delayed, 4 = delayed frozen. */
  reqMarketDataType(marketDataType: MarketDataType): this {
    return this.send(
      OUT_MSG_ID.REQ_MARKET_DATA_TYPE,
      (sv) => encoder.reqMarketDataType(sv, marketDataType),
      () => proto.reqMarketDataType(marketDataType),
    );
  }

  reqMktDepth(reqId: number, contract: Contract, numRows: number, isSmartDepth: boolean, mktDepthOptions?: TagValue[]): this {
    return this.send(
      OUT_MSG_ID.REQ_MKT_DEPTH,
      (sv) => encoder.reqMktDepth(sv, reqId, contract, numRows, isSmartDepth, mktDepthOptions),
      () => proto.reqMktDepth(reqId, contract, numRows, isSmartDepth, mktDepthOptions),
      reqId,
    );
  }

  cancelMktDepth(reqId: number, isSmartDepth: boolean): this {
    return this.send(
      OUT_MSG_ID.CANCEL_MKT_DEPTH,
      (sv) => encoder.cancelMktDepth(sv, reqId, isSmartDepth),
      () => proto.cancelMktDepth(reqId, isSmartDepth),
      reqId,
    );
  }

  // ---------------------------------------------------------------------------
  // Historical data

  reqHistoricalData(
    reqId: number,
    contract: Contract,
    endDateTime: string | undefined,
    durationStr: string,
    barSizeSetting: BarSizeSetting,
    whatToShow: WhatToShow,
    useRTH: number | boolean,
    formatDate: number,
    keepUpToDate: boolean,
  ): this {
    return this.send(
      OUT_MSG_ID.REQ_HISTORICAL_DATA,
      (sv) => encoder.reqHistoricalData(sv, reqId, contract, endDateTime, durationStr, barSizeSetting, whatToShow, useRTH, formatDate, keepUpToDate),
      () => proto.reqHistoricalData(reqId, contract, endDateTime, durationStr, barSizeSetting, whatToShow, useRTH, formatDate, keepUpToDate),
      reqId,
    );
  }

  cancelHistoricalData(reqId: number): this {
    return this.send(
      OUT_MSG_ID.CANCEL_HISTORICAL_DATA,
      (sv) => encoder.cancelHistoricalData(sv, reqId),
      () => proto.cancelHistoricalData(reqId),
      reqId,
    );
  }

  reqHeadTimestamp(reqId: number, contract: Contract, whatToShow: WhatToShow, useRTH: boolean, formatDate: number): this {
    return this.send(
      OUT_MSG_ID.REQ_HEAD_TIMESTAMP,
      (sv) => encoder.reqHeadTimestamp(sv, reqId, contract, whatToShow, useRTH, formatDate),
      () => proto.reqHeadTimestamp(reqId, contract, whatToShow, useRTH, formatDate),
      reqId,
    );
  }

  cancelHeadTimestamp(reqId: number): this {
    return this.send(
      OUT_MSG_ID.CANCEL_HEAD_TIMESTAMP,
      (sv) => encoder.cancelHeadTimestamp(sv, reqId),
      () => proto.cancelHeadTimestamp(reqId),
      reqId,
    );
  }

  // ---------------------------------------------------------------------------
  // Contracts

  reqContractDetails(reqId: number, contract: Contract): this {
    return this.send(
      OUT_MSG_ID.REQ_CONTRACT_DATA,
      (sv) => encoder.reqContractDetails(sv, reqId, contract),
      () => proto.reqContractDetails(reqId, contract),
    );
  }

  reqMatchingSymbols(reqId: number, pattern: string): this {
    return this.send(
      OUT_MSG_ID.REQ_MATCHING_SYMBOLS,
      (sv) => encoder.reqMatchingSymbols(sv, reqId, pattern),
      () => proto.reqMatchingSymbols(reqId, pattern),
    );
  }

  reqSecDefOptParams(reqId: number, underlyingSymbol: string, futFopExchange: string, underlyingSecType: string, underlyingConId: number): this {
    return this.send(
      OUT_MSG_ID.REQ_SEC_DEF_OPT_PARAMS,
      (sv) => encoder.reqSecDefOptParams(sv, reqId, underlyingSymbol, futFopExchange, underlyingSecType, underlyingConId),
      () => proto.reqSecDefOptParams(reqId, underlyingSymbol, futFopExchange, underlyingSecType, underlyingConId),
    );
  }

  // ---------------------------------------------------------------------------
  // Wall Street Horizon

  /** The event types and filters IB offers (wshMetaData); IB wants it before event data. */
  reqWshMetaData(reqId: number): this {
    return this.send(
      OUT_MSG_ID.REQ_WSH_META_DATA,
      (sv) => encoder.reqWshMetaData(sv, reqId),
      () => proto.reqWshMetaData(reqId),
      reqId,
    );
  }

  cancelWshMetaData(reqId: number): this {
    return this.send(
      OUT_MSG_ID.CANCEL_WSH_META_DATA,
      (sv) => encoder.cancelWshMetaData(sv, reqId),
      () => proto.cancelWshMetaData(reqId),
      reqId,
    );
  }

  reqWshEventData(reqId: number, data: WshEventData): this {
    return this.send(
      OUT_MSG_ID.REQ_WSH_EVENT_DATA,
      (sv) => encoder.reqWshEventData(sv, reqId, data),
      (sv) => proto.reqWshEventData(sv, reqId, data),
      reqId,
    );
  }

  cancelWshEventData(reqId: number): this {
    return this.send(
      OUT_MSG_ID.CANCEL_WSH_EVENT_DATA,
      (sv) => encoder.cancelWshEventData(sv, reqId),
      () => proto.cancelWshEventData(reqId),
      reqId,
    );
  }

  // ---------------------------------------------------------------------------
  // News

  /** The API news providers of the login (newsProviders; IB answers without a request id). */
  reqNewsProviders(): this {
    return this.send(
      OUT_MSG_ID.REQ_NEWS_PROVIDERS,
      (sv) => encoder.reqNewsProviders(sv),
      () => proto.reqNewsProviders(),
    );
  }

  /**
   * Headlines of one instrument (historicalNews per headline, newest first, then historicalNewsEnd).
   * `providerCodes` joined by "+"; start and end "yyyy-MM-dd HH:mm:ss.0", both empty for the latest;
   * at most `totalResults` (IB caps it at 300). IB has no cancel for it.
   */
  reqHistoricalNews(
    reqId: number,
    conId: number,
    providerCodes: string,
    startDateTime: string,
    endDateTime: string,
    totalResults: number,
    historicalNewsOptions: TagValue[] = [],
  ): this {
    return this.send(
      OUT_MSG_ID.REQ_HISTORICAL_NEWS,
      (sv) => encoder.reqHistoricalNews(sv, reqId, conId, providerCodes, startDateTime, endDateTime, totalResults, historicalNewsOptions),
      () => proto.reqHistoricalNews(reqId, conId, providerCodes, startDateTime, endDateTime, totalResults, historicalNewsOptions),
    );
  }

  // ---------------------------------------------------------------------------
  // Market scanner

  /**
   * A market scan: scannerData rows (at most 50), then scannerDataEnd, repeated while the
   * subscription is open. IB caps active API scans at 10: cancel each one when done.
   */
  reqScannerSubscription(
    reqId: number,
    subscription: ScannerSubscription,
    scannerSubscriptionOptions: TagValue[] = [],
    scannerSubscriptionFilterOptions: TagValue[] = [],
  ): this {
    return this.send(
      OUT_MSG_ID.REQ_SCANNER_SUBSCRIPTION,
      (sv) => encoder.reqScannerSubscription(sv, reqId, subscription, scannerSubscriptionOptions, scannerSubscriptionFilterOptions),
      () => proto.reqScannerSubscription(reqId, subscription, scannerSubscriptionOptions, scannerSubscriptionFilterOptions),
      reqId,
    );
  }

  cancelScannerSubscription(reqId: number): this {
    return this.send(
      OUT_MSG_ID.CANCEL_SCANNER_SUBSCRIPTION,
      (sv) => encoder.cancelScannerSubscription(sv, reqId),
      () => proto.cancelScannerSubscription(reqId),
      reqId,
    );
  }

  // ---------------------------------------------------------------------------
  // Orders

  placeOrder(id: number, contract: Contract, order: Order): this {
    return this.send(
      OUT_MSG_ID.PLACE_ORDER,
      (sv) => encoder.placeOrder(sv, id, contract, order),
      (sv) => proto.placeOrder(sv, id, contract, order),
    );
  }

  /** `orderCancelParam`: manual order cancel time, or the full set of cancel attributes. */
  cancelOrder(orderId: number, orderCancelParam?: string | OrderCancel): this {
    const orderCancel: OrderCancel =
      orderCancelParam == undefined
        ? { ...DEFAULT_ORDER_CANCEL }
        : typeof orderCancelParam === 'string'
          ? { ...DEFAULT_ORDER_CANCEL, manualOrderCancelTime: orderCancelParam }
          : orderCancelParam;
    return this.send(
      OUT_MSG_ID.CANCEL_ORDER,
      (sv) => encoder.cancelOrder(sv, orderId, orderCancel),
      () => proto.cancelOrder(orderId, orderCancel),
    );
  }

  reqGlobalCancel(orderCancel?: OrderCancel): this {
    const cancel = orderCancel || { ...DEFAULT_ORDER_CANCEL };
    return this.send(
      OUT_MSG_ID.REQ_GLOBAL_CANCEL,
      (sv) => encoder.reqGlobalCancel(sv, cancel),
      () => proto.reqGlobalCancel(cancel),
    );
  }

  reqOpenOrders(): this {
    return this.send(
      OUT_MSG_ID.REQ_OPEN_ORDERS,
      (sv) => encoder.reqOpenOrders(sv),
      () => proto.reqOpenOrders(),
    );
  }

  reqAllOpenOrders(): this {
    return this.send(
      OUT_MSG_ID.REQ_ALL_OPEN_ORDERS,
      (sv) => encoder.reqAllOpenOrders(sv),
      () => proto.reqAllOpenOrders(),
    );
  }

  reqAutoOpenOrders(bAutoBind: boolean): this {
    return this.send(
      OUT_MSG_ID.REQ_AUTO_OPEN_ORDERS,
      (sv) => encoder.reqAutoOpenOrders(sv, bAutoBind),
      () => proto.reqAutoOpenOrders(bAutoBind),
    );
  }

  reqCompletedOrders(apiOnly: boolean): this {
    return this.send(
      OUT_MSG_ID.REQ_COMPLETED_ORDERS,
      (sv) => encoder.reqCompletedOrders(sv, apiOnly),
      () => proto.reqCompletedOrders(apiOnly),
    );
  }

  reqIds(numIds = 0): this {
    return this.send(
      OUT_MSG_ID.REQ_IDS,
      (sv) => encoder.reqIds(sv, numIds),
      () => proto.reqIds(numIds),
    );
  }

  reqExecutions(reqId: number, filter: ExecutionFilter): this {
    return this.send(
      OUT_MSG_ID.REQ_EXECUTIONS,
      (sv) => encoder.reqExecutions(sv, reqId, filter),
      () => proto.reqExecutions(reqId, filter),
    );
  }

  // ---------------------------------------------------------------------------
  // Account and portfolio

  reqManagedAccts(): this {
    return this.send(
      OUT_MSG_ID.REQ_MANAGED_ACCTS,
      (sv) => encoder.reqManagedAccts(sv),
      () => proto.reqManagedAccts(),
    );
  }

  reqAccountUpdates(subscribe: boolean, acctCode?: string): this {
    return this.send(
      OUT_MSG_ID.REQ_ACCOUNT_DATA,
      (sv) => encoder.reqAccountUpdates(sv, subscribe, acctCode ?? ''),
      () => proto.reqAccountUpdates(subscribe, acctCode ?? ''),
    );
  }

  reqAccountSummary(reqId: number, group: string, tags: string): this {
    return this.send(
      OUT_MSG_ID.REQ_ACCOUNT_SUMMARY,
      (sv) => encoder.reqAccountSummary(sv, reqId, group, tags),
      () => proto.reqAccountSummary(reqId, group, tags),
      reqId,
    );
  }

  cancelAccountSummary(reqId: number): this {
    return this.send(
      OUT_MSG_ID.CANCEL_ACCOUNT_SUMMARY,
      (sv) => encoder.cancelAccountSummary(sv, reqId),
      () => proto.cancelAccountSummary(reqId),
      reqId,
    );
  }

  reqPositions(): this {
    return this.send(
      OUT_MSG_ID.REQ_POSITIONS,
      (sv) => encoder.reqPositions(sv),
      () => proto.reqPositions(),
    );
  }

  cancelPositions(): this {
    return this.send(
      OUT_MSG_ID.CANCEL_POSITIONS,
      (sv) => encoder.cancelPositions(sv),
      () => proto.cancelPositions(),
    );
  }

  reqPnL(reqId: number, account: string, modelCode?: string | null): this {
    return this.send(
      OUT_MSG_ID.REQ_PNL,
      (sv) => encoder.reqPnL(sv, reqId, account, modelCode ?? ''),
      () => proto.reqPnL(reqId, account, modelCode ?? ''),
      reqId,
    );
  }

  cancelPnL(reqId: number): this {
    return this.send(
      OUT_MSG_ID.CANCEL_PNL,
      (sv) => encoder.cancelPnL(sv, reqId),
      () => proto.cancelPnL(reqId),
      reqId,
    );
  }

  reqPnLSingle(reqId: number, account: string, modelCode: string | undefined | null, conId: number): this {
    return this.send(
      OUT_MSG_ID.REQ_PNL_SINGLE,
      (sv) => encoder.reqPnLSingle(sv, reqId, account, modelCode ?? '', conId),
      () => proto.reqPnLSingle(reqId, account, modelCode ?? '', conId),
      reqId,
    );
  }

  cancelPnLSingle(reqId: number): this {
    return this.send(
      OUT_MSG_ID.CANCEL_PNL_SINGLE,
      (sv) => encoder.cancelPnLSingle(sv, reqId),
      () => proto.cancelPnLSingle(reqId),
      reqId,
    );
  }

  // ---------------------------------------------------------------------------
  // Misc

  reqCurrentTime(): this {
    return this.send(
      OUT_MSG_ID.REQ_CURRENT_TIME,
      (sv) => encoder.reqCurrentTime(sv),
      () => proto.reqCurrentTime(),
    );
  }
}
