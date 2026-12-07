import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomRecordsService } from '../.test-build/logic/RoomRecordsService.js';

test('safety guard passes all Roomers players with room, self and seating state, without observers', async () => {
  const sent = [];
  const data = { record: { tribeId: 7 }, report: { players: [] }, snapshot: { playersList: [{ userRid: 102683 }] } };
  const service = {
    data, userRID: 106914, target: { roomID: 806618 }, signal: new AbortController().signal,
    transport: { send: (...args) => sent.push(args) },
    refreshReport: async () => { data.report.players = [{ userRid: 102683, name: '在桌' }, { userRid: 108527, name: '离桌' }, { userRid: 106914, name: '本人' }]; },
  };
  await RoomRecordsService.prototype.safetyGuard.call(service);
  assert.deepEqual(sent, [['showPanel', { panelType: 'safetyGuard', props: {
    tribeId: 7, roomId: 806618, selfRandomId: 106914, playersError: false,
    reportPlayers: [{ randomId: 102683, name: '在桌', onTable: true }, { randomId: 108527, name: '离桌', onTable: false }, { randomId: 106914, name: '本人', onTable: false }],
  } }]]);
});
test('leaving the room while loading cannot open a stale safety panel', async () => {
  const controller = new AbortController();
  const sent = [];
  await RoomRecordsService.prototype.safetyGuard.call({
    data: { record: { tribeId: 7 } }, signal: controller.signal,
    refreshReport: async () => controller.abort(),
    transport: { send: (...args) => sent.push(args) },
  });
  assert.equal(sent.length, 0);
});
