import test from 'node:test';
import assert from 'node:assert/strict';
import { pb, FakeTransport, outbound, record, snapshot } from './helpers/protocol-fixture.mjs';
import { getRoomLocation } from '../.test-build/logic/RoomLocation.js';
import { MxRoomHost } from '../.test-build/host/MxRoomHost.js';
import { SeatedRequest } from '../.test-build/net/requests/SeatedRequest.js';
import { i18nMgr } from '../.test-build/i18n/i18nMgr.js';

await i18nMgr.initLanguage();
i18nMgr.setLanguage('cn');
const target = { roomID: 1001, matchID: 0, roomType: 0 };
const tick = () => new Promise(resolve => setImmediate(resolve));
const position = (overrides = {}) => ({
  coords: { latitude: 22.5, longitude: 113.9, accuracy: 20 }, timestamp: Date.now(), ...overrides,
});
function mockGeolocation(t, geolocation) {
  const descriptor = Object.getOwnPropertyDescriptor(navigator, 'geolocation');
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: geolocation });
  t.after(() => descriptor
    ? Object.defineProperty(navigator, 'geolocation', descriptor)
    : delete navigator.geolocation);
}
function setup(t, { limited = true, enterReply, seatedReply } = {}) {
  const transport = new FakeTransport(), abort = new AbortController(), requests = [];
  const host = new MxRoomHost(transport, { runtime: pb, timeoutMs: 100, http: {
    baseUrl: 'https://test.invalid/api', fetch: async () => Response.json({ code: 0, data: {} }),
  } });
  transport.emit('enterTable', { token: 'test-token' });
  transport.onSend = (action, payload) => {
    if (action !== 'wsSend') return;
    const packet = outbound(payload.data);
    requests.push(packet);
    if (packet.code === pb.Code.MSG_R_ROOMS) {
      const response = new pb.ServerMessageRooms(), room = record();
      room.setLimitGpsOn(limited ? 1 : 0);
      response.setRpcId(pb.ClientMessageRooms.deserializeBinary(packet.body).getRpcId());
      response.setRoomsList([room]);
      transport.frame(packet.code, 0, 0, response);
    } else if (packet.code === pb.Code.MSG_D_ENTER_ROOM) {
      if (enterReply) enterReply(transport, packet);
      else {
        const state = snapshot(); state.getRoomInfo().setLimitGps(limited);
        transport.frame(packet.code, 1001, 0, state);
      }
    } else if (packet.code === pb.Code.MSG_D_SYNC_ENTER) {
      transport.frame(packet.code, 1001, 0, snapshot(true));
    } else if (packet.code === pb.Code.MSG_D_SEATED) seatedReply?.(transport, packet);
  };
  t.after(() => { abort.abort(); host.destroy(); });
  return { host, transport, abort, requests };
}

test('restricted cash entry sends real GPS in the serialized EnterRoom packet; reconnect retains SyncEnter', async t => {
  let calls = 0;
  mockGeolocation(t, { getCurrentPosition(success, _failure, options) {
    calls++;
    assert.deepEqual(options, { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 });
    success(position());
  } });
  const c = setup(t);
  await c.host.enter(target, c.abort.signal, () => {});
  const request = pb.ClientMessageEnterRoom.deserializeBinary(c.requests.find(p => p.code === 1002).body);
  assert.deepEqual(request.getGps().toObject(), { longitude: '113.9', latitude: '22.5' });
  assert.equal(request.getWantSeat(), pb.Def.WantSeatType.WST_BOTH);
  c.transport.emit('wsReconnected', {});
  await tick(); await tick();
  assert.equal(c.requests.at(-1).code, pb.Code.MSG_D_SYNC_ENTER);
  assert.equal(calls, 1);
});

test('cash rooms without GPS restriction do not request browser location', async t => {
  mockGeolocation(t, { getCurrentPosition() { assert.fail('unexpected location prompt'); } });
  const c = setup(t, { limited: false });
  await c.host.enter(target, c.abort.signal, () => {});
  assert.deepEqual(c.requests.map(p => p.code), [202, 1002]);
});

