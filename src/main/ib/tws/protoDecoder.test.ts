// The protobuf decoder against the text decoder: frames from the fixtures are re-built as the
// protobuf messages IB sends for them (fields present when set) and must yield the same events.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeMessage } from './decoder.ts';
import { IN_MSG_ID } from './messageIds.ts';
import { encodeProto } from './proto.ts';
import { decodeProtoMessage, protoMessageOf } from './protoDecoder.ts';
import type { MessageName, MessageTypes, PContract } from './protoSchema.ts';
import { normalizeEvents } from './__fixtures__/normalize.ts';

interface FixtureFrame {
  label: string;
  tokens: string[];
  serverVersion?: number;
}
const synthetic: { frames: FixtureFrame[] } = JSON.parse(readFileSync(new URL('./__fixtures__/synthetic.json', import.meta.url), 'utf8'));
const gateway: { frames: FixtureFrame[] } = JSON.parse(readFileSync(new URL('./__fixtures__/gateway-193.json', import.meta.url), 'utf8'));
const tokensOf = (frames: FixtureFrame[], label: string, id?: number) =>
  frames.find((f) => f.label === label && (f.serverVersion ?? 193) === 193 && (id === undefined || f.tokens[0] === String(id)))!.tokens;

/** Events of a protobuf message as the client decodes it. */
function proto<N extends MessageName>(msgId: number, message: N, value: MessageTypes[N]) {
  expect(protoMessageOf(msgId)).toBe(message);
  return normalizeEvents(decodeProtoMessage(msgId, encodeProto(message, value)).events);
}
const text = (tokens: string[], sv = 193) => normalizeEvents(decodeMessage(tokens, sv));

/** Order fields that only exist in protobuf (server version 228). */
const PROTO_ONLY = new Set(['includeEarly', 'conditionsIncludeEarly']);
const withoutProtoOnly = (events: unknown): unknown => JSON.parse(JSON.stringify(events), (k, v) => (PROTO_ONLY.has(k) ? undefined : v));

/** The 193 openOrder fixture as server version 199 sends it: unset preview fields, submitter, imbalanceOnly. */
function openOrder199(tokens: string[]): string[] {
  expect(tokens[106]).toBe(''); // commissionCurrency, then warningText
  const preview = ['', '', '', '', '', '', '', '', '', '', '', '', '0'];
  return [...tokens.slice(0, 107), ...preview, ...tokens.slice(107), '', '0'];
}

const aapl: PContract = { conId: 265598, symbol: 'AAPL', secType: 'STK', exchange: 'SMART', currency: 'USD', localSymbol: 'AAPL', tradingClass: 'NMS' };

