// The protobuf codec against hand-computed bytes (the protobuf wire format): varints, negative
// ints, doubles, strings, nested and repeated messages, packed numbers, maps, unknown fields and
// malformed input.

import { describe, expect, it } from 'vitest';
import { decodeProto, encodeProto, ProtoDecodeError } from './proto.ts';

const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex');
const bytes = (h: string): Uint8Array => Uint8Array.from(Buffer.from(h.replace(/\s/g, ''), 'hex'));

describe('proto codec: scalars', () => {
  it('writes varints, strings, bools and doubles', () => {
    expect(hex(encodeProto('NextValidId', { orderId: 150 }))).toBe('089601');
    expect(hex(encodeProto('ManagedAccounts', { accountsList: 'U1' }))).toBe('0a025531');
    expect(hex(encodeProto('AutoOpenOrdersRequest', { autoBind: true }))).toBe('0801');
    expect(hex(encodeProto('PnL', { reqId: 1, dailyPnL: 1.5 }))).toBe('0801' + '11000000000000f83f');
  });

  it('writes a negative int as ten bytes (two’s complement) and reads it back', () => {
    const b = encodeProto('NextValidId', { orderId: -1 });
    expect(hex(b)).toBe('08ffffffffffffffffff01');
    expect(decodeProto('NextValidId', b)).toEqual({ orderId: -1 });
    expect(decodeProto('NextValidId', encodeProto('NextValidId', { orderId: -2147483648 }))).toEqual({ orderId: -2147483648 });
  });

  it('round-trips int64 values beyond 32 bits', () => {
    for (const permId of [2 ** 31, 1765000000000, Number.MAX_SAFE_INTEGER]) {
      expect(decodeProto('OrderBound', encodeProto('OrderBound', { permId, clientId: 0, orderId: 3 }))).toEqual({ permId, clientId: 0, orderId: 3 });
    }
  });

  it('reads UTF-8 text', () => {
    const b = encodeProto('ErrorMessage', { errorMsg: '订单已拒绝 €' });
    expect(decodeProto('ErrorMessage', b)).toEqual({ errorMsg: '订单已拒绝 €' });
  });

  it('leaves absent fields undefined and writes nothing for undefined', () => {
    expect(hex(encodeProto('PnL', { reqId: undefined, dailyPnL: undefined }))).toBe('');
    expect(decodeProto('PnL', bytes(''))).toEqual({});
  });

  it('writes zero and false when they are set (presence)', () => {
    expect(hex(encodeProto('NextValidId', { orderId: 0 }))).toBe('0800');
    expect(hex(encodeProto('AutoOpenOrdersRequest', { autoBind: false }))).toBe('0800');
    expect(decodeProto('NextValidId', bytes('0800'))).toEqual({ orderId: 0 });
  });
});

describe('proto codec: messages, repeated fields and maps', () => {
  it('nests messages', () => {
    const b = encodeProto('Position', { account: 'U1', contract: { conId: 1, symbol: 'A' }, position: '10', avgCost: 2 });
    expect(hex(b)).toBe('0a025531' + '1205' + '0801' + '120141' + '1a023130' + '210000000000000040');
    expect(decodeProto('Position', b)).toEqual({ account: 'U1', contract: { conId: 1, symbol: 'A' }, position: '10', avgCost: 2 });
  });

  it('packs repeated numbers, repeats strings, and reads unpacked numbers too', () => {
    const b = encodeProto('SecDefOptParameter', { reqId: 1, expirations: ['a', 'b'], strikes: [1.5, 2] });
    expect(hex(b)).toBe('0801' + '320161' + '320162' + '3a10' + '000000000000f83f' + '0000000000000040');
    expect(decodeProto('SecDefOptParameter', b)).toEqual({ reqId: 1, expirations: ['a', 'b'], strikes: [1.5, 2] });
    // field 7 as two separate fixed64 values
    expect(decodeProto('SecDefOptParameter', bytes('39000000000000f83f 390000000000000040'))).toEqual({ strikes: [1.5, 2] });
  });

  it('repeats messages', () => {
    const b = encodeProto('NewsProviders', { newsProviders: [{ providerCode: 'BZ' }, { providerCode: 'FLY', providerName: 'Fly' }] });
    expect(decodeProto('NewsProviders', b)).toEqual({ newsProviders: [{ providerCode: 'BZ' }, { providerCode: 'FLY', providerName: 'Fly' }] });
  });

  it('writes map<string, string> entries as key 1 / value 2', () => {
    const b = encodeProto('Order', { algoParams: { a: '1' } });
    expect(hex(b)).toBe('f203' + '06' + '0a0161' + '120131');
    expect(decodeProto('Order', bytes('f203060a0161120131 f203060a0162120132'))).toEqual({ algoParams: { a: '1', b: '2' } });
  });

  it('keeps the Early session fields (146, 147)', () => {
    const b = encodeProto('Order', { includeEarly: true, conditionsIncludeEarly: true });
    expect(hex(b)).toBe('9009' + '01' + '9809' + '01');
    expect(decodeProto('Order', b)).toEqual({ includeEarly: true, conditionsIncludeEarly: true });
  });
});

describe('proto codec: robustness', () => {
  it('skips unknown fields of every wire type', () => {
    // field 9 varint, 10 fixed64, 11 bytes, 12 fixed32, then orderId = 7
    const b = bytes('4801' + '510102030405060708' + '5a03616263' + '6501020304' + '0807');
    expect(decodeProto('NextValidId', b)).toEqual({ orderId: 7 });
  });

  it('throws ProtoDecodeError for truncated or mistyped input', () => {
    expect(() => decodeProto('NextValidId', bytes('0896'))).toThrow(ProtoDecodeError);
    expect(() => decodeProto('ManagedAccounts', bytes('0a0555'))).toThrow(ProtoDecodeError);
    expect(() => decodeProto('PnL', bytes('11000000'))).toThrow(ProtoDecodeError);
    expect(() => decodeProto('NextValidId', bytes('0a0131'))).toThrow(ProtoDecodeError); // string in an int field
    expect(() => decodeProto('NextValidId', bytes('0b'))).toThrow(ProtoDecodeError); // group wire type
  });
});
