import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { koreaTime } from '../server/dates.js';
import { Store } from '../server/store.js';
import { exportWorkbook, markTwins } from '../server/export.js';
import { handleCloudRequest } from '../server/cloud/handler.js';
import { applyCollectionFailure } from '../server/worker.js';
import { hydrateReadonlySnapshot, insertPublicSnapshot, readPublicSnapshot, type PublicReadonlySnapshot } from '../server/cloud/readonly-fallback.js';
import { buildPublicFallback } from '../scripts/build-public-fallback.js';
import { inferPriceType } from '../server/providers/classify.js';
import { NATIONAL_CITIES, regionFromAddress } from '../server/providers/cities.js';
import { stripHtml } from '../server/providers/text.js';
import { dailyLabel, nextRefreshAt, refreshPresentation, refreshStopped, staleDays, type AutomaticRefresh } from '../web/lib/automatic-refresh.js';

const snapshotAt = '2026-10-17T02:48:36.917Z';
const row = (id: number, title: string, venue: string, age: string) => ({
  id, source: 'kopis' as const, sourceId: `TEST_PRACTICAL_${id}`, title, venue, age, cityId: 'andong', startDate: '2020-01-01', endDate: '2020-01-02',
  genre: '음악' as const, sourceGenre: '', address: '', poster: '', sourceUrl: '', price: '', priceType: 'unknown' as const, runtime: '', cast: '',
  producer: '', organizer: '', contact: '', schedule: '', description: '', status: '', detailState: 'complete' as const,
  classification: 'performance' as const, reviewReason: '', updatedAt: '2026-10-17T02:29:08.789Z',
});
const snapshot: PublicReadonlySnapshot = { version: 1, snapshotAt, performances: [
  row(1, 'TEST 호두까기인형', '안동문화예술의전당', '만 8세 이상'), row(2, 'TEST 호두까기 인형', '문화 예술의 전당', '만 18세 이상'),
  row(3, 'TEST <별 &quot;하나&quot;> 신현필&times;고희안 &#39;밤&#39;', 'TEST 극장', '48개월 이상'), row(4, 'TEST 이야기 콘', '서트홀', '전체 관람가'),
] };
const options = { env: {}, readonlyFallback: { load: async () => snapshot } };
const get = (path: string, query: Record<string, string>) => handleCloudRequest(new Request(`http://localhost${path}?${new URLSearchParams(query)}`), options);
const ids = async (query: Record<string, string>) => ((await (await get('/api/performances', query)).json()).items as { id: number }[]).map(item => item.id).sort();

test('keywords ignore spacing, combine words, and stay within the title or venue', async () => {
  for (const q of ['예술의전당', '예술의 전당', '호두까기인형', '호두까기 인형']) assert.deepEqual(await ids({ q }), [1, 2], q);
  assert.deepEqual(await ids({ q: '안동 예술의전당' }), [1]);
  assert.deepEqual(await ids({ q: '콘서트' }), [], 'a word must not join a title to a venue');
  assert.deepEqual(await ids({ q: '   ' }), [1, 2, 3, 4]);
  assert.deepEqual(await ids({ q: 'TEST 호두까기 인형 1 2 3 4 5 6 7' }), []);
  assert.deepEqual(await ids({ q: '안동 예술의 전당 T E S TEST 호두 까기 인 형' }), [1], 'more than eight words still search the title and the venue');
});

test('a numeric age is compared as a whole number', async () => {
  assert.deepEqual(await ids({ age: '8세' }), [1]);
  assert.deepEqual(await ids({ age: '만8세' }), [1]);
  assert.deepEqual(await ids({ age: '18세' }), [2]);
  assert.deepEqual(await ids({ age: '8' }), [1]);
  assert.deepEqual(await ids({ age: '전체' }), [4]);
  assert.deepEqual(await ids({ age: '8*' }), []);
});

