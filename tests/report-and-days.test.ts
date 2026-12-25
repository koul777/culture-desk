import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
import { OFF_SCHEDULE, offSchedule } from '../shared/schedule.js';
import type { PerformanceInput } from '../shared/types.js';
import { exportWorkbook } from '../server/export.js';
import { NATIONAL_CITIES } from '../server/providers/cities.js';
import { Store } from '../server/store.js';
import type { FilterState } from '../web/lib/filters.js';
import { PERIOD_PRESETS } from '../web/lib/format.js';
import { wordHints } from '../web/lib/word-hints.js';

let sequence = 0;
const show = (changes: Partial<PerformanceInput>): PerformanceInput => ({
  source: 'kopis', sourceId: `TEST-${++sequence}`, title: 'TEST 공연', cityId: 'andong', startDate: '2026-11-01', endDate: '2026-11-30', genre: '음악', sourceGenre: '',
  venue: 'TEST 홀', address: '', poster: '', sourceUrl: '', price: '', priceType: 'unknown', age: '', runtime: '', cast: '', producer: '', organizer: '', contact: '',
  schedule: '', description: '', status: '', detailState: 'complete', classification: 'performance', reviewReason: '', raw: null, ...changes,
});
const withStore = async <T>(rows: Partial<PerformanceInput>[], use: (store: Store) => T | Promise<T>): Promise<T> => {
  const store = new Store(':memory:', NATIONAL_CITIES);
  try { for (const row of rows) store.upsert(show(row)); return await use(store); } finally { store.close(); }
};

test('a run is marked only when its weekdays rule out every searched day', () => {
  const run = (schedule: string, startDate = '2026-10-10', endDate = '2026-11-30') => ({ schedule, startDate, endDate });
  const tuesday = ['2026-11-03', '2026-11-03'] as const;
  assert.equal(offSchedule(run('토요일(14:00,17:00)'), ...tuesday), true);
  assert.equal(offSchedule(run('화요일 ~ 금요일(19:30), 토요일(15:00)'), ...tuesday), false);
  assert.equal(offSchedule(run('금요일 ~ 화요일(19:30)'), ...tuesday), false, 'a range may pass the end of the week');
  assert.equal(offSchedule(run('목요일(11:00)'), '2026-11-07', '2026-11-08'), true);
  assert.equal(offSchedule(run('화요일(19:30)', '2026-10-10', '2026-11-02'), '2026-11-01', '2026-11-30'), true, 'only the days that the run and the search share count');
  // Nothing is concluded without weekdays, with public holidays, over a week, or when the source contradicts itself.
  for (const schedule of ['', '토요일(14:00), HOL(14:00)', '매일(19:00)', '토요일 외 별도 공지']) assert.equal(offSchedule(run(schedule), ...tuesday), false, schedule);
  assert.equal(offSchedule(run('토요일(14:00)'), '2026-11-02', '2026-11-08'), false);
  assert.equal(offSchedule(run('토요일(14:00)')), false);
  assert.equal(offSchedule(run('수요일(19:30)', '2026-10-01', '2026-10-01'), '2026-10-01', '2026-10-01'), false, 'a one-day event on another weekday than published');
});

test('words are found whatever punctuation is typed around or inside them', () => withStore([
  { title: 'TEST K-POP STAGE' }, { title: "TEST 모차르트 '레퀴엠'" }, { title: 'TEST 연주회', venue: '예술의전당 [서울] (콘서트홀)' }, { title: 'TEST Super Brass 11시' }, { title: 'TEST R&B 나이트' }, { title: 'TEST U+ 스테이지 DK' },
], store => {
  const titles = (q: string) => store.search({ q }).items.map(item => item.title).sort();
  assert.deepEqual(titles('kpop'), ['TEST K-POP STAGE']);
  assert.deepEqual(titles('K-POP'), ['TEST K-POP STAGE']);
  for (const q of ['"레퀴엠"', '‘레퀴엠’', '모차르트, 레퀴엠', '모차르트 - 레퀴엠', '＜레퀴엠＞']) assert.deepEqual(titles(q), ["TEST 모차르트 '레퀴엠'"], q);
  assert.deepEqual(titles('예술의전당(서울)'), ['TEST 연주회']);
  assert.deepEqual(titles('R&B'), ['TEST R&B 나이트'], 'not the r b of Super Brass');
  for (const q of ['"DK"', '(DK),', 'U+', '「U+」']) assert.deepEqual(titles(q), ['TEST U+ 스테이지 DK'], q);
  assert.deepEqual(titles('1&1'), [], 'not 11시');
  assert.deepEqual(titles('레퀴엠연주회'), [], 'a word never runs from one performance or field into another');
}));