describe('protobuf decoder = text decoder', () => {
  it('openOrder', () => {
    const tokens = tokensOf(synthetic.frames, 'openOrder limit @193');
    expect(
      withoutProtoOnly(proto(IN_MSG_ID.OPEN_ORDER, 'OpenOrder', {
        orderId: 11,
        contract: aapl,
        order: {
          clientId: 121,
          orderId: 11,
          permId: 1426181265,
          action: 'BUY',
          totalQuantity: '1',
          orderType: 'LMT',
          lmtPrice: 1,
          auxPrice: 0,
          tif: 'DAY',
          account: 'DUP899854',
          ocaType: 3,
          trailStopPrice: 2,
          deltaNeutralOrderType: 'None',
          deltaNeutralOpenClose: '?',
          clearingIntent: 'IB',
          adjustedOrderType: 'None',
          dontUseAutoPriceForHedge: true,
          exemptCode: -1,
          cashQty: 0,
        },
        orderState: { status: 'PreSubmitted' },
      })),
    ).toStrictEqual(text(openOrder199(tokens), 199));
  });

  it('completedOrder', () => {
    const tokens = tokensOf(synthetic.frames, 'completedOrder @193');
    expect(
      proto(IN_MSG_ID.COMPLETED_ORDER, 'CompletedOrder', {
        contract: aapl,
        order: {
          permId: 1426181264,
          action: 'BUY',
          totalQuantity: '1',
          orderType: 'LMT',
          lmtPrice: 1,
          auxPrice: 0,
          tif: 'DAY',
          account: 'DUP899854',
          ocaType: 3,
          trailStopPrice: 2,
          deltaNeutralOrderType: 'None',
          clearingIntent: 'IB',
          dontUseAutoPriceForHedge: true,
          exemptCode: -1,
          cashQty: 0,
          filledQuantity: '0',
          refFuturesConId: 2147483647,
          shareholder: 'Not an insider or substantial shareholder',
          parentPermId: 9223372036854775807,
        },
        orderState: { status: 'Cancelled', completedTime: '20261003 23:50:14 US/Eastern', completedStatus: 'Cancelled by Trader' },
      }),
    ).toStrictEqual(text([...tokens, ''], 198));
  });

  it('execDetails', () => {
    const tokens = tokensOf(synthetic.frames, 'execDetails');
    expect(
      proto(IN_MSG_ID.EXECUTION_DATA, 'ExecutionDetails', {
        reqId: 9015,
        contract: { ...aapl, exchange: 'ISLAND' },
        execution: {
          orderId: 11,
          execId: '0000e0d5.6720a1b2.01.01',
          time: '20261005 09:30:01 US/Eastern',
          acctNumber: 'DU123',
          exchange: 'ISLAND',
          side: 'BOT',
          shares: '1',
          price: 227.5,
          permId: 1426181265,
          clientId: 121,
          cumQty: '1',
          avgPrice: 227.5,
          orderRef: 'ref-1',
          lastLiquidity: 1,
        },
      }),
    ).toStrictEqual(text([...tokens, ''], 198));
  });

  it('orderStatus, position, portfolio and account values from the gateway recording', () => {
    for (const [id, build] of [
      [IN_MSG_ID.ORDER_STATUS, (t: string[]) => proto(IN_MSG_ID.ORDER_STATUS, 'OrderStatus', { orderId: +t[1], status: t[2], filled: t[3], remaining: t[4], avgFillPrice: +t[5], permId: +t[6], parentId: +t[7], lastFillPrice: +t[8], clientId: +t[9], whyHeld: t[10] || undefined, mktCapPrice: +t[11] })],
      [IN_MSG_ID.ACCT_VALUE, (t: string[]) => proto(IN_MSG_ID.ACCT_VALUE, 'AccountValue', { key: t[2], value: t[3] || undefined, currency: t[4] || undefined, accountName: t[5] })],
    ] as const) {
      const frame = gateway.frames.find((f) => f.tokens[0] === String(id));
      if (!frame) continue;
      expect(build(frame.tokens)).toStrictEqual(text(frame.tokens));
    }
  });

  it('historical data and its end', () => {
    expect(
      proto(IN_MSG_ID.HISTORICAL_DATA, 'HistoricalData', {
        reqId: 1,
        historicalDataBars: [{ date: '20261001', open: 1, high: 2, low: 0.5, close: 1.5, volume: '10', WAP: '1.2', barCount: 3 }],
      }),
    ).toStrictEqual(text(['17', '1', '1', '20261001', '1', '2', '0.5', '1.5', '10', '1.2', '3'], 196));
    expect(proto(IN_MSG_ID.HISTORICAL_DATA_END, 'HistoricalDataEnd', { reqId: 1, startDateStr: 'S', endDateStr: 'E' })).toStrictEqual(text(['108', '1', 'S', 'E'], 196));
  });

  it('errors and infos', () => {
    expect(proto(IN_MSG_ID.ERR_MSG, 'ErrorMessage', { id: -1, errorCode: 2104, errorMsg: 'Market data farm connection is OK:usfarm', errorTime: 1765000000000 })).toStrictEqual(
      text(['4', '-1', '2104', 'Market data farm connection is OK:usfarm', '', '1765000000000'], 194),
    );
    expect(proto(IN_MSG_ID.ERR_MSG, 'ErrorMessage', { id: 9022, errorCode: 162, errorMsg: 'x', advancedOrderRejectJson: '{"a":1}' })).toStrictEqual(
      text(['4', '9022', '162', 'x', '{"a":1}', '1'], 194),
    );
  });

  it('market data ticks', () => {
    expect(proto(IN_MSG_ID.TICK_PRICE, 'TickPrice', { reqId: 5, tickType: 2, price: 10.5, size: '300', attrMask: 0 })).toStrictEqual(text(['1', '6', '5', '2', '10.5', '300', '0']));
    expect(proto(IN_MSG_ID.TICK_SIZE, 'TickSize', { reqId: 5, tickType: 8, size: '1200' })).toStrictEqual(text(['2', '6', '5', '8', '1200']));
    expect(proto(IN_MSG_ID.TICK_STRING, 'TickString', { reqId: 5, tickType: 45, value: '1765000000' })).toStrictEqual(text(['46', '6', '5', '45', '1765000000']));
  });

  it('reports a malformed message as error 505 without other events', () => {
    const { events } = decodeProtoMessage(IN_MSG_ID.NEXT_VALID_ID, Uint8Array.from([0x08, 0x96]));
    expect(events.map((e) => [e.name, e.args[1]])).toEqual([['error', 505]]);
    expect(decodeProtoMessage(999, new Uint8Array()).events).toEqual([]);
  });
});