test('a performance belongs to the district of its venue address', async () => {
  const region = (sido: string, sigungu: string) => NATIONAL_CITIES.find(city => city.sido === sido && city.sigungu === sigungu)!.id;
  const listed = region('서울특별시', '중구'), actual = region('서울특별시', '영등포구'), address = '서울특별시 영등포구 경인로 846';
  assert.equal(regionFromAddress(listed, address), actual);
  // Unusable, former or other-province names leave the collected region alone.
  for (const text of ['', '서울', '서울특별시', '부산광역시 영도구 태종로 1', '서울특별시 없는구 1']) assert.equal(regionFromAddress(listed, text), listed, text);
  assert.equal(regionFromAddress(region('인천광역시', '미추홀구'), '인천광역시 남구 수봉안길 78'), region('인천광역시', '미추홀구'));
  const published = { ...snapshot, performances: [{ ...row(1, 'TEST 라푼젤', '롯데백화점 [영등포]', ''), cityId: listed, address }] };
  const found = async (cities: string) => (await (await handleCloudRequest(new Request(`http://localhost/api/performances?cities=${cities}`), { env: {}, readonlyFallback: { load: async () => published } })).json()).total;
  assert.deepEqual([await found(actual), await found(listed)], [1, 0]);
  const store = new Store(':memory:', NATIONAL_CITIES), { id: _id, updatedAt: _updatedAt, ...kept } = published.performances[0], item = { ...kept, raw: null };
  store.upsert(item);
  store.upsert({ ...item, address: '', detailState: 'pending' }); // The next list refresh names the wrong district again.
  assert.equal(store.search({ cities: actual }).total, 1);
  assert.equal(store.search({ cities: listed }).total, 0);
  store.close();
});

test('unknown region or genre codes are errors, not an empty region', async () => {
  for (const query of [{ cities: 'andong,nowhere' }, { genre: '발레단' }] as Record<string, string>[]) {
    for (const path of ['/api/performances', '/api/map', '/api/export.xlsx']) assert.equal((await get(path, query)).status, 400);
  }
});

test('character codes are decoded in new and previously published titles', async () => {
  assert.equal((await (await get('/api/performances/3', {})).json()).title, 'TEST <별 "하나"> 신현필×고희안 \'밤\'');
  assert.deepEqual(await ids({ q: '신현필×고희안' }), [3]);
  assert.equal(stripHtml('연극 &lt;햄릿&gt; <b>&ldquo;특별&rdquo;</b> Matin&eacute;e &unknown;'), '연극 <햄릿> \u201c특별\u201d Matinée &unknown;');
  assert.equal(stripHtml('&#x27;A&#x27; &amp; &#9999999999;'), "'A' & &#9999999999;");
});

test('the workbook states when the data was collected, in Korea time and words', async () => {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(await (await get('/api/export.xlsx', { cities: 'andong', age: '8세' })).arrayBuffer()) as any);
  const list = workbook.getWorksheet('공연 목록')!, evidence = workbook.getWorksheet('조회 근거')!;
  assert.equal(list.getCell('R2').value, '2026-10-17 11:29');
  assert.equal(list.getCell('S2').value, '종료');
  assert.equal(evidence.getCell('B15').value, '지역: 경상북도 안동시 / 기간: 처음 ~ 끝 / 관람 연령: 8세');
  assert.match(String(evidence.getCell('B16').value), /^2026-10-17 11:48 \(한국 시간\)/);
  assert.equal(koreaTime('2026-12-31T15:00:00Z'), '2027-01-01 00:00');
});

test('a refresh without any record for 36 hours is shown as stopped, with no next run promised', () => {
  const refresh: AutomaticRefresh = { enabled: true, status: 'retry_wait', day: null, from: null, to: null, lastSuccessAt: snapshotAt, updatedAt: snapshotAt,
    counts: null, error: null, schedule: { timezone: 'Asia/Seoul', primary: '04:17', retries: ['06:47'] } };
  const at = Date.parse(snapshotAt), later = at + 68 * 86_400_000;
  assert.equal(refreshStopped(refresh, at + 36 * 3_600_000), false);
  assert.equal(refreshStopped(refresh, later), true);
  assert.equal(refreshPresentation(refresh, later).label, '갱신 멈춤');
  assert.equal(nextRefreshAt(refresh, later), null);
  assert.equal(staleDays(snapshotAt, later), 68);
  assert.equal(staleDays(snapshotAt, at + 3_600_000), null);
  // The menu and the source table must not keep saying "daily" beside a stopped or failing refresh.
  assert.equal(dailyLabel(refresh, at + 3_600_000).label, '매일 갱신');
  assert.equal(dailyLabel(refresh, later).label, '갱신 멈춤');
  assert.equal(dailyLabel({ ...refresh, status: 'failed', updatedAt: new Date(later).toISOString() }, later).label, '갱신 확인 필요');
  assert.equal(dailyLabel({ ...refresh, status: 'failed', lastSuccessAt: null }, at + 3_600_000).label, '갱신 확인 필요');
});

