// 제목에서 실제로 함께 나타난 단어와 구절만 사용한다. 주제나 시청자 특성을 추론하지 않는다.
const DiscoveryCore = (() => {
  const day=86400000;
  const stop=new Set(('shorts short video youtube shortsfeed viral trending fyp the and from your this that how why you for with are out one not was our can into what vlog ep '+
    '영상 쇼츠 숏츠 구독 좋아요 추천 레전드 공개 하는 하기 방법 하는법 진짜 정말 이렇게 저렇게 이런 어떻게 되는 위한 가장 너무 있는 없는 이제 지금 오늘 바로 그냥 이거 한번 절대 이유 이게 과연 이건 이것 내가 우리 나의 그냥 shorts영상 '+
    'です ます した する から こと って ない いる これ だけ その この 動画').split(/\s+/));
  const ja=typeof Intl.Segmenter==='function'?new Intl.Segmenter('ja',{granularity:'word'}):null;
  const cache=new Map();
  function terms(title) {
    if(cache.has(title)) return cache.get(title);
    const chunks=String(title||'').normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)||[];
    const words=chunks.flatMap(w=>ja && /[ぁ-ヺ一-鿿]/.test(w) ? [...ja.segment(w)].map(x=>x.segment) : [w])
      .map(w=>w.replace(/^([가-힣]{2,})(에서|으로|까지|에게|보다|처럼|만의|를|을|은|는)$/u,'$1'));
    const keep=w=>w && w.length>1 && w.length<=28 && !stop.has(w) && !/^\d+$/.test(w);
    const out=new Set();
    words.forEach((w,i)=>{
      if(!keep(w)) return;
      out.add(w);
      if(keep(words[i+1])) out.add(w+' '+words[i+1]);
    });
    if(cache.size>6000) cache.clear();
    const result=[...out];
    cache.set(title,result);
    return result;
  }

  function unique(rows) {
    const map=new Map();
    for(const r of rows) {
      if (!r?.videoId || !r.title) continue;
      const prior=map.get(r.videoId);
      if (!prior || (r.measuredAt||0)>=(prior.measuredAt||0)) map.set(r.videoId,r);
    }
    return [...map.values()];
  }

  function summary(rows) {
    const views=rows.map(r=>r.viewCount).filter(Number.isFinite).sort((a,b)=>a-b);
    const half=Math.floor(views.length/2);
    const eligible=rows.filter(r=>r.subscriberCount>0 && Number.isFinite(r.viewCount));
    return { count:rows.length, channels:new Set(rows.map(r=>r.channelId).filter(Boolean)).size,
      hits:eligible.filter(r=>r.viewCount>=10*r.subscriberCount).length, known:eligible.length,
      median:!views.length?null:(views[half]+views[views.length-half-1])/2 };
  }

  function spread(rows,now,days,minChannels=2) {
    const groups=new Map();
    for (const row of unique(rows)) {
      const age=now-Date.parse(row.publishedAt);
      if (!Number.isFinite(age) || age<0 || age>=2*days*day) continue;
      for (const term of terms(row.title)) {
        if(!groups.has(term)) groups.set(term,{term,items:[],before:0});
        const group=groups.get(term);
        if(age<days*day) group.items.push(row);
        else group.before++;
      }
    }
    const matched=new Map();
    for (const group of groups.values()) {
      if(group.items.length<minChannels) continue;
      const stats=summary(group.items);
      if(stats.channels<minChannels) continue;
      const key=group.items.map(r=>r.videoId).join(',')+'|'+group.before;
      const prev=matched.get(key);
      // 같은 표본이라면 한 단어보다 구체적인 연속 구절을 우선한다.
      if(prev && (prev.term.includes(' ') || !group.term.includes(' '))) continue;
      matched.set(key,{...group,...stats});
    }
    return [...matched.values()].sort((a,b)=>b.channels-a.channels || b.hits-a.hits || b.count-a.count);
  }

  function profile(saved) {
    const termsCount=new Map(), channels=new Set();
    for(const row of unique(saved)) {
      if(row.channelId) channels.add(row.channelId);
      for (const term of terms(row.title)) termsCount.set(term,(termsCount.get(term)||0)+1);
    }
    return {termsCount,channels};
  }

  function recommend(rows,profile,excluded,ignored) {
    const matches=[];
    for(const row of unique(rows)) {
      if(excluded.has(row.videoId)) continue;
      const words=terms(row.title);
      if(words.some(word=>ignored.has(word))) continue;
      const common=words.filter(w=>profile.termsCount.has(w))
        .sort((a,b)=>Number(b.includes(' '))-Number(a.includes(' ')) || profile.termsCount.get(b)-profile.termsCount.get(a));
      const sameChannel=profile.channels.has(row.channelId);
      if(!common.length && !sameChannel) continue;
      matches.push({row,common,sameChannel,frequency:profile.termsCount.get(common[0])||0});
    }
    return matches.sort((a,b)=>b.common.length-a.common.length || b.frequency-a.frequency ||
      Number(b.sameChannel)-Number(a.sameChannel) || Date.parse(b.row.publishedAt)-Date.parse(a.row.publishedAt));
  }
  return {unique,summary,terms,spread,profile,recommend};
})();
