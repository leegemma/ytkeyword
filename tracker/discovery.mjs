import { apiDay, DAY, youtube } from './collector.mjs';

const limit = 10;
const codes = new Set('KR US JP GB TW HK VN TH ID PH IN FR DE IT ES BR MX CA AU TR SA'.split(' '));
const query = (db,sql,...args) => db.prepare(sql).bind(...args);

export class PlanError extends Error {}

export function validatePlan(input) {
  if (!Array.isArray(input) || input.length < 2 || input.length > 5)
    throw new PlanError('비교할 국가를 2~5개 선택하세요.');
  const seen = new Set();
  return input.map(item => {
    const region = item?.region;
    const term = typeof item?.query === 'string' ? item.query.normalize('NFC').trim().replace(/\s+/gu,' ') : '';
    if (!codes.has(region) || seen.has(region) || !term || term.length > 80)
      throw new PlanError('중복 국가 또는 검색어를 확인하세요. 검색어는 최대 80자입니다.');
    seen.add(region);
    return {region,query:term};
  });
}

export async function countryUsage(db,now) {
  return query(db,'SELECT COUNT(*) AS searches, COALESCE(SUM(units),0) AS units FROM country_cache WHERE day=?',apiDay(now)).first();
}

export async function countryState(db,now) {
  const [config,rows] = await Promise.all([
    db.prepare('SELECT * FROM country_plan WHERE id=1').first(),
    query(db,'SELECT * FROM country_cache WHERE day >= ? ORDER BY measured DESC',apiDay(now-DAY)).all()
  ]);
  const day=apiDay(now);
  return {day,limit,at:now,plan:JSON.parse(config?.plan||'null'),recent:JSON.parse(config?.recent||'null'),
    samples:rows.results.map(r=>({...r,items:JSON.parse(r.items||'null')}))};
}

async function scan(env,plan,now,makeAPI) {
  const db=env.DB, day=apiDay(now);
  const existing=(await query(db,'SELECT region,query FROM country_cache WHERE day=?',day).all()).results;
  const missing=plan.filter(p=>!existing.some(e=>p.region===e.region && p.query===e.query));
  if (existing.length+missing.length>limit) throw new PlanError('오늘 남은 국가 비교 검색 횟수가 부족합니다.');
  // D1 serializes each batch. Concurrent tabs and cron jobs cannot exceed the limit.
  const reservations=missing.length ? await db.batch(missing.map(p=>query(db,
    'INSERT OR IGNORE INTO country_cache(day,region,query,measured) SELECT ?,?,?,? WHERE (SELECT COUNT(*) FROM country_cache WHERE day=?) < ?',
    day,p.region,p.query,now,day,limit))) : [];
  await query(db,'INSERT INTO country_plan(id,recent) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET recent=excluded.recent',JSON.stringify(plan)).run();
  await Promise.all(missing.map(async (p,i)=>{
    if (!reservations[i].meta.changes) return;
    const api=makeAPI(env.YOUTUBE_KEY);
    let items=null, error=null;
    try {
      const ids=await api.search(p.query,p.region,now);
      const videos=await api.videos(ids);
      const channels=await api.channels([...new Set(videos.map(v=>v.channelId))]);
      const subs=new Map(channels.map(c=>[c.id,c.statistics?.hiddenSubscriberCount ? null : Number(c.statistics?.subscriberCount)]));
      items=JSON.stringify(videos.map(v=>({...v,subs:subs.get(v.channelId)??null})));
    } catch (e) {
      error=/^YouTube 일일|^서버용 YouTube/.test(e.message) ? e.message : '국가 검색 실패';
    }
    await query(db,'UPDATE country_cache SET items=?,error=?,units=? WHERE day=? AND region=? AND query=?',
      items,error,Math.max(0,api.calls-1),day,p.region,p.query).run();
  }));
}

export async function changeCountries(env,body,now,makeAPI=youtube) {
  const db=env.DB;
  if (body?.action==='stop') {
    await db.prepare('UPDATE country_plan SET plan=NULL,last_day=NULL WHERE id=1').run();
    return;
  }
  const plan=validatePlan(body?.plan);
  if (body.action==='compare') return scan(env,plan,now,makeAPI);
  if (body.action!=='schedule') throw new PlanError('지원하지 않는 동작입니다.');
  // Start on the next Pacific day. Saving a plan never makes a YouTube request.
  await query(db,'INSERT INTO country_plan(id,plan,last_day) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET plan=excluded.plan,last_day=excluded.last_day',
    JSON.stringify(plan),apiDay(now)).run();
}

export async function dailyCountries(env,now,makeAPI=youtube) {
  const day=apiDay(now);
  await query(env.DB,'DELETE FROM country_cache WHERE day < ?',apiDay(now-DAY)).run();
  const job=await query(env.DB,'UPDATE country_plan SET last_day=? WHERE id=1 AND plan IS NOT NULL AND last_day < ? RETURNING plan',day,day).first();
  if (job) {
    try { await scan(env,validatePlan(JSON.parse(job.plan)),now,makeAPI); }
    catch(e) { if (!(e instanceof PlanError)) throw e; }
  }
}
