// Protobuf requests: presence rules (a field is sent only when it carries a value), the order
// and contract mapping, and the frame bytes of both forms (text with a binary id, protobuf).

import { describe, expect, it } from 'vitest';
import { PriceCondition } from './conditions.ts';
import { ConjunctionConnection, TriggerMethod } from './enums.ts';
import { encodeOutFrame, parseInFrame, type OutFrame } from './frames.ts';
import { OUT_MSG_ID, PROTOBUF_MSG_ID } from './messageIds.ts';
import { decodeProto } from './proto.ts';
import * as proto from './protoEncoder.ts';
import type { Contract, Order } from './types.ts';

const INT_MAX = 2147483647;
const DBL_MAX = Number.MAX_VALUE;
const stk: Contract = { conId: 265598, symbol: 'AAPL', secType: 'STK', exchange: 'SMART', primaryExch: 'NASDAQ', currency: 'USD' };
const lmt: Order = { action: 'BUY', orderType: 'LMT', totalQuantity: 10, lmtPrice: 150.25, tif: 'GTC', transmit: true };

/** A message as it goes on the wire (undefined fields are not written). */
const wire = (value: unknown): Record<string, unknown> => JSON.parse(JSON.stringify(value));

/** Every value of a message tree (to check that nothing unset is sent). */
function leaves(value: unknown): unknown[] {
  if (value === null || typeof value !== 'object') return [value];
  return Object.values(value).flatMap(leaves);
}

describe('protobuf requests: presence', () => {
  it('sends only the fields of an order that carry a value', () => {
    const f = proto.placeOrder(228, 11, stk, {
      ...lmt,
      account: '',
      orderRef: '',
      outsideRth: false,
      hidden: false,
      auxPrice: DBL_MAX,
      minQty: INT_MAX,
      ocaType: undefined,
    });
    expect(f.msgId).toBe(OUT_MSG_ID.PLACE_ORDER);
    expect(f.id).toBe(11);
    expect(f.value).toEqual({
      orderId: 11,
      contract: { conId: 265598, symbol: 'AAPL', secType: 'STK', exchange: 'SMART', primaryExch: 'NASDAQ', currency: 'USD' },
      order: { action: 'BUY', totalQuantity: '10', orderType: 'LMT', lmtPrice: 150.25, tif: 'GTC', transmit: true },
    });
    for (const v of leaves(wire(f.value))) expect([undefined, '', false, INT_MAX, DBL_MAX]).not.toContain(v);
  });

  it('leaves transmit out when false (absent means false)', () => {
    expect(wire(proto.placeOrder(228, 11, stk, { ...lmt, transmit: false }).value)).not.toHaveProperty('order.transmit');
  });

  it('sends the Early session flags', () => {
    const { order } = proto.placeOrder(228, 11, stk, { ...lmt, outsideRth: true, includeEarly: true, conditionsIncludeEarly: true }).value as { order: Record<string, unknown> };
    expect(order).toMatchObject({ outsideRth: true, includeEarly: true, conditionsIncludeEarly: true });
  });

  it('maps conditions, algo parameters and bracket fields', () => {
    const cond = new PriceCondition(200, TriggerMethod.Default, 265598, 'SMART', true, ConjunctionConnection.OR);
    const { order } = wire(proto.placeOrder(228, 12, stk, {
      ...lmt,
      parentId: 11,
      ocaGroup: 'oca-1',
      algoStrategy: 'Adaptive',
      algoParams: [{ tag: 'adaptivePriority', value: 'Normal' }],
      conditions: [cond],
      conditionsCancelOrder: true,
    }).value) as { order: Record<string, unknown> };
    expect(order).toMatchObject({
      parentId: 11,
      ocaGroup: 'oca-1',
      algoStrategy: 'Adaptive',
      algoParams: { adaptivePriority: 'Normal' },
      conditionsCancelOrder: true,
      // like IB's client, the connection and isMore are always set (OR: false)
      conditions: [{ type: 1, isConjunctionConnection: false, isMore: true, conId: 265598, exchange: 'SMART', price: 200, triggerMethod: 0 }],
    });
  });

  it('refuses Early orders below 228 like the text form', () => {
    expect(() => proto.placeOrder(227, 11, stk, { ...lmt, includeEarly: true })).toThrow(/Early session/);
  });

  it('names the message of every request in REQUEST_MESSAGES', () => {
    const frames: OutFrame[] = [
      proto.startApi(121),
      proto.reqCurrentTime(),
      proto.reqIds(1),
      proto.reqMktData(1, stk, '233', false, false),
      proto.reqHistoricalData(2, stk, '', '2 D', '1 hour', 'TRADES', 1, 2, false, []),
      proto.reqContractDetails(3, stk),
      proto.reqPositions(),
      proto.reqPnL(4, 'U1', ''),
      proto.reqExecutions(5, {}),
      proto.cancelOrder(11, {}),
      proto.placeOrder(228, 11, stk, lmt),
    ];
    for (const f of frames) {
      if (!('message' in f)) throw new Error('not protobuf');
      expect(proto.REQUEST_MESSAGES.get(f.msgId)).toBe(f.message);
    }
  });
});

describe('frames', () => {
  it('text frames up to 200: NUL-terminated fields', () => {
    const e = encodeOutFrame([49, 1], false);
    expect(e.payload.toString('utf8')).toBe('49\x001\0');
    expect(e.text).toBe('49\x001');
    expect(parseInFrame(Buffer.from('9\x001\x0042\0'), false)).toEqual({ msgId: 9, fields: ['9', '1', '42'] });
  });

  it('text frames from 201: a 4-byte id, then the fields', () => {
    expect(encodeOutFrame([49, 1], true).payload.toString('hex')).toBe('00000031' + '3100');
    expect(encodeOutFrame([49], true).payload.toString('hex')).toBe('00000031');
    const payload = Buffer.concat([Buffer.from('00000009', 'hex'), Buffer.from('1\x0042\0')]);
    expect(parseInFrame(payload, true)).toEqual({ msgId: 9, fields: ['9', '1', '42'] });
  });

  it('protobuf frames: id + 200, then the message; reported as JSON', () => {
    const e = encodeOutFrame(proto.reqContractDetails(3, stk), true);
    expect(e.payload.readInt32BE(0)).toBe(OUT_MSG_ID.REQ_CONTRACT_DATA + PROTOBUF_MSG_ID);
    expect(decodeProto('ContractDataRequest', e.payload.subarray(4))).toEqual({ reqId: 3, contract: stk });
    expect(e.tokens.slice(0, 2)).toEqual([OUT_MSG_ID.REQ_CONTRACT_DATA, 3]);
    expect(e.text).toBe(`209\0${JSON.stringify({ reqId: 3, contract: stk })}`);
    const parsed = parseInFrame(Buffer.from('000000d10801', 'hex'), true);
    expect([parsed.msgId, parsed.fields, Buffer.from(parsed.proto!).toString('hex')]).toEqual([9, ['209'], '0801']);
  });

  it('a frame too short for its id has no message id', () => {
    expect(parseInFrame(Buffer.from('0000', 'hex'), true).msgId).toBeNaN();
  });
});
