import type { Store } from './store.js';
import type { City, SearchFilters, Source } from '../shared/types.js';
import type { Row, Worksheet } from 'exceljs';
import { OFF_SCHEDULE, offSchedule, scheduleText } from '../shared/schedule.js';
import { isDate, koreaTime, today } from './dates.js';
import { writeWorkbookBuffer } from './export-stream.js';

const sourceName={kopis:'KOPIS',culture:'문화포털'};
const priceName={free:'무료',paid:'유료',unknown:'정보 미상'};
const statusName={upcoming:'예정',ongoing:'진행 중',ended:'종료'};
const runName={queued:'수집 대기',running:'수집 중',partial:'일부 실패',quota_wait:'한도 대기',paused:'중단',complete:'완료'};
type TwinMark='same'|'venue'|'';
const letters=(text:string)=>text.toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
/**
 * Do two sources name the same hall? They write halls differently, such as "예술의전당 [서울] (IBK챔버홀)" and
 * "예술의전당 IBK기업은행챔버홀". One side may say more than the other, but when each side has a name that the other
 * lacks, the building or the hall may differ. A former name, "(구. ...)", only helps to recognise the other side.
 */
function sameHall(one:string,other:string):boolean {
  const a=letters(one), b=letters(other);
  if(!a||!b) return false;
  if(a.includes(b)||b.includes(a)) return true;
  const words=(venue:string)=>(venue.match(/[\p{L}\p{N}]+/gu)??[]).map(word=>letters(word).replace('ibk기업은행','ibk'));
  const known=(mine:string,theirs:string)=>{ const own=words(mine.replace(/구[.,][^()[\]]*/g,' ')), names=words(theirs); return own.length>0&&own.every(word=>names.includes(word)); };
  return known(one,other)||known(other,one);
}
/**
 * Marks performances listed by both sources: same title, region and dates. A bracketed place such as "[안동]" is
 * not part of the title, but "[백설공주]" is. A pair whose place cannot be matched is left for a person to check.
 */
export function markTwins(items:{title:string;venue:string;cityId:string;startDate:string;endDate:string;source:Source}[],place:(item:any)=>string):TwinMark[] {
  const keys=items.map(p=>{
    // KOPIS tags theatres around Daehangno, a neighbourhood that is not part of the address.
    const where=`${place(p)} 대학로`, title=letters(p.title.replace(/\[([^\]]*)\]/g,(_,tag:string)=>tag.trim().split(/\s+/).every(word=>where.includes(word))?'':tag));
    return title?[title,p.cityId,p.startDate,p.endDate].join('|'):'';
  });
  const groups=new Map<string,number[]>();
  keys.forEach((key,i)=>{if(key)groups.set(key,[...(groups.get(key)??[]),i]);});
  return items.map((p,i)=>{
    const others=(groups.get(keys[i])??[]).filter(n=>items[n].source!==p.source);
    return !others.length?'':others.some(n=>sameHall(items[n].venue,p.venue))?'same':'venue';
  });
}

/** A link that opens from the sheet. Excel rejects malformed addresses and more than 65,530 links, so those stay as text. */
function sourceLink(url:string,rows:number) {
  return rows<=65_000&&url.length<=2_000&&/^https?:\/\//i.test(url)&&URL.canParse(url)?{text:url,hyperlink:new URL(url).href}:url;
}

/** A real date, so that a sheet can group by month and calculate. Anything else stays as the published text. */
const calendarDay=(value:string)=>isDate(value)?new Date(`${value}T00:00:00Z`):value;

