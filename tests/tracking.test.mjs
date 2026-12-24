import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {readFileSync} from 'node:fs';
import {DAY,HOUR,KEEP,collect,median,period,nextDue,unpack,channelSummary} from '../tracker/collector.mjs';
const {matches,stats,defaults,milestones}=runInNewContext(readFileSync(new URL('../tracking-math.js',import.meta.url),'utf8')+'\nTrackingMath');
const now=Date.UTC(2026,10,18);
const point=(hours,views)=>[now-hours*HOUR,views,1000];
const row={id:'sample',kind:'video',added:now-4*HOUR,measured:now,due:now+HOUR,
  meta:{published:now-5*HOUR,baseline:2000},points:[point(2,10000),point(1,11000),point(0,15000)]};

test('급상승 조건, 실제 시간 구간, 측정 누락과 0분모',()=>{
  assert.equal(stats(row).acceleration,300);
  assert.equal(stats(row).h1.value,4000);
  assert.equal(stats(row).h6,null);
  assert(matches(row,defaults,now));
  assert(!matches(row,defaults,now+2*HOUR));
  assert(!matches({...row,points:[point(3,0),point(0,100000)]},defaults,now));
  assert.equal(stats({...row,points:[point(2,1000),point(1,1000),point(0,9000)]}).acceleration,null);
  assert.equal(stats({...row,points:[point(1.25,1000),point(0,6000)]}).velocity,4000);
  assert(!matches(row,{},now));
});
test('저장 시점에 일치하지 않는 기록으로 과거 성과를 만들지 않는다',()=>{
  const result=milestones([point(144,0),point(96.5,800),point(1,10000)],now-7*DAY);
  assert.equal(result[0][1],0);assert.equal(result[1][1],800);assert.equal(result[2],null);
});
test('연령별 시간표, 고정 주기 및 중요한 측정일',()=>{
  for(const [age,expected] of [[0,30],[1,60],[3,180],[7,720]]) {
    assert.equal(period({...row,meta:{published:now-age*DAY}},now),expected);
  }
  assert.equal(nextDue({...row,interval_min:720,added:now-23*HOUR},now),now+HOUR);
  assert.equal(period({...row,kind:'channel'},now),60);
});
test('중앙값 및 30일 집계',()=>{
  assert.equal(median([2,8,3,null,5]),4);
  const a=channelSummary([4,2,45,4,1].map(views=>({views,published:now-3*DAY})),now);
  assert.equal(a.baseline,4);assert.equal(a.hits,1);assert.equal(a.monthCount,5);
});
test('동일 채널의 업로드 요청 공유, 자기 영상 제외, 중복 구독자 및 실패 처리',async()=>{
  const v={id:'a',channelId:'c',published:now-HOUR,views:900};
  const c={id:'c',snippet:{title:'테스트'},statistics:{viewCount:'1000',subscriberCount:'1020'}};
  let calls=0;
  const api={videos:async()=>[v],channels:async()=>[c],uploads:async()=>{calls++;return [v,{...v,id:'b',views:100}]}};
  const rows=['a','c','missing'].map(id=>({id,kind:id==='c'?'channel':'video',added:now,meta:{},points:[]}));
  await collect(rows,api,now);
  assert.equal(calls,1);assert.equal(rows[0].meta.baseline,100);assert.equal(rows[1].meta.baseline,500);
  assert.equal(rows[2].points.length,0);assert(rows[2].error);
  api.videos=async()=>{throw new Error('no data')};
  await collect(rows,api,now+HOUR);
  assert.equal(rows[0].points.length,1);assert.equal(rows[0].measured,now);
});
test('보관 기간 밖의 통계 및 메타데이터 제거',()=>{
  const old=now-KEEP-1;
  const r=unpack({measured:old,metadata:'{"title":"old"}',samples:JSON.stringify([[old,1,2]])},now);
  assert.equal(r.measured,null);assert.equal(r.points.length,0);assert.deepEqual(r.meta,{});
});