test('a free band beside a charge does not make a performance free', () => {
  for (const price of ['일반 3만원, 36개월 미만 0원', '일반 3만 원, 장애인 무료', '일반석 35,000, 유아 무료', '전석 20,000원', '무료(예약금 5천원)', '전석 10,000원(주차 무료)', '주차 2시간 무료, 전석 10,000원', '주차 무료 관람료 30,000원', '(주차 무료, 관람료 30,000원)', '유료', '전석 5000', '전석 2만', '일반 2만, 어린이 무료', '전석 5,000원, 주차 10분당 500원']) assert.equal(inferPriceType(price), 'paid', price);
  for (const price of ['전석 무료', '0원', '전석 0원(무료)', '전석 무료(선착순 1,000명)', '무료(선착순 1,000여 명)', '무료 / 1,200석', '입장 무료(주차료 1,000원)', '입장 무료, 주차요금 1시간 무료 이후 10분당 500원', '무료, 주차 2천원', '무료 (주차요금 별도 3,000원)', '무료 (주차요금: 3,000원)', '무료 (주차 1시간 1,000원, 추가 10분당 500원)', '무료(주차 유료)']) assert.equal(inferPriceType(price), 'free', price);
  for (const price of ['', '미정', '전석 초대', '사전예약 필수(1인 2매)', '20세 이상, 선착순 300명', '2026년 12월 예매 시작', '전화 문의 02-123-4567']) assert.equal(inferPriceType(price), 'unknown', price);
});

test('downloads of one day are named after their conditions', async () => {
  const name = async (query: Record<string, string>) => {
    const header = (await handleCloudRequest(new Request(`http://localhost/api/export.xlsx?${new URLSearchParams(query)}`), { env: {} })).headers.get('content-disposition')!;
    assert.match(header, /^[\x20-\x7e]+$/, 'a header holds ASCII only');
    return decodeURIComponent(header.split("filename*=UTF-8''")[1]);
  };
  const month = { from: '2026-12-01', to: '2026-12-31' };
  assert.match(await name({ cities: 'andong', ...month }), /^공연목록_경상북도 안동시_2026-12-01~2026-12-31_\d{4}-\d{2}-\d{2} 수집\.xlsx$/);
  assert.match(await name({ cities: 'andong,gongju', price: 'free', ...month }), /^공연목록_경상북도 안동시 외 1곳_무료_/);
  assert.match(await name({ q: 'a/b:"c"*?|\\ <d>', ...month }), /^공연목록_전국_a b c d_/);
  assert.match(await name({ q: `${'가'.repeat(19)}😀😀`, ...month }), /_가{19}😀_2026/u);
  assert.match(await name({ q: '\u202Exslx\u200b.exe', age: '9'.repeat(100), ...month }), /^공연목록_전국_xslx \.exe_관람 연령 9{20}_2026/);
});

