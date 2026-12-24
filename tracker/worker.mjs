import { apiDay, collect, intervals, limits, nextDue, period, unpack, youtube } from './collector.mjs';
import { countryUsage, countryState, changeCountries, dailyCountries, PlanError } from './discovery.mjs';

const bind = (db,sql,...values) => db.prepare(sql).bind(...values);
const allRows = async db => (await db.prepare('SELECT * FROM tracks ORDER BY added DESC').all()).results;
const usage = async (db,now) => (await bind(db,'SELECT calls FROM usage WHERE day=?',apiDay(now)).first())?.calls || 0;

export async function tick(env, now = Date.now(), onlyId = null, api = youtube(env.YOUTUBE_KEY)) {
  const db = env.DB;
  const rows = await allRows(db);
  if (!rows.length) return;
  const changes = [];
  const due = [];
  for (const raw of rows) {
    const r = unpack(raw,now);
    if (env.YOUTUBE_KEY && r.due <= now + 30000 && (!onlyId || r.id===onlyId)) due.push(r);
    else if (JSON.stringify(r.points)!==raw.samples || JSON.stringify(r.meta)!==raw.metadata) changes.push(r);
  }
  if (due.length) {
    if (await usage(db,now) >= 1500) {
      for (const r of due) {
        r.error='자동 수집 일일 한도 도달';
        r.due=now+3600000;
      }
    } else await collect(due,api,now);
    changes.push(...due);
  }
  const statements = changes.map(r=>bind(db,
    'UPDATE tracks SET measured=?, due=?, metadata=?, samples=?, error=?, version=version+1 WHERE id=? AND added=? AND version=?',
    r.measured,r.due,JSON.stringify(r.meta),JSON.stringify(r.points),r.error,r.id,r.added,r.version));
  if (api.calls) {
    statements.push(bind(db,'INSERT INTO usage VALUES (?,?) ON CONFLICT(day) DO UPDATE SET calls=calls+excluded.calls',apiDay(now),api.calls));
    statements.push(bind(db,'DELETE FROM usage WHERE day < ?',apiDay(now)));
  }
  if (statements.length) await db.batch(statements);
}

class InputError extends Error {
  constructor(status,message) { super(message); this.status = status; }
}

async function dashboard(env,now) {
  const rows = (await allRows(env.DB)).map(raw=>{
    const row = unpack(raw,now);
    row.period = period(row,now);
    return row;
  });
  const scheduler = await env.DB.prepare('SELECT checked,succeeded FROM scheduler WHERE id=1').first();
  return { rows, limits, calls:await usage(env.DB,now), at:now, scheduler, countries:await countryUsage(env.DB,now) };
}

async function update(request,env,now) {
  const db = env.DB;
  const body = await request.json().catch(()=>null);
  if (!body || typeof body.id!=='string') throw new InputError(400,'잘못된 요청');
  const {id, kind, action, interval=0} = body;
  const valid = kind==='video' ? /^[a-zA-Z0-9_-]{11}$/ : kind==='channel' ? /^UC[a-zA-Z0-9_-]{22}$/ : null;
  if (!valid?.test(id) || !intervals.includes(interval)) throw new InputError(400,'영상 또는 채널 ID와 주기를 확인하세요.');
  const raw = await bind(db,'SELECT * FROM tracks WHERE kind=? AND id=?',kind,id).first();
  if (action==='add') {
    if (raw) return;
    const result = await bind(db,`INSERT OR IGNORE INTO tracks(id,kind,added,interval_min,due)
      SELECT ?,?,?,?,? WHERE (SELECT COUNT(*) FROM tracks WHERE kind=?) < ?`,
      id,kind,now,interval,now,kind,limits[kind]).run();
    if (!result.meta.changes) throw new InputError(409,'추적 한도에 도달했습니다.');
    await tick(env,now,id);
    return;
  }
  if (!raw) throw new InputError(404,'이미 해제된 항목입니다.');
  if (action==='remove') {
    await bind(db,'DELETE FROM tracks WHERE id=?',id).run();
  } else if (action==='interval') {
    const row = unpack(raw,now);
    row.interval_min=interval;
    const due = row.measured ? nextDue(row,row.measured) : now;
    await bind(db,'UPDATE tracks SET interval_min=?, due=?, version=version+1 WHERE id=?',interval,due,id).run();
  } else if (action==='refresh') {
    if (raw.measured && now - raw.measured < 300000) throw new InputError(429,'마지막 측정 5분 후에 다시 수집할 수 있습니다.');
    await bind(db,'UPDATE tracks SET due=?, version=version+1 WHERE id=?',now,id).run();
    await tick(env,now,id);
  } else throw new InputError(400,'지원하지 않는 동작입니다.');
}

export default {
  async fetch(request,env) {
    const origin = request.headers.get('Origin');
    const headers = {
      'Cache-Control':'no-store', 'Vary':'Origin',
      'Access-Control-Allow-Origin':env.APP_ORIGIN,
      'Access-Control-Allow-Methods':'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers':'Authorization, Content-Type',
      'Access-Control-Max-Age':'600',
    };
    const send=(data,status=200)=>Response.json(data,{status,headers});
    if (origin && origin!==env.APP_ORIGIN) return send({error:'허용되지 않은 사이트입니다.'},403);
    const path=new URL(request.url).pathname;
    if (!['/v1/tracks','/v1/countries'].includes(path)) return send({error:'Not found'},404);
    if (request.method==='OPTIONS') return new Response(null,{status:204,headers});
    if (!env.TRACK_TOKEN || env.TRACK_TOKEN.length<32 || !env.YOUTUBE_KEY)
      return send({error:'서버 키 설정을 확인하세요.'},503);
    const enc = new TextEncoder();
    const actual=enc.encode(request.headers.get('Authorization')||'');
    const expected=enc.encode('Bearer '+env.TRACK_TOKEN);
    if (actual.length!==expected.length || !crypto.subtle.timingSafeEqual(actual,expected))
      return send({error:'전용 연결 키를 확인하세요.'},401);
    try {
      if (path==='/v1/countries') {
        if (request.method==='POST') await changeCountries(env,await request.json().catch(()=>null),Date.now());
        else if (request.method!=='GET') return send({error:'Method not allowed'},405);
        return send(await countryState(env.DB,Date.now()));
      }
      if (request.method==='POST') await update(request,env,Date.now());
      else if (request.method!=='GET') return send({error:'Method not allowed'},405);
      return send(await dashboard(env,Date.now()));
    } catch (e) {
      if (e instanceof PlanError) return send({error:e.message},400);
      if (e instanceof InputError) return send({error:e.message},e.status);
      return send({error:'추적 서버가 요청을 처리하지 못했습니다.'},500);
    }
  },
  async scheduled(event,env) {
    let succeeded=0;
    try {
      await tick(env,Date.now());
      succeeded=1;
      await dailyCountries(env,Date.now());
    } finally {
      await bind(env.DB,'INSERT OR REPLACE INTO scheduler(id,checked,succeeded) VALUES(1,?,?)',
        Date.now(),succeeded).run();
    }
  },
};
