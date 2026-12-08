// Protobuf encoding of the TWS API's binary messages (server versions 201+): a small codec
// driven by the field tables of protoSchema.ts, enough for IB's messages (proto3 with optional
// fields: strings, int32 / int64, bools, doubles, nested and repeated messages, packed repeated
// numbers and map<string, string>).
//
// Decoding keeps only the fields the table names (unknown fields are skipped by wire type, so a
// newer server adding fields never breaks a frame) and leaves absent fields undefined, the
// presence proto3 `optional` carries. Encoding writes every defined field, so callers decide
// presence by leaving a field undefined.

import { MESSAGES, type FieldDef, type FieldType, type MessageName, type MessageTypes } from './protoSchema.ts';

export class ProtoDecodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProtoDecodeError';
  }
}

const WIRE_VARINT = 0;
const WIRE_FIXED64 = 1;
const WIRE_LEN = 2;
const WIRE_FIXED32 = 5;

interface Table {
  byNumber: Map<number, FieldDef>;
  fields: readonly FieldDef[];
}

const tables = new Map<string, Table>();
function table(name: MessageName): Table {
  let t = tables.get(name);
  if (!t) {
    const fields = MESSAGES[name] as readonly FieldDef[];
    t = { fields, byNumber: new Map(fields.map((f) => [f[0], f])) };
    tables.set(name, t);
  }
  return t;
}

const isNumeric = (type: FieldType): boolean => type === 'i' || type === 'l' || type === 'b' || type === 'd';

// ---------------------------------------------------------------------------
// Decoding

const utf8 = new TextDecoder('utf-8');

class Reader {
  readonly buf: Uint8Array;
  readonly end: number;
  private readonly view: DataView;
  pos: number;

  constructor(buf: Uint8Array, start = 0, end = buf.length) {
    this.buf = buf;
    this.end = end;
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    this.pos = start;
  }

  /** A varint as a signed 64-bit integer (int32 and int64 fields; negative values take 10 bytes). */
  varint(): number {
    let result = 0;
    let mul = 1;
    for (let i = 0; i < 7; i++) {
      const b = this.byte();
      result += (b & 0x7f) * mul;
      if (b < 0x80) return result;
      mul *= 128;
    }
    // Past 49 bits: finish exactly, then read as two's complement.
    let big = BigInt(result);
    let shift = 49n;
    for (let i = 7; i < 10; i++) {
      const b = this.byte();
      big |= BigInt(b & 0x7f) << shift;
      if (b < 0x80) return Number(BigInt.asIntN(64, big));
      shift += 7n;
    }
    throw new ProtoDecodeError('Varint longer than 10 bytes');
  }

  double(): number {
    this.need(8);
    const v = this.view.getFloat64(this.pos, true);
    this.pos += 8;
    return v;
  }

  bytes(): [number, number] {
    const n = this.varint();
    if (n < 0) throw new ProtoDecodeError('Negative length');
    this.need(n);
    const start = this.pos;
    this.pos += n;
    return [start, this.pos];
  }

  string(): string {
    const [s, e] = this.bytes();
    return utf8.decode(this.buf.subarray(s, e));
  }

  skip(wire: number): void {
    if (wire === WIRE_VARINT) this.varint();
    else if (wire === WIRE_FIXED64) this.advance(8);
    else if (wire === WIRE_LEN) this.bytes();
    else if (wire === WIRE_FIXED32) this.advance(4);
    else throw new ProtoDecodeError(`Unsupported wire type ${wire}`);
  }

  private byte(): number {
    if (this.pos >= this.end) throw new ProtoDecodeError('Message ends inside a field');
    return this.buf[this.pos++];
  }

  private advance(n: number): void {
    this.need(n);
    this.pos += n;
  }

  private need(n: number): void {
    if (this.pos + n > this.end) throw new ProtoDecodeError('Message ends inside a field');
  }
}

function scalar(r: Reader, type: FieldType, wire: number): unknown {
  switch (type) {
    case 's':
      if (wire !== WIRE_LEN) break;
      return r.string();
    case 'i':
    case 'l':
      if (wire !== WIRE_VARINT) break;
      return r.varint();
    case 'b':
      if (wire !== WIRE_VARINT) break;
      return r.varint() !== 0;
    case 'd':
      if (wire !== WIRE_FIXED64) break;
      return r.double();
  }
  throw new ProtoDecodeError(`Wire type ${wire} does not match field type ${type}`);
}