for (const code of [1, 2, 3]) {
  test(`location failure ${code} blocks restricted entry before an empty GPS packet is sent; retry gets a fresh position`, async t => {
    let calls = 0;
    mockGeolocation(t, { getCurrentPosition(success, failure) {
      if (++calls === 1) failure({ code }); else success(position());
    } });
    const c = setup(t);
    await assert.rejects(c.host.enter(target, c.abort.signal, () => {}), /精准定位/);
    assert.deepEqual(c.requests.map(p => p.code), [202]);
    await c.host.enter(target, c.abort.signal, () => {});
    assert.equal(calls, 2);
    assert.equal(c.requests.at(-1).code, 1002);
  });
}

test('unsupported location API blocks restricted entry', async t => {
  mockGeolocation(t, undefined);
  const c = setup(t);
  await assert.rejects(c.host.enter(target, c.abort.signal, () => {}), /精准定位/);
  assert.deepEqual(c.requests.map(p => p.code), [202]);
});

for (const cancel of ['abort', 'account']) {
  test(`late location result after ${cancel} cannot enter the old room`, async t => {
    let finish;
    mockGeolocation(t, { getCurrentPosition(success) { finish = success; } });
    const c = setup(t), entering = c.host.enter(target, c.abort.signal, () => {});
    await tick();
    assert.equal(typeof finish, 'function');
    if (cancel === 'abort') c.abort.abort();
    else c.transport.emit('syncToken', { token: 'new-account-token' });
    const rejected = assert.rejects(entering, { name: 'AbortError' });
    finish(position());
    await rejected;
    assert.deepEqual(c.requests.map(p => p.code), [202]);
  });
}

test('location timeout is bounded even if the browser never invokes either callback', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pending = getRoomLocation(new AbortController().signal, { getCurrentPosition() {} });
  const rejected = assert.rejects(pending, /精准定位/);
  t.mock.timers.tick(10000);
  await rejected;
});

test('invalid, stale, future or imprecise coordinates are rejected; valid zero coordinates are preserved', async () => {
  const invalid = [
    { coords: { latitude: NaN, longitude: 113, accuracy: 20 } },
    { coords: { latitude: 91, longitude: 113, accuracy: 20 } },
    { coords: { latitude: 22, longitude: 181, accuracy: 20 } },
    ...[-1, 51, NaN].map(accuracy => ({ coords: { latitude: 22, longitude: 113, accuracy } })),
    ...[0, NaN, Date.now() + 60000, Date.now() - 300001].map(timestamp => ({ timestamp })),
  ];
  for (const value of invalid) {
    await assert.rejects(getRoomLocation(new AbortController().signal, {
      getCurrentPosition: success => success(position(value)),
    }), /精准定位/);
  }
  assert.deepEqual(await getRoomLocation(new AbortController().signal, {
    getCurrentPosition: success => success(position({ coords: { latitude: 0, longitude: 0, accuracy: 50 } })),
  }), { latitude: '0', longitude: '0' });
});

test('a synchronous location API error becomes the existing localized location prompt', async () => {
  await assert.rejects(getRoomLocation(new AbortController().signal, {
    getCurrentPosition() { throw new Error('permission policy'); },
  }), /精准定位/);
});

for (const [status, message] of [[31027, 'IP相同，无法坐下'], [31028, 'GPS位置相近，无法坐下']]) {
  for (const errorPacket of [false, true]) {
    test(`IP/GPS restriction ${status} is shown from ${errorPacket ? 'Error(99)' : 'Seated status'} and does not change the seat`, async t => {
      const c = setup(t, { limited: false, seatedReply(transport, packet) {
        const response = errorPacket ? new pb.ServerMessageError() : new pb.ServerMessageSeated();
        response.setStatus(status);
        transport.frame(errorPacket ? 99 : packet.code, 1001, 0, response);
      } });
      await c.host.enter(target, c.abort.signal, () => {});
      const previous = structuredClone(c.host.roomData.snapshot.myInfo);
      await assert.rejects(new SeatedRequest(c.host.client, pb).execute(
        target, new pb.ClientMessageSeated().toObject(), c.abort.signal,
      ), error => error.message === message);
      assert.deepEqual(c.host.roomData.snapshot.myInfo, previous);
    });
  }
}

test('entry preserves the server IP restriction reason instead of reporting only packet 99', async t => {
  const c = setup(t, { limited: false, enterReply(transport) {
    const error = new pb.ServerMessageError(); error.setStatus(31027);
    transport.frame(99, 1001, 0, error);
  } });
  await assert.rejects(c.host.enter(target, c.abort.signal, () => {}), /IP相同，无法坐下/);
});
