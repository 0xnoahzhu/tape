// Test helper: a minimal TWS / IB Gateway stand-in on a local TCP port. It reads the "API\0"
// handshake, answers with a server version, parses the client's length-prefixed frames and
// lets tests send frames (or arbitrary bytes) back. From server version 201 it speaks the
// binary message id and protobuf: a client protobuf frame is recorded as [offset id, JSON].

import { createServer, type Server, type Socket } from 'node:net';
import { IN_MSG_ID, PROTOBUF_MSG_ID } from '../messageIds.ts';
import { decodeProto, encodeProto } from '../proto.ts';
import { REQUEST_MESSAGES } from '../protoEncoder.ts';
import type { MessageName, MessageTypes } from '../protoSchema.ts';

export interface FakeTwsOptions {
  /** Version sent back after the handshake (default 193). */
  serverVersion?: number | string;
  connTime?: string;
  /** After START_API: send managedAccounts + nextValidId (default true). */
  autoReady?: boolean;
  account?: string;
  nextValidId?: number;
  /** Server version 201+: send managedAccounts / nextValidId as protobuf (default true). */
  protoReady?: boolean;
}

const int32 = (n: number): Buffer => {
  const b = Buffer.alloc(4);
  b.writeInt32BE(n, 0);
  return b;
};

/** Encodes one frame with a binary message id (server version 201+): text fields after the id. */
export function binaryFrame(fields: ReadonlyArray<string | number>): Buffer {
  const rest = fields.length > 1 ? Buffer.from(fields.slice(1).map(String).join('\0') + '\0', 'utf8') : Buffer.alloc(0);
  const payload = Buffer.concat([int32(Number(fields[0])), rest]);
  return Buffer.concat([int32(payload.length), payload]);
}

/** Encodes one protobuf frame (server version 201+) for an incoming message id. */
export function protoFrame<N extends MessageName>(msgId: number, message: N, value: MessageTypes[N]): Buffer {
  const payload = Buffer.concat([int32(msgId + PROTOBUF_MSG_ID), Buffer.from(encodeProto(message, value))]);
  return Buffer.concat([int32(payload.length), payload]);
}

/** Encodes one frame: 4-byte big-endian length + NUL-terminated fields. */
export function frame(fields: ReadonlyArray<string | number>): Buffer {
  const payload = Buffer.from(fields.map(String).join('\0') + '\0', 'utf8');
  const head = Buffer.alloc(4);
  head.writeUInt32BE(payload.length, 0);
  return Buffer.concat([head, payload]);
}

export class FakeTwsSession {
  readonly socket: Socket;
  /** Version range of the handshake ("v176..228"). */
  versionRange: string | undefined;
  /** Client frames after the handshake (fields), with their arrival times. */
  readonly frames: string[][] = [];
  readonly times: number[] = [];
  closed = false;
  private buf = Buffer.alloc(0);
  private waiters: Array<() => void> = [];
  private readonly options: FakeTwsOptions;

  constructor(socket: Socket, options: FakeTwsOptions) {
    this.socket = socket;
    this.options = options;
    socket.on('data', (d) => this.onData(Buffer.isBuffer(d) ? d : Buffer.from(d)));
    socket.on('close', () => {
      this.closed = true;
      this.wake();
    });
    socket.on('error', () => undefined);
  }

  /** The version this session answered with (binary message ids from 201). */
  get serverVersion(): number {
    return Number(this.options.serverVersion ?? 193);
  }

  private get binaryIds(): boolean {
    return this.versionRange !== undefined && this.serverVersion >= 201;
  }

  send(fields: ReadonlyArray<string | number>): void {
    this.socket.write(this.binaryIds ? binaryFrame(fields) : frame(fields));
  }

  sendProto<N extends MessageName>(msgId: number, message: N, value: MessageTypes[N]): void {
    this.socket.write(protoFrame(msgId, message, value));
  }

  sendRaw(data: Buffer): void {
    this.socket.write(data);
  }

  end(): void {
    this.socket.end();
  }

  /** Waits until `n` client frames (after the handshake) have arrived. */
  async waitFrames(n: number, timeoutMs = 5000): Promise<string[][]> {
    await this.until(() => this.frames.length >= n, timeoutMs, `${n} frames (have ${this.frames.length})`);
    return this.frames;
  }

  async waitClosed(timeoutMs = 5000): Promise<void> {
    await this.until(() => this.closed, timeoutMs, 'close');
  }