test('a performance is not marked as gone by a region that never listed it, nor after it is listed again', () => {
  const at = '2026-10-17T02:00:00.000Z', seoul = (name: string) => NATIONAL_CITIES.find(city => city.name === name && city.sido === '서울특별시')!.id, listing = seoul('중구'), actual = seoul('영등포구');
  const row = (changes: object = {}) => ({ source: 'kopis', sourceId: 'PF1', title: 'TEST 공연', cityId: listing, startDate: '2026-12-10', endDate: '2026-12-31', genre: '음악', sourceGenre: '', venue: '', address: '', poster: '',
    sourceUrl: '', price: '', priceType: 'unknown', age: '', runtime: '', cast: '', producer: '', organizer: '', contact: '', schedule: '', description: '', status: '', detailState: 'pending', classification: 'performance',
    reviewReason: '', raw: null, ...changes }) as never;
  const collect = (store: Store, city: string, ...items: never[]) => { const run = store.createRun('kopis', city, '2026-12-01', '2027-02-28'); for (const item of items) store.upsert(item, run); store.setRunState(run, 'complete'); };
  const store = new Store(':memory:', NATIONAL_CITIES);
  // KOPIS lists this venue under 중구 although its address is in 영등포구.
  collect(store, listing, row()); store.upsert({ ...store.internal('kopis', 'PF1')!, address: '서울특별시 영등포구 경인로 846', detailState: 'complete' }); store.db.exec(`UPDATE performances SET updated_at='${at}'`);
  collect(store, actual);
  const item = store.item(1)!; assert.equal(item.cityId, actual); assert.equal(item.unlisted, undefined); assert.equal('listedIn' in item, false);
  // Reading the detail again starts from the stored row, whose region is already corrected.
  store.upsert({ ...store.internal('kopis', 'PF1')! }); store.db.exec(`UPDATE performances SET updated_at='${at}'`); assert.equal(store.item(1)!.unlisted, undefined); store.close();

  const restored = new Store(':memory:', NATIONAL_CITIES);
  insertPublicSnapshot(restored, { version: 1, snapshotAt: at, performances: [{ ...(row({ detailState: 'complete', cityId: actual }) as object), id: 1, updatedAt: at, unlisted: true }] as never });
  assert.equal(restored.item(1)!.unlisted, true);
  collect(restored, actual, row({ cityId: actual })); assert.equal(restored.item(1)!.unlisted, undefined); restored.close();
});

test('a repeated selection in an address is refused as input, not taken for a database failure', async () => {
  let reads = 0;
  const store = new Store(':memory:', NATIONAL_CITIES), repository = { withStore: async (_write: boolean, operation: (store: Store) => Promise<unknown>) => { reads++; return operation(store); } } as never;
  const ask = (path: string) => handleCloudRequest(new Request(`http://localhost${path}`), { env: { CULTURE_DATA_SOURCE: 'database' }, repository, readonlyFallback: { load: async () => undefined } });
  const refused = await ask('/api/export.xlsx?ids=1&ids=2');
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).error, /다시 선택/);
  assert.equal((await ask('/api/performances')).status, 200, 'the next reader still reaches the database');
  assert.equal(reads, 2);
  store.close();
});

test('a detail that cannot be read again keeps the time it was last read', () => {
  const store = new Store(':memory:', NATIONAL_CITIES);
  const item = { source: 'kopis', sourceId: 'PF1', title: 'TEST', cityId: 'andong', startDate: '2026-12-01', endDate: '2026-12-31', genre: '음악', sourceGenre: '', venue: '', address: '', poster: '', sourceUrl: '',
    price: '', priceType: 'unknown', age: '', runtime: '', cast: '', producer: '', organizer: '', contact: '', schedule: '', description: '', status: '', classification: 'performance', reviewReason: '' };
  store.upsert({ ...item, detailState: 'complete', cast: 'TEST 출연진' } as never);
  store.db.exec("UPDATE performances SET updated_at='2026-10-17T00:00:00.000Z'; UPDATE performance_sources SET updated_at='2026-10-17T00:00:00.000Z'");
  store.upsert({ ...item, detailState: 'pending', endDate: '2027-01-10' } as never);
  const run_id = store.createRun('kopis', 'andong', '2026-12-01', '2026-12-31'), task = { id: 1, run_id, kind: 'detail', source: 'kopis', source_id: 'PF1', attempts: 3 } as never;
  const row = () => { const { cast, endDate, detailState, updatedAt } = store.search({}).items[0]; return { cast, endDate, detailState, old: updatedAt === '2026-10-17T00:00:00.000Z' }; };
  // The dates are new, but the detail beside them has not been read again.
  assert.deepEqual(row(), { cast: 'TEST 출연진', endDate: '2027-01-10', detailState: 'complete', old: true });
  applyCollectionFailure(store, task, new Error('TEST'));
  assert.deepEqual(row(), { cast: 'TEST 출연진', endDate: '2027-01-10', detailState: 'complete', old: true });
  store.upsert({ ...item, detailState: 'complete', cast: 'TEST 새 출연진', endDate: '2027-01-10' } as never);
  assert.deepEqual(row(), { cast: 'TEST 새 출연진', endDate: '2027-01-10', detailState: 'complete', old: false });
  store.close();
});

