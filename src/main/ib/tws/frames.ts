// The two forms of a frame and their bytes on the wire.
//
// Up to server version 200 a frame is NUL-terminated text fields, the message id first. From 201
// on the message id leads as a 4-byte big-endian integer: text fields follow it, or, for a
// message id above 200 (its id plus PROTOBUF_MSG_ID), a protobuf message. Both sit inside the
// 4-byte length prefix the connection adds.
//
// For the `sent` / `received` events and the API log, a protobuf frame is reported as two
// fields: its offset message id and the message as JSON (`228\0{"reqId":1,...}`), so a leading
// id above 200 marks it as protobuf.

import { frameText, type Token } from './encoder.ts';
import { PROTOBUF_MSG_ID } from './messageIds.ts';
import { encodeProto } from './proto.ts';
import type { ProtoFrame } from './protoEncoder.ts';

export type { ProtoFrame } from './protoEncoder.ts';

/** An outgoing frame: text tokens (message id first) or a protobuf message. */
export type OutFrame = Token[] | ProtoFrame;

export const isProtoFrame = (f: OutFrame): f is ProtoFrame => !Array.isArray(f);

/** Message id of an outgoing frame (without the protobuf offset). */
export const outMsgId = (f: OutFrame): number => (isProtoFrame(f) ? f.msgId : Number(f[0]));

/** JSON of a protobuf message for logs (undefined fields left out). */
export const protoJson = (message: unknown): string => JSON.stringify(message ?? {});

/** An outgoing frame ready for the socket, with what `sent` reports. */
export interface EncodedFrame {
  /** Frame payload (without the length prefix). */
  payload: Buffer;
  /**
   * Text frames: the tokens. Protobuf frames: the message id and, when the message has one, its
   * request or order id (where the text form has it), then the message.
   */
  tokens: unknown[];
  /** Text frames: tokens joined by NUL. Protobuf frames: offset message id, NUL, message JSON. */
  text: string;
}

const intBytes = (n: number): Buffer => {
  const b = Buffer.allocUnsafe(4);
  b.writeInt32BE(n, 0);
  return b;
};

/** Encodes one outgoing frame; `binaryIds`: the server version is 201 or later. */
export function encodeOutFrame(f: OutFrame, binaryIds: boolean): EncodedFrame {
  if (isProtoFrame(f)) {
    const id = f.msgId + PROTOBUF_MSG_ID;
    const payload = Buffer.concat([intBytes(id), Buffer.from(encodeProto(f.message, f.value as never))]);
    const tokens: unknown[] = f.id === undefined ? [f.msgId, f.value] : [f.msgId, f.id, f.value];
    return { payload, tokens, text: `${id}\0${protoJson(f.value)}` };
  }
  const text = frameText(f);
  if (!binaryIds) return { payload: Buffer.from(text + '\0', 'utf8'), tokens: f, text };
  const rest = f.length > 1 ? frameText(f.slice(1)) + '\0' : '';
  return { payload: Buffer.concat([intBytes(Number(f[0])), Buffer.from(rest, 'utf8')]), tokens: f, text };
}

/** One incoming frame after the handshake. */
export interface IncomingFrame {
  msgId: number;
  /** Text frames: the fields, message id first. Protobuf frames: [offset id, message JSON] once decoded. */
  fields: string[];
  /** Protobuf message bytes (undefined for text frames). */
  proto?: Uint8Array;
}

/** Splits a frame's text into fields (every field is NUL-terminated). */
export function splitFields(text: string): string[] {
  const fields = text.split('\0');
  if (fields.length && fields[fields.length - 1] === '') fields.pop();
  return fields;
}

/** Reads one incoming payload (after the handshake). */
export function parseInFrame(payload: Buffer, binaryIds: boolean): IncomingFrame {
  if (!binaryIds) {
    const fields = splitFields(payload.toString('utf8'));
    return { msgId: parseInt(fields[0] ?? '', 10), fields };
  }
  if (payload.length < 4) return { msgId: NaN, fields: [] };
  const id = payload.readInt32BE(0);
  if (id > PROTOBUF_MSG_ID) return { msgId: id - PROTOBUF_MSG_ID, fields: [String(id)], proto: payload.subarray(4) };
  return { msgId: id, fields: [String(id), ...splitFields(payload.subarray(4).toString('utf8'))] };
}
