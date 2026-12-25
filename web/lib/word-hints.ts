import type { City } from '../../shared/types';
import type { FilterState } from './filters';
import { GENRES, PRICE_LABEL, PROVINCE_SHORT } from './format';

export interface WordHint { label: string; patch: Partial<Pick<FilterState, 'q' | 'cities' | 'genre' | 'price'>> }
interface Area { label: string; ids: string[] }

const MAX_HINTS = 3;
const shorten = (name: string) => (name.length > 2 ? name.replace(/[시군구]$/, '') : name);
const area = (label: string, cities: City[]): Area[] => (cities.length ? [{ label, ids: cities.map(city => city.id) }] : []);

/** Regions that a word names exactly. A province comes before a city of the same name, such as 제주. */
function areasOf(word: string, cities: City[]): Area[] {
  const named = cities.filter(city => [city.name, city.sigungu, shorten(city.sigungu), ...city.aliases].includes(word))
    .map(city => ({ label: `${city.sido} ${city.sigungu}`, ids: [city.id] }));
  // 광주광역시 and 전라남도 are one province now, but people still ask for either.
  const merged = cities.filter(city => PROVINCE_SHORT[city.sido] === '전남광주'), districts = merged.filter(city => city.sigungu.endsWith('구'));
  if (['광주', '광주시', '광주광역시'].includes(word)) return [...area(`전남광주 ${districts.map(city => city.sigungu).join('·')}`, districts), ...named];
  if (['전남', '전라남도'].includes(word)) return area('전남광주 시·군 전체', merged.filter(city => !districts.includes(city)));
  const sido = [...new Set(cities.map(city => city.sido))].find(name => {
    const short = PROVINCE_SHORT[name] ?? name.slice(0, 2);
    return [name, short, name.replace(/(특별자치|광역|특별)(?=[시도]$)/, '')].includes(word) || (name === '전북특별자치도' && word === '전라북도');
  });
  return sido ? area(`${sido} 전체`, cities.filter(city => city.sido === sido)) : named;
}

/** "부산 중구" narrows the first word, while "안동 여수" asks for both places. */
function combine(known: Area[], found: Area[]): Area[] {
  const covers = (a: Area, b: Area) => b.ids.every(id => a.ids.includes(id));
  const inside = known.flatMap(a => found.filter(b => covers(a, b) || covers(b, a)).map(b => (covers(a, b) ? b : a)));
  return inside.length ? inside : known.flatMap(a => found.map(b => ({ label: `${a.label}, ${b.label}`, ids: [...new Set([...a.ids, ...b.ids])] })));
}

/**
 * The search box looks at titles and venues only, so "안동 뮤지컬" misses most musicals in 안동. Words that are exactly
 * a region, a genre or a price are offered as conditions instead. Nothing changes until the person chooses one.
 */
export function wordHints(filters: FilterState, cities: City[]): WordHint[] {
  const words = filters.q.trim().split(/\s+/).filter(Boolean);
  let areas: Area[] = [], genre = '', price: FilterState['price'] = '';
  const rest: string[] = [];
  for (const word of words) {
    const found = areasOf(word, cities);
    if (found.length) areas = areas.length ? combine(areas, found) : found;
    else if (!genre && word !== '기타' && (GENRES as string[]).includes(word)) genre = word;
    else if (!price && word === PRICE_LABEL.free) price = 'free';
    else if (!price && word === PRICE_LABEL.paid) price = 'paid';
    else rest.push(word);
  }
  if (!areas.length && !genre && !price) return [];
  const q = rest.filter(word => word !== '공연').join(' ');
  if (areas.length > MAX_HINTS) return []; // "중구" alone names six places.
  return (areas.length ? areas : [undefined]).map(place => ({
    label: [place?.label, genre, price && PRICE_LABEL[price], q && `“${q}”`].filter(Boolean).join(' · '),
    patch: { q, ...(place ? { cities: place.ids } : {}), ...(genre ? { genre } : {}), ...(price ? { price } : {}) },
  }));
}