test('the published file marks what a later collection did not list, and dates a row by its detail', async t => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'culture-age-')); t.after(() => rmSync(directory, { recursive: true, force: true }));
  const input = path.join(directory, 'production.db'), output = path.join(directory, 'public-snapshot.json'), first = '2026-10-17T02:00:00.000Z';
  const row = (sourceId: string, changes: object = {}) => ({ source: 'kopis', sourceId, title: `TEST ${sourceId}`, cityId: 'andong', startDate: '2026-12-01', endDate: '2026-12-31', genre: '음악', sourceGenre: '', venue: '',
    address: '', poster: '', sourceUrl: '', price: '', priceType: 'unknown', age: '', runtime: '', cast: 'TEST 첫 출연진', producer: '', organizer: '', contact: '', schedule: '', description: '', status: '',
    detailState: 'complete', classification: 'performance', reviewReason: '', raw: null, ...changes }) as never;
  const work = <T>(change: (store: Store) => T) => { const store = new Store(input, NATIONAL_CITIES); try { return change(store); } finally { store.close(); } };
  const published = async () => { buildPublicFallback({ input, output, snapshotAt: new Date().toISOString() }); return hydrateReadonlySnapshot(await readPublicSnapshot(output)).store; };
  const seen = (store: Store) => Object.fromEntries(store.search({}).items.map(item => [item.sourceId, [item.endDate, item.cast, item.updatedAt === first ? '첫 수집' : '새 수집', item.unlisted ? '없음' : '']]));
  work(store => { // PF3 ended before the period of the next collection.
    for (const item of [row('PF1'), row('PF2'), row('PF3', { startDate: '2026-11-01', endDate: '2026-11-30' })]) store.upsert(item);
    store.db.exec(`UPDATE performances SET updated_at='${first}'; UPDATE performance_sources SET updated_at='${first}'`);
  });
  const run = work(store => { const id = store.createRun('kopis', 'andong', '2026-12-01', '2027-03-02'); store.upsert(row('PF1', { detailState: 'pending', cast: '', endDate: '2027-01-10' }), id); return id; });
  // An unfinished collection is published too. It proves nothing about the rows it has not reached.
  assert.deepEqual(seen(await published()), { PF1: ['2027-01-10', 'TEST 첫 출연진', '첫 수집', ''], PF2: ['2026-12-31', 'TEST 첫 출연진', '첫 수집', ''], PF3: ['2026-11-30', 'TEST 첫 출연진', '첫 수집', ''] });
  work(store => { store.upsert(row('PF1', { cast: 'TEST 새 출연진', endDate: '2027-01-10' }), run); store.setRunState(run, 'complete'); });
  const store = await published();
  assert.deepEqual(seen(store), { PF1: ['2027-01-10', 'TEST 새 출연진', '새 수집', ''], PF2: ['2026-12-31', 'TEST 첫 출연진', '첫 수집', '없음'], PF3: ['2026-11-30', 'TEST 첫 출연진', '첫 수집', ''] });
  assert.equal(store.item(2)!.unlisted, true);
  const book = new ExcelJS.Workbook(); await book.xlsx.load(await exportWorkbook(store, {}) as never);
  const list = book.getWorksheet('공연 목록')!, states = [2, 3, 4].map(number => `${list.getCell(number, 2).value} ${list.getCell(number, 17).value}`).sort();
  assert.deepEqual(states, ['TEST PF1 수집 완료', 'TEST PF2 최근 수집에 없음', 'TEST PF3 수집 완료']);
  assert.ok(book.getWorksheet('조회 근거')!.getSheetValues().some(values => Array.isArray(values) && values[1] === '최근 수집에 없음' && String(values[2]).startsWith('1행은')));
  store.close();
});

test('works named in angle brackets keep their title, and markup is still removed', () => {
  for (const title of ['연극 <햄릿>', '연극 <PAWN>', '콘서트 <I LOVE YOU>', '<Colors : 리듬의 색채>', '<b만한 이야기>']) assert.equal(stripHtml(title), title);
  assert.equal(stripHtml('호두까기<br class="line">인형<br clear=all>'), '호두까기 인형');
  assert.equal(stripHtml('<p class="a">첫 줄</p><P>둘째<br/>줄</P><!-- 숨김 --><a href="https://example.com">링크</a><script>alert(1)</script>'), '첫 줄 둘째 줄 링크');
});

