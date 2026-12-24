import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {DatabaseSync} from 'node:sqlite';
import {countryState,countryUsage,changeCountries,dailyCountries,validatePlan} from '../tracker/discovery.mjs';
import {DAY,youtube} from '../tracker/collector.mjs';
const core=runInNewContext(readFileSync(new URL('../discovery-core.js',import.meta.url),'utf8')+'\nDiscoveryCore');
const now=Date.UTC(2026,11,23,15);
const video=(id,channelId,title,age)=>({videoId:id,channelId,title,publishedAt:new Date(now-age*DAY).toISOString(),
  viewCount:1000,subscriberCount:100,measuredAt:now});
const rows=[video('a','A','빈집 수리 수리 도전',0),video('b','B','빈집 수리 도전기',3),video('c','C','빈집 수리',7),video('d','D','빈집 수리',14)];

test('소재 확산은 제목과 영상 중복을 제거하고 두 게시 기간, 채널, 비공개 구독자를 분리한다',()=>{
  const groups=core.spread([...rows,{...rows[1],subscriberCount:null}, {...rows[0],measuredAt:now-1000,viewCount:0}],now,7);
  assert.equal(groups.length,1);
  const g=groups[0];
  assert.equal(g.term,'빈집 수리');
  assert.deepEqual([g.count,g.before,g.channels,g.hits,g.known,g.median],[2,1,2,1,1,1000]);
  assert.equal(core.spread([rows[0],{...rows[1],channelId:'A'}],now,7).length,0);
  assert.equal(core.summary([]).median,null);
  assert.equal(core.summary([{viewCount:0},{viewCount:30},{viewCount:null}]).median,15);
});

test('저장 제목 또는 채널이 같은 영상을 찾고 검토·저장·관심 없음은 제외한다',()=>{
  const profile=core.profile([rows[0]]);
  const candidates=[...rows,video('e','A','새로운 작업실',3),video('f','F','강아지 산책',0)];
  const excluded=new Set(['a','c']);
  const picks=core.recommend(candidates,profile,excluded,new Set());
  assert.equal(picks.map(m=>m.row.videoId).join(','),'b,d,e');
  assert.equal(core.recommend(candidates,profile,excluded,new Set(['빈집']))[0].row.videoId,'e');
  assert.equal(core.recommend(candidates,core.profile([]),excluded,new Set()).length,0);
});

function env() {
  const db=new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../tracker/schema.sql',import.meta.url),'utf8'));
  const stmt=(sql,...args)=>({
    bind:(...a)=>stmt(sql,...a),
    run:()=>({meta:db.prepare(sql).run(...args)}),
    all:()=>({results:db.prepare(sql).all(...args)}),
    first:()=>db.prepare(sql).get(...args)
  });
  const requests=[];
  const mock=()=>youtube('mock',async url=>{
    requests.push(url);
    const id='abc00000001', channelId='ch1';
    const items=url.pathname.endsWith('search')?[{id:{videoId:id}},{id:{videoId:id}}]:
      url.pathname.endsWith('videos')?[{id,snippet:{title:'테스트',channelId,publishedAt:new Date(now).toISOString()},statistics:{viewCount:'80'}}]:
      [{id:channelId,statistics:{subscriberCount:'8'}}];
    return {ok:true,json:async()=>({items})};
  });
  return {DB:{prepare:stmt,batch:stmts=>stmts.map(s=>s.run())},mock,requests};
}
const plan=['KR','US','JP'].map(region=>({region,query:'  local  home '}));
const cmd={action:'compare',plan};

test('비교 검색은 최대 50개, 국가당 검색 1회와 일반 조회 2회, 중복·동시 재실행은 추가 소비 없음',async()=>{
  const e=env();
  await Promise.all([changeCountries(e,cmd,now,e.mock),changeCountries(e,cmd,now,e.mock)]);
  assert.equal(e.requests.length,9);
  assert.equal(e.requests[0].searchParams.get('maxResults'),'50');
  assert.equal(e.requests[0].searchParams.get('q'),'local home');
  assert.equal(e.requests[0].searchParams.get('regionCode'),'KR');
  const state=await countryState(e.DB,now);
  assert.equal(state.samples[0].items[0].subs,8);
  assert.equal(state.plan,null);
  assert.deepEqual({...await countryUsage(e.DB,now)},{searches:3,units:6});
  await changeCountries(e,cmd,now,e.mock);
  assert.equal(e.requests.length,9);
  assert.throws(()=>validatePlan([plan[0],plan[0]]));
  assert.throws(()=>validatePlan([plan[0],{region:'US',query:' '}]));
});

test('10회 상한, 태평양 자정 초기화, 예약 실행·중단, 만료 표본 삭제',async()=>{
  const e=env();
  for(let i=0;i<5;i++) await changeCountries(e,{action:'compare',plan:plan.slice(0,2).map(p=>({...p,query:'test'+i}))},now,e.mock);
  await assert.rejects(changeCountries(e,cmd,now,e.mock),/부족/);
  assert.equal(e.requests.length,30);
  await changeCountries(e,{action:'schedule',plan},now,e.mock);
  await dailyCountries(e,now,e.mock);
  assert.equal(e.requests.length,30);
  await dailyCountries(e,now+DAY,e.mock);
  await dailyCountries(e,now+DAY+300000,e.mock);
  assert.equal(e.requests.length,39);
  await changeCountries(e,{action:'stop'},now+DAY,e.mock);
  await dailyCountries(e,now+2*DAY,e.mock);
  assert.equal(e.requests.length,39);
  assert.equal((await countryState(e.DB,now+2*DAY)).samples.length,3);
  assert.equal((await countryUsage(e.DB,now+2*DAY)).searches,0);
});

test('실패한 국가도 검색 예산에서 빠지고 다른 국가의 결과는 유지된다',async()=>{
  const e=env();
  let n=0;
  await changeCountries(e,cmd,now,()=>n++?e.mock():youtube('mock',async()=>{throw new Error('private')}));
  const result=await countryState(e.DB,now);
  assert.equal(result.samples.filter(s=>s.error).length,1);
  assert(!JSON.stringify(result).includes('private'));
  assert.deepEqual({...await countryUsage(e.DB,now)},{searches:3,units:4});
});
