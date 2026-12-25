// Made-up performances for "npm run demo" and the pictures in the README. Dates follow today, so the screens never look out of date.
import type { PublicReadonlySnapshot } from '../server/cloud/readonly-fallback.js';
import { NATIONAL_CITIES } from '../server/providers/cities.js';

type Row = PublicReadonlySnapshot['performances'][number];
const day = (offset: number) => new Date(Date.now() + (offset * 24 + 9) * 3_600_000).toISOString().slice(0, 10);
const now = new Date().toISOString();
const places = { andong: ['안동시', 36.561, 128.722], yeosu: ['여수시', 34.752, 127.668], gangneung: ['강릉시', 37.758, 128.889], jeonju: ['전주시', 35.823, 127.14], gyeongju: ['경주시', 35.844, 129.22], chuncheon: ['춘천시', 37.872, 127.72], suwon: ['수원시', 37.267, 127.012], mokpo: ['목포시', 34.803, 126.4], jeju: ['제주시', 33.497, 126.525], cheongju: ['청주시', 36.636, 127.486] } as const;
type Place = keyof typeof places;
// [title, place, genre, first day, last day, weekdays and times, price, age]
const shows: [string, Place, Row['genre'], number, number, string, string, string][] = [
  ['달빛 우체국', 'andong', '뮤지컬', -6, 24, '토요일(15:00,19:00), 일요일(14:00)', 'R석 50,000원, S석 30,000원', '8세 이상'],
  ['겨울 강가의 현악 사중주', 'andong', '음악', 2, 2, '', '전석 20,000원', '초등학생 이상'],
  ['골목 끝 세탁소', 'andong', '연극', -10, 18, '화요일 ~ 금요일(19:30), 토요일(15:00)', '전석 25,000원', '12세 이상'],
  ['바다를 건너는 북소리', 'yeosu', '국악', 1, 3, '', '무료', '전체 관람가'],
  ['등대지기의 하루', 'yeosu', '연극', -3, 12, '수요일 ~ 금요일(19:30)', '전석 15,000원', '전체 관람가'],
  ['솔숲 새해 음악회', 'gangneung', '음악', 7, 7, '', 'R석 40,000원, S석 20,000원', '초등학생 이상'],
  ['눈사람 탐정단', 'gangneung', '뮤지컬', 0, 15, '토요일(11:00,14:00), 일요일(11:00)', '전석 30,000원', '36개월 이상'],
  ['한지에 그린 춤', 'jeonju', '무용', 4, 5, '', '전석 30,000원', '초등학생 이상'],
  ['판소리로 듣는 옛이야기', 'jeonju', '국악', -20, 40, '토요일(16:00)', '무료', '전체 관람가'],
  ['느린 기차와 재즈', 'jeonju', '음악', 6, 6, '', '전석 35,000원', '중학생 이상'],
  ['별이 많은 언덕', 'gyeongju', '복합공연', 0, 9, '화요일 ~ 일요일(20:00)', '전석 10,000원', '전체 관람가'],
  ['탑 아래 가야금', 'gyeongju', '국악', 3, 3, '', '무료', '전체 관람가'],
  ['호수 옆 작은 오페라', 'chuncheon', '음악', 5, 6, '', 'R석 60,000원, S석 40,000원', '초등학생 이상'],
  ['종이배 여행', 'chuncheon', '뮤지컬', -2, 20, '토요일(11:00), 일요일(11:00)', '전석 20,000원', '24개월 이상'],
  ['성곽길 저녁 연주', 'suwon', '음악', 1, 1, '', '무료', '전체 관람가'],
  ['옥상 위의 이웃들', 'suwon', '연극', -8, 30, '목요일 ~ 금요일(20:00), 토요일(15:00)', '전석 40,000원', '15세 이상'],
  ['항구의 탱고', 'mokpo', '무용', 8, 9, '', '전석 25,000원', '중학생 이상'],
  ['동백꽃 편지', 'jeju', '연극', -1, 14, '금요일(19:30), 토요일(15:00)', '전석 20,000원', '12세 이상'],
  ['바람 부는 날의 합창', 'jeju', '음악', 10, 10, '', '무료', '전체 관람가'],
  ['시계탑 마술사', 'cheongju', '복합공연', 2, 16, '토요일(14:00), 일요일(14:00)', '전석 35,000원', '48개월 이상'],
];
export function demoSnapshot(base: string): PublicReadonlySnapshot {
  const performances = shows.map(([title, place, genre, from, to, schedule, price, age], i): Row => {
    const [sigungu, latitude, longitude] = places[place], city = NATIONAL_CITIES.find(item => item.sigungu === sigungu)!;
    return { id: i + 1, source: i % 5 === 1 ? 'culture' : 'kopis', sourceId: `DEMO_${i + 1}`, title, cityId: city.id, startDate: day(from), endDate: day(to), genre, sourceGenre: genre,
      venue: `예시 ${sigungu.slice(0, -1)}아트홀`, address: '지어낸 예시 자료', poster: `${base}/demo-poster/${i + 1}.svg`, sourceUrl: 'https://example.invalid/', price, priceType: price === '무료' ? 'free' : 'paid', age,
      runtime: '80분', cast: '', producer: '', organizer: '', contact: '', schedule: i % 5 === 1 ? '' : schedule, description: '화면을 살펴보기 위해 지어낸 공연입니다.', status: '', detailState: 'complete', classification: 'performance',
      reviewReason: '', updatedAt: now, latitude, longitude, locationPrecision: 'venue' };
  });
  const range = { from: day(-60), to: day(120) };
  return { version: 1, snapshotAt: now, performances,
    refresh: { status: 'complete', day: day(0), ...range, counts: { expectedRuns: 460, completeRuns: 460, totalTasks: 460, doneTasks: 460, remaining: 0, performances: performances.length }, lastSuccessAt: now, updatedAt: now, error: null },
    coverage: { ...range, pairs: NATIONAL_CITIES.flatMap(city => [`kopis:${city.id}`, `culture:${city.id}`]) } };
}

/** Drawn here, because posters of real performances belong to their makers. */
export function demoPoster(id: number): string | null {
  if (!shows[id - 1]) return null;
  const colors = [['#17323f', '#f2b48c', '#f6efe2'], ['#7b2f2a', '#f4d9a6', '#fbf3e4'], ['#1f5b4c', '#bfe0c8', '#f5f7ee'], ['#33325f', '#c9b8ea', '#f3f0fa'], ['#8a5a1c', '#f6e2b3', '#fff8e6']][id % 5]!, [back, shape, text] = colors;
  const title = shows[id - 1]![0], words = title.split(' '), half = Math.ceil(words.length / 2), lines = words.length > 1 ? [words.slice(0, half).join(' '), words.slice(half).join(' ')] : [title];
  const art = [`<circle cx="150" cy="150" r="78"/>`, `<path d="M40 230 150 70l110 160z"/>`, `<path d="M40 190q55-90 110 0t110 0v50H40z"/>`, `<rect x="72" y="80" width="60" height="150"/><rect x="168" y="120" width="60" height="110"/>`][id % 4];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 420"><rect width="300" height="420" fill="${back}"/><g fill="${shape}">${art}</g><g fill="${text}" font-family="sans-serif" font-size="30" font-weight="700">${lines.map((line, i) => `<text x="28" y="${312 + i * 40}">${line}</text>`).join('')}</g><text x="28" y="394" fill="${shape}" font-family="sans-serif" font-size="15">지어낸 예시 포스터</text></svg>`;
}