const GENRES=['연극','뮤지컬','음악','국악','무용','복합공연','기타'] as const, PRICES=['free','paid','unknown'] as const;
/** The table a report needs. Counts are numbers, and a performance listed by both sources is counted once. */
function countByRegion(items:{cityId:string;genre:string;priceType:string;repeated:boolean;off:boolean}[],asked:string[],cities:City[]):(string|number)[][] {
  const groups=new Map<string,typeof items>(asked.map(id=>[id,[]]));
  for(const item of items){const group=groups.get(item.cityId);if(group)group.push(item);else groups.set(item.cityId,[item]);}
  const counts=(rows:typeof items)=>{const once=rows.filter(row=>!row.repeated);return [rows.length,once.length,...GENRES.map(genre=>once.filter(row=>row.genre===genre).length),
    ...PRICES.map(price=>once.filter(row=>row.priceType===price).length),once.filter(row=>row.off).length];};
  return [['지역','시·도','목록 행 수','출처 간 중복을 뺀 건수',...GENRES.map(genre=>genre==='기타'?'기타·장르 미상':genre),...PRICES.map(price=>price==='unknown'?'요금 미상':priceName[price]),OFF_SCHEDULE],
    ...cities.filter(city=>groups.has(city.id)).map(city=>[`${city.sido} ${city.sigungu}`,city.sido,...counts(groups.get(city.id)!)]),
    ['합계','',...counts(items)],[],
    ["장르·요금 건수는 '출처 간 중복을 뺀 건수'를 나눈 것입니다. 두 출처의 공연장 이름이 달라 '확인 필요'로 적힌 행은 빼지 않았습니다. 0건은 그 지역에 공연이 없다는 뜻이 아닙니다."]];
}

/** Names the file after what was asked for, so that several downloads of one day can be told apart. */
export function exportFileName(store:Store,filters:SearchFilters,selected?:number,dataAt?:string):string {
  const regions=[...new Set(filters.cities?.split(',').filter(Boolean)??[])], first=store.cities().find(city=>city.id===regions[0]);
  const region=!regions.length?'전국':`${first?`${first.sido} ${first.sigungu}`:regions[0]}${regions.length>1?` 외 ${regions.length-1}곳`:''}`;
  const parts=['공연목록',region,filters.q&&[...filters.q].slice(0,20).join(''),filters.genre,filters.status&&statusName[filters.status],filters.price&&priceName[filters.price],filters.age&&`관람 연령 ${[...filters.age].slice(0,20).join('')}`,
    filters.source&&sourceName[filters.source],`${filters.from||'처음'}~${filters.to||'끝'}`,selected&&`선택 ${selected}건`,dataAt?`${koreaTime(dataAt).slice(0,10)} 수집`:`${today()} 추출`];
  return `${parts.map(part=>(part||'').replace(/[\\/:*?"<>|\p{Cc}\p{Cf}\p{Cs}]/gu,' ').replace(/\s+/g,' ').trim()).filter(Boolean).join('_')}.xlsx`;
}

