// IBApi against a fake TWS that speaks server versions 201+ (binary message ids, protobuf):
// which requests go out as protobuf at each version, how protobuf replies reach listeners, and
// the Early session fields that only exist in protobuf.

import { afterEach, describe, expect, it } from 'vitest';
import { IBApi } from './client.ts';
import { EventName } from './enums.ts';
import { IN_MSG_ID } from './messageIds.ts';
import { FakeTws, nextEvent, type FakeTwsOptions, type FakeTwsSession } from './__fixtures__/fakeTws.ts';
import type { Contract, Order } from './types.ts';

const servers: FakeTws[] = [];
const clients: IBApi[] = [];

afterEach(async () => {
  for (const c of clients.splice(0)) {
    c.removeAllListeners();
    try {
      c.disconnect();
    } catch {
      // already closed
    }
  }
  for (const s of servers.splice(0)) await s.close();
});

async function ready(options: FakeTwsOptions, maxServerVersion?: number): Promise<{ api: IBApi; session: FakeTwsSession; log: Array<[string, unknown[]]> }> {
  const fake = await FakeTws.start(options);
  servers.push(fake);
  const api = new IBApi({ host: '127.0.0.1', port: fake.port, maxServerVersion });
  clients.push(api);
  const log: Array<[string, unknown[]]> = [];
  api.on(EventName.all, (name: string, args: unknown[]) => log.push([name, args]));
  api.on(EventName.error, () => undefined);
  api.connect(121);
  await nextEvent(api, EventName.nextValidId);
  return { api, session: await fake.session(), log };
}

const stk: Contract = { conId: 265598, symbol: 'AAPL', secType: 'STK', exchange: 'SMART', currency: 'USD' };
const lmt: Order = { action: 'BUY', orderType: 'LMT', totalQuantity: 1, lmtPrice: 150.25, tif: 'DAY', transmit: true };

describe('IBApi at server version 228', () => {
  it('sends START_API as protobuf and reads protobuf managedAccounts / nextValidId', async () => {
    const { api, session, log } = await ready({ serverVersion: 228, account: 'U1', nextValidId: 42 });
    expect(api.serverVersion).toBe(228);
    expect(session.frames[0]).toEqual(['271', '{"clientId":121}']);
    const names = log.map(([n]) => n);
    expect(names).toEqual(['sent', 'received', 'sent', 'connected', 'server', 'received', 'managedAccounts', 'received', 'nextValidId']);
    expect(log[2][1]).toEqual([[71, { clientId: 121 }], '271\0{"clientId":121}']);
    expect(log[5][1]).toEqual([['215', '{"accountsList":"U1"}'], '215\0{"accountsList":"U1"}\0']);
    expect(log[6][1]).toEqual(['U1']);
    expect(log[8][1]).toEqual([42]);
  });

  it('sends requests as protobuf with the request id where the text form has it', async () => {
    const { api, session, log } = await ready({ serverVersion: 228 });
    log.length = 0;
    api.reqContractDetails(9010, stk);
    const frames = await session.waitFrames(2);
    expect(frames[1][0]).toBe('209');
    expect(JSON.parse(frames[1][1])).toEqual({ reqId: 9010, contract: { conId: 265598, symbol: 'AAPL', secType: 'STK', exchange: 'SMART', currency: 'USD' } });
    const sent = log.find(([n]) => n === 'sent')?.[1] as [unknown[], string];
    expect(sent[0].slice(0, 2)).toEqual([9, 9010]);
  });

  it('decodes protobuf replies into the same events as text replies', async () => {
    const { api, session } = await ready({ serverVersion: 228 });
    const position = nextEvent(api, EventName.position);
    session.sendProto(IN_MSG_ID.POSITION, 'Position', { account: 'U1', contract: { conId: 265598, symbol: 'AAPL', secType: 'STK', currency: 'USD' }, position: '10', avgCost: 150.5 });
    const [account, contract, pos, avgCost] = await position;
    expect([account, (contract as Contract).symbol, (contract as Contract).conId, pos, avgCost]).toEqual(['U1', 'AAPL', 265598, 10, 150.5]);

    const end = nextEvent(api, EventName.historicalData);
    session.sendProto(IN_MSG_ID.HISTORICAL_DATA_END, 'HistoricalDataEnd', { reqId: 7, startDateStr: '20261204 09:30:00', endDateStr: '20261205 16:00:00' });
    expect(await end).toEqual([7, 'finished-20261204 09:30:00-20261205 16:00:00', -1, -1, -1, -1, -1, -1, -1, false]);

    const err = nextEvent(api, EventName.error);
    session.sendProto(IN_MSG_ID.ERR_MSG, 'ErrorMessage', { id: 7, errorCode: 162, errorMsg: 'Historical Market Data Service error message', errorTime: 1765000000000 });
    const [e, code, reqId] = await err;
    expect([(e as Error).message, code, reqId]).toEqual(['Historical Market Data Service error message', 162, 7]);
  });

  it('sends includeEarly only in protobuf orders', async () => {
    const { api, session } = await ready({ serverVersion: 228 });
    api.placeOrder(11, stk, { ...lmt, tif: 'GTC', outsideRth: true, includeEarly: true });
    const frames = await session.waitFrames(2);
    expect(frames[1][0]).toBe('203');
    const req = JSON.parse(frames[1][1]);
    expect(req.orderId).toBe(11);
    expect(req.order).toMatchObject({ action: 'BUY', orderType: 'LMT', totalQuantity: '1', lmtPrice: 150.25, tif: 'GTC', outsideRth: true, includeEarly: true, transmit: true });
  });
});

describe('IBApi maxServerVersion', () => {
  it('offers a lower version range and then speaks that version', async () => {
    const { api, session } = await ready({ serverVersion: 193 }, 193);
    expect(session.versionRange).toBe('v176..193');
    expect(api.serverVersion).toBe(193);
    expect(session.frames[0]).toEqual(['71', '2', '121', '']);
  });
});

describe('IBApi between server versions 201 and 227', () => {
  it('sends text requests with a binary message id until their protobuf version (placeOrder at 202)', async () => {
    const { api, session } = await ready({ serverVersion: 202, protoReady: false });
    expect(session.frames[0][0]).toBe('71'); // START_API is protobuf only from 213
    api.placeOrder(11, stk, lmt);
    const frames = await session.waitFrames(2);
    expect(frames[1][0]).toBe('3');
    expect(frames[1]).toContain('150.25');
  });

  it('refuses an Early order below 228 without sending it', async () => {
    const { api, session } = await ready({ serverVersion: 227 });
    const err = nextEvent(api, EventName.error);
    api.placeOrder(11, stk, { ...lmt, includeEarly: true });
    const [e, , id] = await err;
    expect((e as Error).message).toMatch(/Early session/);
    expect(id).toBe(11);
    api.reqCurrentTime();
    const frames = await session.waitFrames(2);
    expect(frames.map((f) => f[0])).toEqual(['271', '249']);
  });
});