function decodeInto(name: MessageName, r: Reader): Record<string, unknown> {
  const t = table(name);
  const out: Record<string, unknown> = {};
  while (r.pos < r.end) {
    const key = r.varint();
    const num = Math.floor(key / 8);
    const wire = key & 7;
    const def = t.byNumber.get(num);
    if (!def) {
      r.skip(wire);
      continue;
    }
    const [, field, type, repeated] = def;
    if (type === 'M') {
      const [s, e] = r.bytes();
      const entry = new Reader(r.buf, s, e);
      let k = '';
      let v = '';
      while (entry.pos < entry.end) {
        const ek = entry.varint();
        if (ek === (1 << 3) + WIRE_LEN) k = entry.string();
        else if (ek === (2 << 3) + WIRE_LEN) v = entry.string();
        else entry.skip(ek & 7);
      }
      ((out[field] ??= {}) as Record<string, string>)[k] = v;
    } else if (!isNumeric(type) && type !== 's') {
      const [s, e] = r.bytes();
      const value = decodeInto(type as MessageName, new Reader(r.buf, s, e));
      if (repeated) ((out[field] ??= []) as unknown[]).push(value);
      else out[field] = value;
    } else if (repeated) {
      const list = (out[field] ??= []) as unknown[];
      if (wire === WIRE_LEN && isNumeric(type)) {
        // packed
        const [s, e] = r.bytes();
        const packed = new Reader(r.buf, s, e);
        const inner = type === 'd' ? WIRE_FIXED64 : WIRE_VARINT;
        while (packed.pos < packed.end) list.push(scalar(packed, type, inner));
      } else {
        list.push(scalar(r, type, wire));
      }
    } else {
      out[field] = scalar(r, type, wire);
    }
  }
  return out;
}

/** Decodes one message. Throws a ProtoDecodeError for a malformed message. */
export function decodeProto<N extends MessageName>(name: N, bytes: Uint8Array): MessageTypes[N] {
  return decodeInto(name, new Reader(bytes)) as MessageTypes[N];
}

// ---------------------------------------------------------------------------
// Encoding

class Writer {
  private chunks: number[] = [];

  get length(): number {
    return this.chunks.length;
  }

  varint(n: number): void {
    if (Number.isInteger(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER) {
      while (n >= 0x80) {
        this.chunks.push((n % 128) | 0x80);
        n = Math.floor(n / 128);
      }
      this.chunks.push(n);
      return;
    }
    if (!Number.isInteger(n)) throw new TypeError(`Not an integer: ${n}`);
    // past 2^53 or negative: 64-bit two's complement (negative: 10 bytes). A double at or past
    // 2^63 (Long.MAX_VALUE read into a number) stays the largest int64.
    let big = BigInt.asUintN(64, n >= 2 ** 63 ? 2n ** 63n - 1n : BigInt(n));
    for (let i = 0; i < 9 && big >= 0x80n; i++) {
      this.chunks.push(Number(big & 0x7fn) | 0x80);
      big >>= 7n;
    }
    this.chunks.push(Number(big));
  }

  tag(num: number, wire: number): void {
    this.varint(num * 8 + wire);
  }

  double(v: number): void {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setFloat64(0, v, true);
    for (const x of b) this.chunks.push(x);
  }

  raw(bytes: Uint8Array | readonly number[]): void {
    for (const x of bytes) this.chunks.push(x);
  }

  lengthDelimited(bytes: Uint8Array | readonly number[]): void {
    this.varint(bytes.length);
    this.raw(bytes);
  }

  finish(): Uint8Array {
    return Uint8Array.from(this.chunks);
  }
}

const utf8Encoder = new TextEncoder();

function writeScalar(w: Writer, num: number, type: FieldType, value: unknown): void {
  switch (type) {
    case 's':
      w.tag(num, WIRE_LEN);
      w.lengthDelimited(utf8Encoder.encode(String(value)));
      return;
    case 'i':
    case 'l':
      w.tag(num, WIRE_VARINT);
      w.varint(Number(value));
      return;
    case 'b':
      w.tag(num, WIRE_VARINT);
      w.varint(value ? 1 : 0);
      return;
    case 'd':
      w.tag(num, WIRE_FIXED64);
      w.double(Number(value));
      return;
  }
}

function encodeInto(name: MessageName, value: Record<string, unknown>, w: Writer): void {
  for (const [num, field, type, repeated] of table(name).fields) {
    const v = value[field];
    if (v === undefined || v === null) continue;
    if (type === 'M') {
      for (const [k, val] of Object.entries(v as Record<string, string>)) {
        const entry = new Writer();
        writeScalar(entry, 1, 's', k);
        writeScalar(entry, 2, 's', val);
        w.tag(num, WIRE_LEN);
        w.lengthDelimited(entry.finish());
      }
    } else if (!isNumeric(type) && type !== 's') {
      for (const item of repeated ? (v as unknown[]) : [v]) {
        const sub = new Writer();
        encodeInto(type as MessageName, item as Record<string, unknown>, sub);
        w.tag(num, WIRE_LEN);
        w.lengthDelimited(sub.finish());
      }
    } else if (repeated) {
      const list = v as unknown[];
      if (!list.length) continue;
      if (type === 's') {
        for (const item of list) writeScalar(w, num, 's', item);
      } else {
        const packed = new Writer();
        for (const item of list) {
          if (type === 'd') packed.double(Number(item));
          else packed.varint(type === 'b' ? (item ? 1 : 0) : Number(item));
        }
        w.tag(num, WIRE_LEN);
        w.lengthDelimited(packed.finish());
      }
    } else {
      writeScalar(w, num, type, v);
    }
  }
}

/** Encodes one message: every field that is not undefined (or null) is written. */
export function encodeProto<N extends MessageName>(name: N, value: MessageTypes[N]): Uint8Array {
  const w = new Writer();
  encodeInto(name, value as Record<string, unknown>, w);
  return w.finish();
}