  private until(cond: () => boolean, timeoutMs: number, what: string): Promise<void> {
    if (cond()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`fake TWS: timeout waiting for ${what}`)), timeoutMs);
      const check = () => {
        if (cond()) {
          clearTimeout(timer);
          resolve();
        } else this.waiters.push(check);
      };
      this.waiters.push(check);
    });
  }

  private wake(): void {
    const waiters = this.waiters;
    this.waiters = [];
    for (const w of waiters) w();
  }

  private onData(data: Buffer): void {
    this.buf = Buffer.concat([this.buf, data]);
    if (this.versionRange === undefined) {
      if (this.buf.length < 8) return;
      if (this.buf.subarray(0, 4).toString() !== 'API\0') throw new Error('fake TWS: bad handshake');
      const len = this.buf.readUInt32BE(4);
      if (this.buf.length < 8 + len) return;
      const range = this.buf.subarray(8, 8 + len).toString();
      this.buf = this.buf.subarray(8 + len);
      // The version reply is always text.
      this.socket.write(frame([this.options.serverVersion ?? 193, this.options.connTime ?? '20261004 12:00:00 China Standard Time']));
      this.versionRange = range;
    }
    while (this.buf.length >= 4) {
      const len = this.buf.readUInt32BE(0);
      if (this.buf.length < 4 + len) break;
      const payload = this.buf.subarray(4, 4 + len);
      this.buf = this.buf.subarray(4 + len);
      const fields = this.binaryIds ? this.binaryFields(payload) : textFields(payload);
      this.frames.push(fields);
      this.times.push(Date.now());
      if ((fields[0] === '71' || fields[0] === String(71 + PROTOBUF_MSG_ID)) && this.options.autoReady !== false) this.ready();
    }
    this.wake();
  }

  private ready(): void {
    const account = this.options.account ?? 'DU123';
    const orderId = this.options.nextValidId ?? 1;
    if (this.binaryIds && this.options.protoReady !== false) {
      this.sendProto(IN_MSG_ID.MANAGED_ACCTS, 'ManagedAccounts', { accountsList: account });
      this.sendProto(IN_MSG_ID.NEXT_VALID_ID, 'NextValidId', { orderId });
    } else {
      this.send([15, 1, account]);
      this.send([9, 1, orderId]);
    }
  }

  /** A binary-id frame: [id, ...text fields], or [offset id, message JSON] for protobuf. */
  private binaryFields(payload: Buffer): string[] {
    const id = payload.readInt32BE(0);
    if (id <= PROTOBUF_MSG_ID) return [String(id), ...textFields(payload.subarray(4))];
    const message = REQUEST_MESSAGES.get(id - PROTOBUF_MSG_ID);
    if (!message) throw new Error(`fake TWS: unknown protobuf request ${id}`);
    return [String(id), JSON.stringify(decodeProto(message, payload.subarray(4)))];
  }
}

function textFields(payload: Buffer): string[] {
  const fields = payload.toString('utf8').split('\0');
  if (fields[fields.length - 1] === '') fields.pop();
  return fields;
}

export class FakeTws {
  readonly server: Server;
  readonly sessions: FakeTwsSession[] = [];
  options: FakeTwsOptions;
  private waiters: Array<() => void> = [];

  private constructor(options: FakeTwsOptions) {
    this.options = options;
    this.server = createServer((socket) => {
      this.sessions.push(new FakeTwsSession(socket, this.options));
      const waiters = this.waiters;
      this.waiters = [];
      for (const w of waiters) w();
    });
  }

  static async start(options: FakeTwsOptions = {}): Promise<FakeTws> {
    const fake = new FakeTws(options);
    await new Promise<void>((resolve) => fake.server.listen(0, '127.0.0.1', resolve));
    return fake;
  }

  get port(): number {
    const addr = this.server.address();
    return typeof addr === 'object' && addr ? addr.port : 0;
  }

  /** Waits for the n-th accepted connection (1-based). */
  async session(n = 1, timeoutMs = 5000): Promise<FakeTwsSession> {
    if (this.sessions.length >= n) return this.sessions[n - 1];
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('fake TWS: no connection')), timeoutMs);
      const check = () => {
        if (this.sessions.length >= n) {
          clearTimeout(timer);
          resolve();
        } else this.waiters.push(check);
      };
      this.waiters.push(check);
    });
    return this.sessions[n - 1];
  }

  async close(): Promise<void> {
    for (const s of this.sessions) s.socket.destroy();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }
}

/** Resolves on the next `event` of an emitter (with its arguments). */
export function nextEvent(emitter: { once(event: string, l: (...args: any[]) => void): unknown }, event: string, timeoutMs = 5000): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), timeoutMs);
    emitter.once(event, (...args: unknown[]) => {
      clearTimeout(timer);
      resolve(args);
    });
  });
}
