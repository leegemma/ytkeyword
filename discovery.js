const Discovery = (() => {
  const core=DiscoveryCore, day=86400000;
  const esc=value=>escapeHtml(value??'');
  const date=ms=>new Date(ms).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'numeric',minute:'2-digit'});
  const ignoredKey='private-discovery-ignored';
  let tab='search', sample=[], memory=[], state=null, error='', localError='';
  let busy=false, ready=false, activePlan=null, draft=null, pageSize=12;
  let source='all', days=7, minChannels=2, order='channels', board='all';
  let selectedTerm='', latestRows=new Map(), ignored=new Set();
  const active=()=>tab!=='search';
  const visible=()=>active() && searchMode==='idea';
  const isAllowed=r=>!blockedVideos.has(r.videoId) && !blockedChannels.has(r.channelId);
  const note=text=>`<p class="discover-note">${esc(text)}</p>`;
  const option=(code,label,selected)=>`<option value="${esc(code)}" ${code===selected?'selected':''}>${esc(label)}</option>`;
  const empty=text=>`<p class="watch-empty">${esc(text)}</p>`;
  const chip=(name,item,text)=>`<button type="button" class="discover-chip" data-${name}="${esc(item)}">${esc(text)}</button>`;

  function init() {
    try { ignored=new Set(JSON.parse(localStorage.getItem(ignoredKey)||'[]')); } catch {}
    $('discoveryNav').onclick=e=>{
      const button=e.target.closest('[data-discover]');
      if(button) switchTab(button.dataset.discover);
    };
    $('openSpread').onclick=()=>{source='current'; switchTab('spread');};
    $('discovery').addEventListener('click',onClick);
    $('discoveryControls').addEventListener('change',e=>{
      const el=e.target;
      if(el.id==='discoverSource') source=el.value;
      else if(el.id==='discoverDays') days=Number(el.value);
      else if(el.id==='discoverMin') minChannels=Number(el.value);
      else if(el.id==='discoverSort') order=el.value;
      else if(el.id==='discoverBoard') board=el.value;
      else return;
      pageSize=12; selectedTerm=''; render();
    });
    $('discoveryControls').addEventListener('input',()=>{
      if(tab==='countries') { draft=readPlan(); updateCost(); }
    });
    $('discoveryControls').addEventListener('submit',e=>{
      e.preventDefault();
      if(tab==='countries') runCompare();
    });
    window.addEventListener('storage',e=>{
      if(e.key===LS_KEY_REVIEWS && visible()) render();
    });
  }

  async function record(rows=[],clear=false) {
    if(rows.length) memory=core.unique([...rows,...memory]).slice(0,500);
    if(clear) memory=[];
    try {
      sample=await DiscoveryStore.access(rows.filter(isAllowed),clear);
      ready=true;
      localError='';
    } catch {
      localError='기기에 검색 표본을 저장하지 못했습니다. 이번 창의 기록만 사용합니다.';
      sample=[];
    }
    if(visible() && tab!=='countries') render();
  }

  function switchTab(next) {
    if(tab==='countries' && $('regionRows')) draft=readPlan();
    tab=next;
    selectedTerm=''; pageSize=12;
    if(searchMode!=='idea') setSearchMode('idea');
    else applySearchMode();
  }

  function open() {
    $('ideaScan').hidden=active();
    $('discovery').hidden=!active();
    for (const b of $('discoveryNav').querySelectorAll('button'))
      b.setAttribute('aria-pressed',String(b.dataset.discover===tab));
    if(!active()) {
      resultCountEl.textContent=modeCounts.idea+'개';
      return;
    }
    if(!ready) record();
    if(tab==='countries') countryControls();
    render();
    if(Tracker.connected() && (!state || Date.now()-state.at>60000)) fetchState();
    Tracker.refreshIfNeeded();
  }

  function trackingUpdated() {
    if(!Tracker.connected()) {
      state=null; activePlan=null; draft=null;
      if(visible() && tab==='countries') { countryControls(); render(); }
    }
    if(visible() && tab!=='countries') render();
  }

  function toVideo(v,at,subs=v.subs) {
    return {videoId:v.id,title:v.title,channelTitle:v.channel,channelId:v.channelId,
      publishedAt:new Date(v.published).toISOString(),measuredAt:at,viewCount:v.views,subscriberCount:subs};
  }

  function pool(scope) {
    const tracks=Tracker.samples().flatMap(r=>{
      if(!r.measured) return [];
      if(r.kind==='video') return [toVideo(r.meta,r.measured)];
      return (r.meta.recent||[]).map(v=>toVideo(v,r.measured,r.meta.subs));
    });
    const scans=(state?.samples||[]).flatMap(s=>(s.items||[]).map(v=>toVideo(v,s.measured)));
    const fromSearch=[...sample,...memory];
    const current=viewMode==='shorts'?displayResults.filter(v=>v.isShorts):displayResults;
    const rows=scope==='current'?current:scope==='search'?fromSearch:scope==='track'?tracks:
      scope==='regions'?scans:[...fromSearch,...tracks,...scans,...savedVideos];
    return core.unique(rows.filter(isAllowed));
  }

  function video(row,reason='',actions='') {
    latestRows.set(row.videoId,row);
    const id=esc(row.videoId);
    const saved=savedVideoIds.has(row.videoId);
    const link='https://www.youtube.com/watch?v='+encodeURIComponent(row.videoId);
    const ratio=row.viewCount!=null && row.subscriberCount>0 ? row.viewCount/row.subscriberCount : null;
    const published=Date.parse(row.publishedAt);
    return `<article class="discover-video" data-video="${id}">
      <a href="${link}" target="_blank" rel="noopener" tabindex="-1" aria-hidden="true"><img loading="lazy" alt="" src="https://i.ytimg.com/vi/${encodeURIComponent(row.videoId)}/mqdefault.jpg"></a>
      <div><a class="watch-title" href="${link}" target="_blank" rel="noopener">${esc(row.title)}</a>
        <div class="discover-byline">${esc(row.channelTitle)} · ${Number.isFinite(published)?esc(fmtDate(new Date(published))):'게시일 미상'}
          · 조회 ${fmt(row.viewCount)}회${ratio==null?'':' · 구독자 대비 '+esc(fmtMultiplier(ratio,'배'))}</div>
        ${reason?`<div class="discover-reason">${esc(reason)}</div>`:''}
      </div>
      <div class="discover-actions">
        <button type="button" data-dsave aria-pressed="${saved}">${STAR_ICON} ${saved?'저장됨':'저장'}</button>
        ${Tracker.button(row.videoId)} ${reviewButton(row.videoId)} ${actions}
      </div></article>`;
  }

  function render() {
    if(!visible()) return;
    const message=$('discoverMessage');
    message.textContent=[tab==='countries'?error:localError].filter(Boolean).join(' ');
    message.hidden=!message.textContent;
    latestRows.clear();
    if(tab==='spread') renderSpread();
    if(tab==='personal') renderPersonal();
    if(tab==='countries') renderCountries();
  }

  function footer() {
    return `<div class="discover-foot">검색 표본 ${fmt(sample.length)}개 · 이 기기에 최근 29일, 최대 2,500개 보관
      <button type="button" class="link-btn" data-clear-sample>검색 표본 지우기</button></div>`;
  }

  function renderSpread() {
    const rows=pool(source);
    const groups=core.spread(rows,Date.now(),days,minChannels);
    if(order==='growth') groups.sort((a,b)=>(b.count-b.before)-(a.count-a.before));
    if(order==='hits') groups.sort((a,b)=>b.hits-a.hits);
    resultCountEl.textContent=fmt(groups.length)+'개 소재';
    $('discoveryControls').innerHTML=`<div class="discover-tools">
      <label>표본 <select id="discoverSource">${[['all','전체 · 저장 포함'],['current','현재 영상 찾기 결과'],['search','누적 검색'],['track','추적 영상·채널'],['regions','국가 비교']].map(([k,v])=>option(k,v,source)).join('')}</select></label>
      <label>게시 기간 <select id="discoverDays">${[1,3,7,14].map(n=>option(n,n+'일',days)).join('')}</select></label>
      <label>최소 채널 <select id="discoverMin">${[1,2,3,5,10].map(n=>option(n,n+'개',minChannels)).join('')}</select></label>
      <label>정렬 <select id="discoverSort">${[['channels','채널 많은 순'],['growth','게시 증가순'],['hits','10배 영상순']].map(([k,v])=>option(k,v,order)).join('')}</select></label>
      <span class="discover-free">추가 검색 0회</span></div>`;
    const chosen=groups.find(g=>g.term===selectedTerm)||groups[0];
    const max=groups.reduce((m,g)=>Math.max(m,g.count),1);
    const buttons=groups.slice(0,pageSize).map(g=>{
      const diff=g.count-g.before;
      const delta=g.before?(diff>0?'+':'')+Math.round(diff/g.before*100)+'%':'이전 0개';
      return `<button type="button" data-topic="${esc(g.term)}" aria-pressed="${chosen===g}">
        <span><b>${esc(g.term)}</b><i style="width:${100*g.count/max}%"></i></span><span>${g.channels}</span><span>${g.before} → <b>${g.count}</b></span>
        <span class="${diff>0?'watch-up':diff<0?'watch-down':''}">${delta}</span><span>${g.known?g.hits+' / '+g.known:'–'}</span></button>`;
    }).join('');
    $('discoverBody').innerHTML=note(`영상 ${fmt(rows.length)}개 중 최근 ${days}일과 그 직전 ${days}일에 게시된 제목을 비교합니다. 영상 ID별 1회 집계 · 10배 칸은 구독자 대비 조회수 10배 이상인 영상 수와 계산 가능한 영상 수입니다.`)+
      (chosen?`<div class="discover-split"><div class="discover-topics">
        <div><span>제목 공통어</span><span>채널</span><span>이전 → 최근</span><span>증감</span><span>10배</span></div>
        ${buttons}${groups.length>pageSize?chip('more','','소재 더 보기'):''}
        </div><div class="discover-list"><div class="discover-heading"><h3>${esc(chosen.term)}</h3>${chip('compare',chosen.term,'국가 비교')}</div>
        ${note(`${chosen.count}개 영상 · ${chosen.channels}개 채널 · 조회수 중앙값 ${fmt(chosen.median)}회`)}
        ${chosen.items.slice().sort((a,b)=>b.viewCount-a.viewCount).slice(0,20).map(row=>video(row)).join('')}
        ${chosen.count>20?note('조회수 상위 20개 표시'):''}</div></div>`:
        empty('여러 제목에서 공통어를 찾지 못했습니다. 최소 채널 수를 낮추거나 게시 기간을 늘려 보세요.'))+
      note('수집한 결과 안의 게시 빈도입니다. 검색량이나 YouTube 전체 추세와 다를 수 있습니다.')+footer();
  }

  function renderPersonal() {
    const saved=savedVideos.filter(v=>isAllowed(v) &&
      (board==='all' || (board==='unfiled'?isUnclassifiedVideo(v):v.boardId===board)));
    const profile=core.profile(saved);
    const excluded=new Set([...savedVideoIds,...[...reviews.keys()].filter(isReviewed)]);
    const candidates=pool('all').filter(r=>!excluded.has(r.videoId));
    const matches=core.recommend(candidates,profile,excluded,ignored);
    const top=[...profile.termsCount].filter(([word])=>!ignored.has(word))
      .sort((a,b)=>b[1]-a[1]).slice(0,10);
    resultCountEl.textContent=fmt(matches.length)+'개 추천';
    $('discoveryControls').innerHTML=`<div class="discover-tools">
      <label>추천 기준 <select id="discoverBoard">${[{id:'all',name:'저장 전체'},...boards,{id:'unfiled',name:'미분류'}].map(b=>option(b.id,b.name,board)).join('')}</select></label>
      <span class="discover-free">추가 검색 0회</span></div>
      <div class="discover-profile"><h3>저장한 영상 ${fmt(saved.length)}개의 공통어</h3>
      <div class="discover-actions">${top.map(([w,n])=>chip('compare',w,w+' · '+n)).join('')}</div>
      ${note('단어를 누르면 국가 비교 검색어로 옮깁니다. 저장한 제목과 겹치는 표현이 많거나 저장한 채널의 영상부터 보여줍니다.')}
      ${ignored.size?`<div class="discover-actions">숨긴 소재 ${[...ignored].map(w=>chip('unmute',w,w+' ×')).join('')}</div>`:''}</div>`;
    $('discoverBody').innerHTML=note(`저장·검토·차단을 제외한 후보 ${fmt(candidates.length)}개 중 ${fmt(matches.length)}개 일치 · ‘관심 없음’을 누르면 해당 표현이 포함된 추천을 숨깁니다.`)+
      (matches.length?`<div class="discover-list">${matches.slice(0,pageSize).map(m=>{
        const why=[m.common.length?'저장 제목과 일치 · '+m.common.slice(0,3).join(', '):'',m.sameChannel?'저장한 채널':''].filter(Boolean).join(' · ');
        return video(m.row,why,m.common.length?chip('mute',m.common[0],m.common[0]+' 관심 없음'):'');
      }).join('')}</div>${matches.length>pageSize?chip('more','','추천 더 보기'):''}`:
        empty(!saved.length?'이 조건에 저장한 영상이 없습니다. 다른 보드를 선택하세요.':'일치하는 새 영상이 없습니다. 영상 찾기·아이디어 검색·국가 비교·추적 결과에서 추천을 찾습니다.'))+footer();
  }

  const regionName=code=>REGIONS.find(r=>r.code===code)?.label||code;
  const regions=()=>REGIONS.filter(r=>r.code && !['CN','RU'].includes(r.code));
  const basePlan=term=>['KR','US','JP'].map(region=>({region,query:term}));
  function readPlan() {
    const rows=[...$('regionRows').querySelectorAll('.region-query')];
    const term=rows[0]?.querySelector('input').value.trim()||'';
    return rows.map(el=>({region:el.querySelector('select').value,
      query:(el.querySelector('input').value.trim()||term).normalize('NFC').replace(/\s+/gu,' ')}));
  }

  function countryControls() {
    const inputs=draft||state?.recent||state?.plan||basePlan(keywordInput.value.trim());
    $('discoveryControls').innerHTML=`<form id="regionForm">
      <div class="discover-heading"><h3>국가별 검색 결과 비교</h3><button class="link-btn" type="button" data-refresh>기록 새로고침</button></div>
      <div id="regionRows">${inputs.map((p,i)=>`<div class="region-query">
        <select aria-label="비교 국가 ${i+1}">${regions().map(r=>option(r.code,r.flag+' '+r.label,p.region)).join('')}</select>
        <input aria-label="${i?'현지 검색어 '+(i+1):'기본 검색어'}" maxlength="80" value="${esc(i && inputs[0].query===p.query?'':p.query)}"
          placeholder="${i?'기본 검색어 사용 · 현지어 입력 가능':'기본 검색어'}" ${i?'':'required'}>
        ${inputs.length>2?`<button data-remove-region="${i}" type="button" aria-label="${esc(regionName(p.region))} 제외">×</button>`:''}
        </div>`).join('')}</div>
      <div class="discover-tools">
        ${inputs.length<5?chip('add-region','','+ 국가 추가'):''}
        <span id="regionCost" role="status"></span>
        <button class="primary-btn" id="compareCountries">비교하기</button>
        <button class="discover-chip" id="scheduleCountries" type="button" data-schedule>${state?.plan?'자동 비교 변경':'매일 자동 비교 켜기'}</button>
      </div>
      <div id="dailyPlan"></div>
      ${note('국가당 최근 14일 관련도순 최대 50개 · 하루 10회 한도 · 같은 날 같은 국가와 검색어는 재사용합니다. 한도 초기화는 미국 태평양 자정입니다.')}
    </form>`;
    updateCost();
  }

  function updateCost() {
    if(!$('regionCost')) return;
    const plan=readPlan();
    const nowDay=quotaDay();
    const today=(state?.samples||[]).filter(s=>s.day===nowDay);
    const needed=plan.filter(p=>!today.some(s=>s.region===p.region && s.query===p.query)).length;
    const duplicate=new Set(plan.map(p=>p.region)).size!==plan.length;
    const invalid=!plan[0].query || duplicate || !state || busy;
    const balance=Math.max(0,Math.min(10-today.length,100-quotaCounts().breakdown.search-today.length));
    const text=!Tracker.connected()?'추적 탭에서 서버를 연결하세요.':busy?'서버 확인 중…':!state?'서버 기록 대기 중':
      duplicate?'중복 국가를 변경하세요.':!plan[0].query?`국가 비교 잔여 ${balance} / 10회`:
        `이번 검색 ${needed}회 · 최대 ${needed*2}유닛 · 오늘 ${balance}회 남음${needed>balance?' · 잔여 횟수 부족':''}`;
    $('regionCost').textContent=text;
    $('compareCountries').disabled=invalid || needed>balance;
    $('scheduleCountries').disabled=invalid;
    $('scheduleCountries').textContent=state?.plan?'자동 비교 변경':'매일 자동 비교 켜기';
    $('dailyPlan').innerHTML=state?.plan?`<div class="discover-actions">매일 ${state.plan.length}회 예정 · ${esc(state.plan.map(p=>regionName(p.region)+' '+p.query).join(' / '))}
      ${chip('load-plan','','설정 보기')}${chip('stop','','자동 비교 끄기')}</div>`:'';
  }

  async function runCompare(action='compare') {
    if(busy || !state) return;
    const plan=readPlan();
    if(action==='compare' && state.day!==quotaDay()) {
      draft=plan;
      await fetchState();
      showToast('한도가 초기화됐습니다. 예상 사용량을 다시 확인하세요.');
      return;
    }
    if(action==='schedule' && !confirm(`다음 한도 초기화부터 브라우저를 닫아도 매일 검색 ${plan.length}회와 최대 ${plan.length*2}유닛을 씁니다. 이 조건으로 자동 비교를 설정할까요?`)) return;
    draft=plan;
    await fetchState({action,plan});
  }

  async function fetchState(command) {
    if(busy) return;
    busy=true;
    error='';
    updateCost();
    try {
      const data=await Tracker.countries(command);
      state=data;
      if(command?.action==='compare') activePlan=command.plan;
      else if(!command) activePlan=null;
      if(command?.action==='schedule') showToast('다음 초기화부터 매일 비교합니다.');
      if(command?.action==='stop') showToast('자동 비교를 껐습니다.');
      if(tab==='countries' && !draft && !$('regionForm')?.contains(document.activeElement)) countryControls();
    } catch(err) {
      error=err.name==='TimeoutError'?'응답이 지연됩니다. 기록 새로고침으로 확인하세요.':err.message;
    } finally {
      busy=false;
      render();
    }
  }

  function renderCountries() {
    updateCost();
    resultCountEl.textContent='0개';
    const plan=activePlan||state?.recent;
    if(!plan) {
      $('discoverBody').innerHTML=empty(!Tracker.connected()?'국가 비교에는 개인 추적 서버 연결이 필요합니다.':
        busy?'기록 확인 중…':'기본 검색어를 입력하세요. 미국과 일본에 현지 검색어를 따로 넣을 수 있습니다.');
      return;
    }
    const matched=plan.map(p=>state.samples.find(s=>s.region===p.region && s.query===p.query));
    const groups=matched.map((s,i)=>{
      const rows=(s?.items||[]).map(v=>toVideo(v,s.measured)).filter(isAllowed);
      const stats=core.summary(rows);
      return {...plan[i],...stats,rows,sample:s,
        recent:rows.filter(r=>Date.parse(r.publishedAt)>s.measured-7*day).length};
    });
    const korean=groups.find(g=>g.region==='KR' && g.sample?.items);
    const krIds=new Set(korean?.rows.map(r=>r.videoId));
    const distinct=core.unique(groups.flatMap(g=>g.rows));
    resultCountEl.textContent=fmt(distinct.length)+'개';
    const max=Math.max(1,...groups.map(g=>g.count));
    const cards=groups.map(g=>{
      const s=g.sample;
      const heading=`<div class="discover-heading"><h3>${esc(regionName(g.region))}</h3><span>${esc(g.query)}</span></div>`;
      if(!s?.items) return `<section>${heading}${note(s?.error?s.error+' · 다음 초기화 후 재시도':s?'처리 중 · 잠시 후 기록 새로고침':'표본 없음')}</section>`;
      const outside=korean && korean!==g?g.rows.filter(v=>!krIds.has(v.videoId)):null;
      const summary=`<dl><div><dt>영상 / 채널</dt><dd>${g.count} / ${g.channels}</dd></div>
        <div><dt>직전 7일 → 최근 7일</dt><dd>${g.count-g.recent} → ${g.recent}</dd></div>
        <div><dt>조회수 중앙값</dt><dd>${fmt(g.median)}</dd></div>
        <div><dt>구독자 대비 10배 / 집계 대상</dt><dd>${g.known?g.hits+' / '+g.known:'–'}</dd></div>
        ${outside?`<div><dt>한국 표본에 없는 영상</dt><dd class="watch-up">${outside.length}개</dd></div>`:''}</dl>`;
      return `<section>${heading}<div class="discover-bar" aria-hidden="true"><i style="width:${100*g.recent/max}%"></i><i style="width:${100*(g.count-g.recent)/max}%"></i></div>
        ${summary}${note(date(s.measured)+' 기준')}${g.rows.length?`<details><summary>조회수순 영상 ${g.count}개</summary>${g.rows.slice().sort((a,b)=>b.viewCount-a.viewCount)
        .map(r=>video(r,outside && !krIds.has(r.videoId)?'한국 표본에 없음':'')).join('')}</details>`:''}</section>`;
    }).join('');
    $('discoverBody').innerHTML=note('최근 비교 결과 · 색 막대는 최근 7일, 회색은 직전 7일 게시분입니다. 국가별 검색 표본이며 시청자 국적이나 현지 조회수가 아닙니다. 같은 영상이 여러 국가에 나타날 수 있습니다.')+
      `<div class="discover-countries">${cards}</div>`;
  }

  function onClick(e) {
    const button=e.target.closest('button');
    if(!button || button.disabled || button.hasAttribute('data-track-id')) return;
    const data=button.dataset;
    const id=button.closest('[data-video]')?.dataset.video;
    if('topic' in data) {
      selectedTerm=data.topic; render();
      if(matchMedia('(max-width:900px)').matches) $('discoverBody').querySelector('.discover-list')?.scrollIntoView({block:'start'});
      return;
    }
    if('compare' in data) { draft=basePlan(data.compare); switchTab('countries'); window.scrollTo(0,0); return; }
    if('refresh' in data) { draft=readPlan(); fetchState(); return; }
    if('loadPlan' in data) { draft=state.plan; countryControls(); return; }
    if('schedule' in data || 'stop' in data) { runCompare('stop' in data?'stop':'schedule'); return; }
    if('addRegion' in data || 'removeRegion' in data) {
      draft=readPlan();
      if('addRegion' in data) {
        const next=regions().find(r=>!draft.some(d=>d.region===r.code));
        draft.push({region:next.code,query:draft[0].query});
      } else draft.splice(Number(data.removeRegion),1);
      countryControls();
      return;
    }
    if('clearSample' in data) {
      if(confirm('이 기기의 소재 분석용 검색 표본만 지울까요? 저장 영상과 추적 기록은 유지됩니다.')) record([],true);
      return;
    }
    if('more' in data) pageSize+=12;
    else if('dsave' in data && id) {
      const row=latestRows.get(id);
      toggleSave(id,{...row,thumbnail:'https://i.ytimg.com/vi/'+encodeURIComponent(id)+'/mqdefault.jpg'},{autoClassify:false});
    } else if('reviewId' in data && id) updateReviews([id],!isReviewed(id));
    else if('mute' in data || 'unmute' in data) {
      if('mute' in data) ignored.add(data.mute);
      else ignored.delete(data.unmute);
      try { localStorage.setItem(ignoredKey,JSON.stringify([...ignored])); } catch { showToast('숨김 설정은 이번 창에만 적용됩니다.'); }
    } else return;
    const expanded=[...$('discoverBody').querySelectorAll('details')].map(el=>el.open);
    render();
    $('discoverBody').querySelectorAll('details').forEach((el,i)=>{el.open=!!expanded[i];});
  }
  return {init,open,active,record,trackingUpdated};
})();