test('regions, genres and prices typed as words are offered as conditions', () => {
  const blank: FilterState = { cities: [], from: '2026-11-01', to: '2026-11-30', genre: '', q: '', status: '', price: '', age: '', source: '', limit: 30 };
  const hints = (q: string) => wordHints({ ...blank, q }, NATIONAL_CITIES);
  assert.deepEqual(hints('안동 뮤지컬'), [{ label: '경상북도 안동시 · 뮤지컬', patch: { q: '', cities: ['andong'], genre: '뮤지컬' } }]);
  assert.deepEqual(hints('강릉시 무료 공연').map(hint => hint.patch), [{ q: '', cities: ['gangneung'], price: 'free' }]);
  assert.deepEqual(hints('여수 재즈').map(hint => hint.patch), [{ q: '재즈', cities: ['yeosu'] }]);
  assert.equal(hints('경북 국악')[0].patch.cities!.length, NATIONAL_CITIES.filter(city => city.sido === '경상북도').length);
  assert.deepEqual(hints('광주 연극').map(hint => hint.patch.cities!.length), [5, 1], 'the five districts of the former 광주광역시, then 경기도 광주시');
  assert.deepEqual(hints('부산 중구 연극').map(hint => hint.label), ['부산광역시 중구 · 연극']);
  assert.deepEqual(hints('안동 여수').map(hint => hint.patch.cities), [['andong', 'yeosu']]);
  assert.equal(new Set(hints('안동 여수 경북')[0].patch.cities).size, hints('안동 여수 경북')[0].patch.cities!.length, 'a region is never listed twice');
  for (const q of ['', '호두까기 인형', '기타 리사이틀', '중구 연극', '안동문화예술의전당']) assert.deepEqual(hints(q), [], q);
});

test('period shortcuts follow the calendar across weeks, months and years', () => {
  const range = (id: string, today: string) => Object.values(PERIOD_PRESETS.find(preset => preset.id === id)!.range(today));
  assert.deepEqual(range('weekend', '2026-12-25'), ['2026-12-26', '2026-12-27']);
  assert.deepEqual(range('weekend', '2026-12-26'), ['2026-12-26', '2026-12-27']);
  assert.deepEqual(range('weekend', '2026-12-27'), ['2026-12-27', '2026-12-27']);
  assert.deepEqual(range('weekend', '2026-12-28'), ['2027-01-02', '2027-01-03']);
  assert.deepEqual(range('next-month', '2026-12-25'), ['2027-01-01', '2027-01-31']);
  assert.deepEqual(range('next-month', '2027-01-31'), ['2027-02-01', '2027-02-28']);
});

test('the workbook has dates, a weekday column and one count per performance for each region', () => withStore([
  { title: 'TEST 상설', schedule: '토요일(14:00)', priceType: 'paid' }, { title: 'TEST 상설', source: 'culture', priceType: 'paid' },
  { title: 'TEST 화요 음악회', schedule: '화요일(19:30)', priceType: 'free', genre: '국악' }, { title: 'TEST 여수', cityId: 'yeosu', genre: '연극' }, { title: 'TEST 순천', cityId: 'suncheon' },
], async store => {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await exportWorkbook(store, { cities: 'andong,yeosu,gongju', from: '2026-11-03', to: '2026-11-03' }) as unknown as ArrayBuffer);
  const list = workbook.getWorksheet('공연 목록')!, table = workbook.getWorksheet('지역별 건수')!;
  const line = (sheet: ExcelJS.Worksheet, at: number) => (sheet.getRow(at).values as ExcelJS.CellValue[]).slice(1);
  assert.deepEqual(list.getCell('C2').value, new Date('2026-11-01T00:00:00Z')); assert.equal(list.getCell('C2').numFmt, 'yyyy-mm-dd');
  const last = line(list, 1).length; assert.equal(line(list, 1)[last - 1], '조회 기간 공연 요일(KOPIS만)');
  const marked = Array.from({ length: list.rowCount - 1 }, (_, i) => list.getRow(i + 2)).filter(row => row.getCell(last).value === OFF_SCHEDULE);
  assert.deepEqual(marked.map(row => [row.getCell(2).value, row.getCell(15).value]), [['TEST 상설', 'KOPIS']]);
  const head = line(table, 1), at = (name: string) => head.indexOf(name), row = (name: string) => { for (let i = 2; i <= table.rowCount; i++) if (table.getRow(i).getCell(1).value === name) return line(table, i); return []; };
  const counts = (name: string) => ['목록 행 수', '출처 간 중복을 뺀 건수', '음악', '국악', '무료', '유료', OFF_SCHEDULE].map(column => row(name)[at(column)]);
  assert.deepEqual(counts('경상북도 안동시'), [3, 2, 1, 1, 1, 1, 1]);
  assert.deepEqual(counts('충청남도 공주시'), [0, 0, 0, 0, 0, 0, 0], 'an asked region without rows is written as 0');
  assert.deepEqual(counts('합계'), [4, 3, 1, 1, 1, 1, 1]);
  assert.deepEqual(row('전남광주통합특별시 순천시'), [], 'a region that was not asked for is left out');
}));