test('adjoining collections certify a period together, and an open-ended period is never certified', () => {
  const city = { id: 'andong', name: '안동', sido: '경상북도', sigungu: '안동시', kopisSido: '47', kopisSigungu: '4717' };
  const store = new Store(':memory:', [city as never]);
  const run = (from: string, to: string, state = 'complete') => store.db.prepare("INSERT INTO sync_runs(source,city_id,from_date,to_date,state,created_at,updated_at,detail_only) VALUES('kopis','andong',?,?,?,'x','x',0)").run(from, to, state);
  const partial = (from?: string, to?: string) => store.search({ cities: 'andong', source: 'kopis', ...(from ? { from } : {}), ...(to ? { to } : {}) }).partial;
  run('2026-12-01', '2026-12-15'); run('2026-12-17', '2026-12-31');
  assert.equal(partial('2026-12-01', '2026-12-31'), true, 'the 16th was never collected');
  run('2026-12-16', '2026-12-16');
  assert.equal(partial('2026-12-01', '2026-12-31'), false, 'three adjoining runs');
  assert.equal(partial('2026-12-01', '2027-01-01'), true);
  run('2026-12-10', '2026-12-11', 'partial');
  assert.equal(partial('2026-12-01', '2026-12-31'), true, 'an unfinished run in the period keeps it open');
  run('2026-12-01', '2026-12-31');
  assert.equal(partial('2026-12-01', '2026-12-31'), false);
  assert.equal(store.search({ cities: 'andong,andong', source: 'kopis', from: '2026-12-01', to: '2026-12-31' }).partial, false, 'a region named twice is one region');
  for (const [from, to] of [[], ['2026-12-01'], [undefined, '2026-12-31'], ['2027-02-01']] as (string | undefined)[][]) assert.equal(partial(from, to), true, `${from} ~ ${to}`);
  store.close();
});

test('a running nationwide refresh does not read the run history of every region', () => {
  const store = new Store(':memory:', NATIONAL_CITIES);
  const add = store.db.prepare("INSERT INTO sync_runs(source,city_id,from_date,to_date,state,created_at,updated_at,detail_only) VALUES(?,?,'2026-12-01','2026-12-31',?,'x','x',0)");
  for (const { id } of NATIONAL_CITIES) for (const source of ['kopis', 'culture']) for (const state of ['complete', 'running']) add.run(source, id, state);
  const prepare = store.db.prepare.bind(store.db);
  let reads = 0;
  store.db.prepare = (sql: string) => { if (sql.includes('sync_runs') && !sql.includes('AS unlisted')) reads++; return prepare(sql); };
  assert.equal(store.search({ from: '2026-12-01', to: '2026-12-31' }).partial, true);
  assert.ok(reads <= 2, `${reads} reads of the run history`);
  store.close();
});

test('collecting a failed period again in parts closes it, as one later run does', () => {
  const city = { id: 'andong', name: '안동', sido: '경상북도', sigungu: '안동시', kopisSido: '47', kopisSigungu: '4717' };
  const store = new Store(':memory:', [city as never]);
  const run = (from: string, to: string, state = 'complete') => store.db.prepare("INSERT INTO sync_runs(source,city_id,from_date,to_date,state,created_at,updated_at,detail_only) VALUES('kopis','andong',?,?,?,'x','x',0)").run(from, to, state);
  const partial = () => store.search({ cities: 'andong', source: 'kopis', from: '2026-12-01', to: '2026-12-31' }).partial;
  run('2026-12-01', '2026-12-31', 'partial'); run('2026-12-01', '2026-12-15');
  assert.equal(partial(), true, 'the second half still rests on the failed run');
  run('2026-12-16', '2026-12-31');
  assert.equal(partial(), false);
  run('2026-12-20', '2026-12-20', 'queued');
  assert.equal(partial(), true, 'a later unfinished day reopens the period');
  run('2026-12-16', '2026-12-31');
  assert.equal(partial(), false);
  store.close();
});

