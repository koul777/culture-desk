import test from 'node:test';
import assert from 'node:assert/strict';
import { handleCloudRequest } from '../server/cloud/handler.js';
import { offSchedule } from '../shared/schedule.js';
import { demoPoster, demoSnapshot } from '../scripts/demo-data.js';

const base = 'http://127.0.0.1:4318', snapshot = demoSnapshot(base);
const search = async (query: Record<string, string>) => (await handleCloudRequest(new Request(`${base}/api/performances?${new URLSearchParams({ from: snapshot.coverage!.from, to: snapshot.coverage!.to, ...query })}`),
  { env: {}, readonlyFallback: { load: async () => snapshot } })).json() as Promise<{ total: number; items: { title: string }[] }>;

test('the README examples hold in the made-up data', async () => {
  assert.equal((await search({})).total, 20);
  for (const q of ['우체국', '우 체국']) assert.deepEqual((await search({ q })).items.map(item => item.title), ['달빛 우체국']);
  assert.equal((await search({ q: '안동 뮤지컬' })).total, 0);
  assert.deepEqual((await search({ cities: 'andong', genre: '뮤지컬' })).items.map(item => item.title), ['달빛 우체국']);
});

test('on the next Tuesday some made-up runs have no performance, whatever day it is today', () => {
  const at = new Date(Date.now() + 9 * 3_600_000);
  do at.setUTCDate(at.getUTCDate() + 1); while (at.getUTCDay() !== 2);
  const tuesday = at.toISOString().slice(0, 10), running = snapshot.performances.filter(item => item.startDate <= tuesday && item.endDate >= tuesday);
  assert.ok(running.some(item => offSchedule(item, tuesday, tuesday)));
  assert.ok(running.some(item => !offSchedule(item, tuesday, tuesday)));
});

test('the demo shows no real poster and links to no real page', () => {
  for (const item of snapshot.performances) {
    assert.ok(item.poster.startsWith(`${base}/demo-poster/`));
    assert.equal(new URL(item.sourceUrl).hostname, 'example.invalid');
    assert.match(demoPoster(item.id)!, /지어낸 예시 포스터/);
  }
  assert.equal(demoPoster(0), null); assert.equal(demoPoster(Number.NaN), null);
});