export async function exportWorkbook(store: Store, filters: SearchFilters, ids?: number[], options: {includeNotes?:boolean; dataAt?:string; outage?:boolean} = {}) {
  // Caller-owned query inputs belong to the same snapshot as the selected rows.
  filters={...filters}; ids=ids?.slice();
  const includeNotes=options.includeNotes!==false;
  // All data and evidence are read synchronously before the asynchronous serialization step.
  const result=store.search(filters,true);
  const items=ids ? result.items.filter(p=>ids.includes(p.id)) : result.items;
  const runs=store.runs(10000); const counts=store.counts(); const cities=new Map(store.cities().map(c=>[c.id,`${c.sido} ${c.sigungu}`]));
  const regionName=(id:string)=>cities.get(id)??id;
  const day=today();
  const progress=(p:{startDate:string;endDate:string})=>p.startDate>day?statusName.upcoming:p.endDate<day?statusName.ended:statusName.ongoing;
  const unlisted=items.filter(p=>p.unlisted).length;
  const regions=filters.cities?.split(',').filter(Boolean)??[];
  const conditions=[`지역: ${regions.length?regions.map(regionName).join(', '):'전국'}`,
    `기간: ${filters.from||'처음'} ~ ${filters.to||'끝'}`,
    ...(filters.q?[`검색어: ${filters.q}`]:[]),...(filters.genre?[`장르: ${filters.genre}`]:[]),
    ...(filters.status?[`진행 상태: ${statusName[filters.status]}`]:[]),...(filters.price?[`관람료: ${priceName[filters.price]}`]:[]),
    ...(filters.age?[`관람 연령: ${filters.age}`]:[]),...(filters.source?[`출처: ${sourceName[filters.source]}`]:[])].join(' / ');
  // The two sources are never merged. A row found in both is marked so it can be counted once.
  const twin=markTwins(items,p=>`${regionName(p.cityId)} ${p.address} ${p.venue}`);
  const repeated=twin.filter((mark,i)=>mark==='same'&&items[i].source==='culture').length, unsure=twin.filter((mark,i)=>mark==='venue'&&items[i].source==='culture').length;
  const twinText=(source:Source,mark:TwinMark)=>mark?`${mark==='venue'?'확인 필요: ':''}${sourceName[source==='kopis'?'culture':'kopis']}에도 있음${mark==='venue'?'(공연장 이름 다름)':''}`:'';
  const off=items.map(p=>offSchedule(p,filters.from,filters.to));
  const regionTable=countByRegion(items.map((p,i)=>({cityId:p.cityId,genre:p.genre,priceType:p.priceType,repeated:p.source==='culture'&&twin[i]==='same',off:off[i]})),ids?[]:regions,store.cities());
  // A published file is one collection. Its period is stated, because an empty month may simply be uncollected.
  const complete=options.dataAt?runs.filter(run=>run.state==='complete'):[];
  const collected=complete.length?{from:complete.map(run=>run.from).sort()[0],to:complete.map(run=>run.to).sort().at(-1)!}:undefined;
  const beyond=collected&&(!filters.from||!filters.to||filters.from<collected.from||filters.to>collected.to);
  // Ordinary searches do not need the spreadsheet parser. Capture the store reads
  // before awaiting its first load so callers can still release the database safely.
  const { default: ExcelJS } = await import('exceljs');
  return writeWorkbookBuffer(ExcelJS.stream.xlsx.WorkbookWriter, workbook=>{
  workbook.creator='Culture Desk'; workbook.created=new Date(result.snapshotAt);
  // Commit each formatted row so the workbook does not retain every cell object.
  // Data/evidence above remain the same synchronous snapshot as the document writer.
  // The writer recognises a style by its object, so one object per style is much faster than one per cell.
  const text={alignment:{vertical:'top',wrapText:true}} as const, link={...text,font:{color:{argb:'FF0563C1'},underline:true}} as const, dateStyle={...text,numFmt:'yyyy-mm-dd'} as const;
  const addRow=(sheet:Worksheet,values:unknown[])=>{
    const row:Row=sheet.addRow(values);
    if(row.number===1){
      row.font={bold:true,color:{argb:'FFFFFFFF'}};
      row.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF164C43'}};
      row.eachCell(cell=>{cell.alignment=text.alignment;});
    }else row.eachCell(cell=>{cell.style=cell.hyperlink?link:cell.value instanceof Date?dateStyle:text;});
    row.commit();
  };
  const sheet=workbook.addWorksheet('공연 목록',{views:[{state:'frozen',ySplit:1}]});
  const headers=['도시','공연명','시작일','종료일','장르','공연장','관람료 원문','요금 구분','관람 연령','공연 시간','출연진','제작','주최','전화(공연장·문의처)','출처','원문 링크','상세 상태','갱신 시각(한국 시간)',...(includeNotes?['기획 메모']:[]),`진행 상태(${day} 기준)`,'출처 간 중복(추정)','공연 요일·시각','조회 기간 공연 요일(KOPIS만)'];
  sheet.columns=headers.map((_,i)=>({width:i===1?42:i===15||(includeNotes&&i===18)?55:i===headers.length-2?40:i===headers.length-1?28:18}));
  sheet.autoFilter={from:'A1',to:includeNotes?'W1':'V1'};
  addRow(sheet,headers);
  for(const [i,p] of items.entries()) addRow(sheet,[regionName(p.cityId),p.title,calendarDay(p.startDate),calendarDay(p.endDate),p.genre,p.venue,p.price||'정보 미상',priceName[p.priceType]??priceName.unknown,p.age||'정보 미상',p.runtime||'정보 미상',p.cast,p.producer,p.organizer,p.contact,sourceName[p.source],sourceLink(p.sourceUrl,items.length),p.unlisted?'최근 수집에 없음':p.detailState==='complete'?'수집 완료':p.detailState==='failed'?'수집 실패':'상세 미수집',koreaTime(p.updatedAt),...(includeNotes?[p.note]:[]),progress(p),twinText(p.source,twin[i]),scheduleText(p.schedule)||'정보 미상',off[i]?OFF_SCHEDULE:'']);
  sheet.commit();
  const evidence=workbook.addWorksheet('조회 근거');
  evidence.columns=Array.from({length:11},(_,i)=>({width:i===1?65:24}));
  for(const values of [
    ['항목','내용'], ['추출 시각',`${koreaTime(result.snapshotAt)} (한국 시간)`],['조회 조건',JSON.stringify(filters)],['선택 항목',ids?.join(', ')||'전체 검색 결과'],
    ['자료 상태',beyond?`부분 자료: ${collected.from} ~ ${collected.to}에 하루라도 하는 공연만 수집했습니다. 그 밖의 날에만 하는 공연은 이 파일에 없습니다.`:result.partial?'부분 자료: 수집 범위 또는 상세정보가 완전하지 않습니다.':'선택 범위 수집 완료'],
    ['목록 행 수',String(items.length)],['KOPIS 등록 자료',String(items.filter(p=>p.source==='kopis').length)],['문화포털 등록 자료',String(items.filter(p=>p.source==='culture').length)],
    ['집계 주의','서로 다른 출처의 같은 공연이 포함될 수 있습니다. 합계는 고유 공연 수가 아닙니다.'],
    ['상세 미완료 건수(기본 조건)',String(result.pendingDetails)],['전시 등 제외(보관된 전체)',String(counts.excluded)],['분류 검토 대기(보관된 전체)',String(counts.review)],
    ['범위 주의','등록 자료 0건은 해당 도시의 공연이 없다는 의미가 아닙니다.'],['관람료 주의','관람료는 관객의 입장 가격입니다. 제작비·섭외비가 아닙니다.'],
    ['조회 조건 설명',conditions],
    ['자료 수집 시각',options.dataAt?`${koreaTime(options.dataAt)} (한국 시간). 그 뒤에 등록되거나 바뀐 공연은 들어 있지 않습니다.`:'행마다 갱신 시각을 확인하세요.'],
    ...(options.outage?[['임시 조회 자료','저장소 연결 제한으로 제공하는 공개 스냅샷입니다. 현재 수집·갱신 완료를 의미하지 않습니다.'],['스냅샷 기준 시각',options.dataAt]]:[]),
    ['출처 간 중복(추정)',repeated||unsure?`문화포털 ${repeated}행은 KOPIS에도 같은 공연명·지역·기간·공연장으로 있습니다. 목록의 '출처 간 중복(추정)' 칸에서 'KOPIS에도 있음'을 빼면 한 번씩만 셉니다.${unsure?` 공연장 이름이 다른 ${unsure}행은 '확인 필요'로 표시했습니다.`:''}`:'이 파일에서 두 출처에 같이 실린 공연을 찾지 못했습니다.'],
    ...(unlisted?[['최근 수집에 없음',`${unlisted}행은 마지막 전체 수집 때 출처 목록에 없던 공연입니다. 취소되었거나 다시 등록되었을 수 있으니 원문에서 확인하세요. 목록의 '상세 상태' 칸에 적었습니다.`]]:[]),
    ['전화 주의','KOPIS 행의 전화번호는 공연장 대표번호이고 문화포털 행은 문의처입니다. 제작사 연락처는 두 출처 모두 제공하지 않습니다.'],
    [],['출처','도시','시작일','종료일','수집 상태','완료 작업','전체 작업','전시 등 제외','검토 대기','갱신 시각','오류'],
    ...runs.filter(r=>(!filters.source||filters.source===r.source)&&(!filters.cities||filters.cities.split(',').includes(r.cityId))&&(!filters.from||r.to>=filters.from)&&(!filters.to||r.from<=filters.to))
      .map(r=>[sourceName[r.source],regionName(r.cityId),r.from,r.to,runName[r.state],...(r.tasksTotal?[String(r.tasksDone),String(r.tasksTotal)]:['기록 없음','기록 없음']),String(r.excluded),String(r.review),koreaTime(r.updatedAt),r.error]),
  ]) addRow(evidence,values);
  evidence.commit();
  const summary=workbook.addWorksheet('지역별 건수',{views:[{state:'frozen',xSplit:1,ySplit:1}]});
  summary.columns=Array.from({length:regionTable[0].length},(_,i)=>({width:i===0?30:i===3?20:14}));
  for(const values of regionTable) addRow(summary,values);
  summary.commit();
  });
}