test('a published workbook names the period that was collected', async () => {
  const covered = { ...snapshot, coverage: { from: '2026-10-01', to: '2027-01-17', pairs: ['kopis:andong', 'culture:andong'] } };
  const status = async (query: Record<string, string>) => {
    const workbook = new ExcelJS.Workbook();
    const response = await handleCloudRequest(new Request(`http://localhost/api/export.xlsx?${new URLSearchParams({ cities: 'andong', ...query })}`), { env: {}, readonlyFallback: { load: async () => covered } });
    await workbook.xlsx.load(Buffer.from(await response.arrayBuffer()) as any);
    return String(workbook.getWorksheet('조회 근거')!.getCell('B5').value);
  };
  assert.equal(await status({ from: '2026-12-01', to: '2026-12-31' }), '선택 범위 수집 완료');
  for (const query of [{ from: '2026-12-01', to: '2027-03-24' }, { from: '2027-02-01', to: '2027-03-24' }, {}]) assert.match(await status(query as Record<string, string>), /^부분 자료: 2026-10-01 ~ 2027-01-17에 하루라도 하는 공연만 수집/);
});

test('two halls of one building are not counted as the same performance', () => {
  const mark = (kopis: string, culture: string) => markTwins([row(1, 'TEST 신년음악회', kopis, ''), { ...row(2, 'TEST 신년음악회', culture, ''), source: 'culture' }], () => '')[0];
  for (const [kopis, culture] of [['안동문화예술의전당 (웅부홀)', '안동문화예술의전당 웅부홀'], ['안동문화예술의전당 (웅부홀)', '안동문화예술의전당'], ['예술의전당 [서울] (IBK챔버홀)', '예술의전당 IBK기업은행챔버홀'],
    ['강릉아트센터 (구. 강릉문화예술관) (사임당홀 (대공연장) )', '강릉아트센터 사임당홀'], ['대학로 TOM(티오엠) (1관)', '티오엠 1관'],
    ['예스24 스테이지(구. DCF대명문화공장) (3관(구. 수현재씨어터))', '예스24 스테이지 3관'], ['살롱드 파주 (살롱드 파주 )', '살롱드 파주 (구.바움아트센터)'],
    ['다케이씨어터 (구. 창조소극장) (다케이씨어터 (구. 창조소극장) )', '창조소극장 (구. 민아트홀)']]) assert.equal(mark(kopis, culture), 'same', `${kopis} / ${culture}`);
  for (const [kopis, culture] of [['안동문화예술의전당 (웅부홀)', '안동문화예술의전당 백조홀'], ['예술의전당 [서울] (콘서트홀)', '예술의전당 IBK기업은행챔버홀'], ['하늘아트센터 (대극장)', '바다문화회관 대극장'], ['대학로 TOM(티오엠) (1관)', '예스24 스테이지 1관'], ['LG아트센터 서울 (LG SIGNATURE홀)', 'LG아트센터 서울 (U+ 스테이지)'], ['국립극장 (해오름극장)', '국립극장 달오름 극장'],
    ['대학로예술극장', '대학로자유극장'], ['대학로 TOM(티오엠) (1관)', '대학로예술극장 1관'], ['평택시남부문예회관 (대공연장)', '평택남부문화예술회관'], ['', 'TEST 극장']]) assert.equal(mark(kopis, culture), 'venue', `${kopis} / ${culture}`);
});

test('the workbook marks a performance listed by both sources and keeps both rows', async () => {
  const twins = [
    row(1, 'TEST 더 레시피 [안동]', '한국문화테마파크 (전통극 극장)', ''), { ...row(2, '[안동] TEST 더 레시피', '한국문화테마파크 전통극 극장', ''), source: 'culture' as const },
    { ...row(3, '[안동] TEST 더 레시피', '한국문화테마파크', ''), source: 'culture' as const, startDate: '2020-01-02' },
    row(4, 'TEST 단독 공연', 'TEST 극장', ''),
    row(7, 'TEST 뮤지컬 [백설공주]', 'TEST 극장', ''), { ...row(8, 'TEST 뮤지컬 [신데렐라]', 'TEST 극장', ''), source: 'culture' as const },
    row(9, 'TEST 신년음악회', '하늘극장', ''), { ...row(10, 'TEST 신년음악회 [대학로]', '바다홀', ''), source: 'culture' as const }, { ...row(5, '★', 'TEST 극장', ''), source: 'culture' as const }, row(6, '☆', 'TEST 극장', ''),
  ];
  const response = await handleCloudRequest(new Request('http://localhost/api/export.xlsx?cities=andong'), { env: {}, readonlyFallback: { load: async () => ({ ...snapshot, performances: twins }) } });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(await response.arrayBuffer()) as any);
  const list = workbook.getWorksheet('공연 목록')!, marks: Record<string, unknown> = {};
  for (let line = 2; line <= list.rowCount; line++) marks[`${list.getCell(`O${line}`).value} ${list.getCell(`B${line}`).value} ${(list.getCell(`C${line}`).value as Date).toISOString().slice(0, 10)}`] = list.getCell(`T${line}`).value || '';
  assert.deepEqual(marks, {
    'KOPIS TEST 더 레시피 [안동] 2020-01-01': '문화포털에도 있음', '문화포털 [안동] TEST 더 레시피 2020-01-01': 'KOPIS에도 있음',
    '문화포털 [안동] TEST 더 레시피 2020-01-02': '', 'KOPIS TEST 단독 공연 2020-01-01': '',
    'KOPIS TEST 뮤지컬 [백설공주] 2020-01-01': '', '문화포털 TEST 뮤지컬 [신데렐라] 2020-01-01': '',
    'KOPIS TEST 신년음악회 2020-01-01': '확인 필요: 문화포털에도 있음(공연장 이름 다름)', '문화포털 TEST 신년음악회 [대학로] 2020-01-01': '확인 필요: KOPIS에도 있음(공연장 이름 다름)',
    '문화포털 ★ 2020-01-01': '', 'KOPIS ☆ 2020-01-01': '',
  });
  const guide = String(workbook.getWorksheet('조회 근거')!.getCell('B17').value);
  assert.match(guide, /^문화포털 1행은 KOPIS에도.*다른 1행은 '확인 필요'/);
  assert.ok(guide.includes(`'${list.getCell('T1').value}' 칸`), 'the guidance names the column that holds the marks');
});

test('source links open from the workbook, and an address Excel would reject stays as text', async () => {
  const urls = ['https://www.kopis.or.kr/por/db/pblprfr/pblprfrView.do?menuId=MNU_00020&mt20Id=PF1', 'https://example.or.kr/공연 안내?no=1', 'http://[TEST', 'javascript:alert(1)', ''];
  const performances = urls.map((sourceUrl, i) => ({ ...row(i + 1, `TEST 링크 ${i}`, 'TEST 극장', ''), sourceUrl }));
  const response = await handleCloudRequest(new Request('http://localhost/api/export.xlsx?cities=andong'), { env: {}, readonlyFallback: { load: async () => ({ ...snapshot, performances }) } });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(await response.arrayBuffer()) as any);
  const list = workbook.getWorksheet('공연 목록')!, seen: Record<string, unknown[]> = {};
  for (let line = 2; line <= list.rowCount; line++) { const cell = list.getCell(`P${line}`); seen[String(list.getCell(`B${line}`).value)] = [cell.text, cell.hyperlink]; }
  assert.deepEqual(seen, {
    'TEST 링크 0': [urls[0], urls[0]], 'TEST 링크 1': [urls[1], new URL(urls[1]).href],
    'TEST 링크 2': [urls[2], undefined], 'TEST 링크 3': [urls[3], undefined], 'TEST 링크 4': ['', undefined],
  });
});

test('the workbook tells on which days and at what time a performance plays', async () => {
  const performances = ['화요일 ~ 금요일(19:30), HOL(14:00,18:00)', ''].map((schedule, i) => ({ ...row(i + 1, `TEST 일시 ${i}`, 'TEST 극장', ''), schedule }));
  const response = await handleCloudRequest(new Request('http://localhost/api/export.xlsx?cities=andong'), { env: {}, readonlyFallback: { load: async () => ({ ...snapshot, performances }) } });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(await response.arrayBuffer()) as any);
  const list = workbook.getWorksheet('공연 목록')!;
  assert.equal(list.getCell('U1').value, '공연 요일·시각');
  assert.deepEqual([2, 3].map(line => list.getCell(`U${line}`).value).sort(), ['정보 미상', '화요일 ~ 금요일(19:30), 공휴일(14:00,18:00)'].sort());
});
