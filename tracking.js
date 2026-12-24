// 개인 연결 키는 ytkw: 백업과 Gist에 포함하지 않는다.
const Tracker = (() => {
  const endpoint = 'https://ytkeyword-tracker.ytkeyword.workers.dev/v1/tracks';
  const storageKey = 'private-tracker-token';
  const criteriaKey = 'private-tracker-filters';
  const periods = {0:'자동',30:'30분',60:'1시간',180:'3시간',360:'6시간',720:'12시간',1440:'24시간'};
  const fields = { performance:'구독자 대비 ≥ 배', typical:'평소 대비 ≥ 배', velocity:'최근 시간당 ≥ 회',
    acceleration:'증가 속도 변화 ≥ %', age:'게시 후 ≤ 시간' };
  const tabs = ['video','hot','channel','saved'];
  const icon = '<svg class="ui-icon" aria-hidden="true"><use href="#ui-trending-up"></use></svg>';
  let token = localStorage.getItem(storageKey);
  let rows = new Map(), busy = false, loaded = false, snapshot = null;
  let message = '', tab = 'video';
  let criteria = {...TrackingMath.defaults};
  try { Object.assign(criteria,JSON.parse(localStorage.getItem(criteriaKey))); } catch {}

  const esc = value=>escapeHtml(value ?? '');
  const time = at=>at ? new Date(at).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}) : '–';
  const label = (n,unit='')=>n==null ? '–' : metricNumber(n)+unit;
  const url = row=>'https://www.youtube.com/'+(row.kind==='video'?'watch?v=':'channel/')+encodeURIComponent(row.id);
  const title = row=>`<a class="watch-title" href="${url(row)}" target="_blank" rel="noopener">${esc(row.meta.title||row.id)}</a>`;
  const stat = (name,value)=>`<div><dt>${name}</dt><dd>${value}</dd></div>`;
  function signed(value,unit='') {
    if(value==null) return '–';
    return `<span class="${value>0?'watch-up':value<0?'watch-down':''}">${value>0?'+':''}${label(value,unit)}</span>`;
  }
  function delta(d) {
    return d ? `<span title="측정 간격 ${intervalLabel(d.elapsed*3600000)}">${signed(d.value)}</span>` : '–';
  }

  function button(id,kind='video') {
    if (!id) return '';
    const active = rows.has(id);
    return `<button class="track-btn" type="button" data-track-id="${esc(id)}" data-track-kind="${kind}"
      aria-pressed="${active}" title="${active?'추적 종료 및 기록 삭제':'자동 추적 시작'}">${icon} ${active?'추적 중':'추적'}</button>`;
  }
  function sync() {
    $('trackCount').textContent = rows.size;
    setModeCount('tracking',rows.size);
    document.querySelectorAll('[data-track-id]').forEach(b=>{
      const active = rows.has(b.dataset.trackId);
      if (String(active)!==b.getAttribute('aria-pressed')) b.outerHTML=button(b.dataset.trackId,b.dataset.trackKind);
    });
    if (currentDetail?.result) detail(currentDetail.result);
    render();
    Discovery.trackingUpdated();
    if(!quotaModal.classList.contains('hidden')) renderQuotaModal();
  }

  function connectModal() {
    $('trackMessage').textContent = '';
    $('trackToken').value = '';
    $('disconnectTrack').hidden = !token;
    $('trackConnect').classList.remove('hidden');
  }

  async function load(command, newKey) {
    if (busy || (!token && !newKey)) return;
    busy=true;
    message='';
    $('trackStatus').textContent=command ? '수집 설정을 반영하는 중…' : '추적 기록을 불러오는 중…';
    $('trackReload').disabled=true;
    const key = newKey || token;
    try {
      const options={headers:{Authorization:'Bearer '+key},cache:'no-store',credentials:'omit',
        redirect:'error',signal:AbortSignal.timeout(45000)};
      if (command) {
        options.method='POST';
        options.headers['Content-Type']='application/json';
        options.body=JSON.stringify(command);
      }
      const res=await fetch(endpoint,options);
      const data=await res.json();
      if (!res.ok || !Array.isArray(data.rows)) throw new Error(data.error||'서버 연결 실패');
      if (newKey) {
        localStorage.setItem(storageKey,key);
        token=key;
        $('trackToken').value='';
        $('trackConnect').classList.add('hidden');
        showToast('개인 추적 서버 연결 완료');
      }
      if(token!==key) return;
      snapshot=data;
      rows=new Map(data.rows.map(r=>[r.id,r]));
      loaded=true;
      if(command) {
        const row=rows.get(command.id);
        showToast(row?.error || ({add:'자동 추적 시작',remove:'추적 종료 및 기록 삭제',interval:'수집 주기 변경',refresh:'측정 완료'})[command.action]);
      }
    } catch (err) {
      message = err.name==='TimeoutError' ? '수집 요청이 지연됩니다. 새로고침으로 확인하세요.' :
        err.name==='TypeError' ? '추적 서버에 연결할 수 없습니다.' : err.message;
      $('trackMessage').textContent=message;
      if(command || newKey) showToast(message);
    } finally {
      busy=false;
      $('trackReload').disabled=false;
      sync();
    }
  }

  function graph(row) {
    const points=row.points;
    if(!points.length) return '';
    const start=points[0],last=points.at(-1);
    const summary=`<div class="watch-caption"><span>실측 ${points.length}회 · ${time(start[0])}</span><span>${fmt(start[1])} → ${fmt(last[1])}회</span></div>`;
    if (points.length<2) return summary + '<p class="track-note">두 번째 측정부터 그래프가 표시됩니다.</p>';
    const values=points.map(p=>p[1]);
    const min=Math.min(...values),max=Math.max(...values);
    const x=t=>4+592*(t-start[0])/(last[0]-start[0]);
    const y=v=>max===min ? 55 : 103-96*(v-min)/(max-min);
    const line=points.map(p=>x(p[0]).toFixed(1)+','+y(p[1]).toFixed(1)).join(' ');
    return `${summary}<svg class="watch-graph" role="img" aria-label="추적 기간 조회수, 최저 ${fmt(min)}회, 최고 ${fmt(max)}회" viewBox="0 0 600 110" preserveAspectRatio="none">
      <path d="M4 7H596 M4 55H596 M4 103H596" stroke="var(--border-muted)" stroke-dasharray="4 4"/>
      <polygon points="4,108 ${line} 596,108" fill="var(--green-soft)"/>
      <polyline points="${line}" fill="none" stroke="var(--focus-ring)" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
      ${points.length<=80?points.map(p=>`<circle cx="${x(p[0])}" cy="${y(p[1])}" r="3" fill="var(--focus-ring)"><title>${time(p[0])} · ${fmt(p[1])}회</title></circle>`).join(''):''}
    </svg><div class="watch-caption"><span>최저 ${fmt(min)}</span><span>최고 ${fmt(max)}</span><span>${time(last[0])}</span></div>`;
  }
  function detail(video) {
    const row=rows.get(video.videoId);
    const measured=$('detailMeasured');
    measured.hidden=!row;
    measured.innerHTML=row ? graph(row) : '';
    $('growthChart').closest('.growth-section').hidden=!!row || video.viewCount==null;
  }
  function controls(row) {
    const choices=Object.entries(periods).map(([k,v])=>`<option value="${k}" ${+k===row.interval_min?'selected':''}>${v}</option>`).join('');
    return `<div class="watch-controls">
      <label>주기 <select data-watch-interval aria-label="수집 주기">${choices}</select></label>
      <button data-watch-action="refresh" title="마지막 측정 후 5분부터 가능">지금 측정</button>
      <button data-watch-action="remove">추적 종료</button>
    </div>`;
  }
  function card(row,metrics,extra='') {
    const isVideo=row.kind==='video';
    const image=isVideo ? `<a href="${url(row)}" target="_blank" rel="noopener"><img loading="lazy" alt="" src="https://i.ytimg.com/vi/${encodeURIComponent(row.id)}/mqdefault.jpg"></a>` : '';
    return `<article class="watch-item" data-watch-row="${esc(row.id)}">
      <header>${image}<div class="watch-info">${title(row)}
        <div class="watch-meta">${isVideo?esc(row.meta.channel || '')+' · ':''}측정 ${time(row.measured)} · 다음 ${time(row.due)} 예정</div>
        ${row.error?`<div class="watch-down">${esc(row.error)}</div>`:''}
      </div>${controls(row)}</header>
      <dl class="watch-metrics">${metrics}</dl>${extra}
      ${row.points.length?`<details class="watch-history"><summary>실측 그래프 · ${row.points.length}회</summary>${graph(row)}</details>`:''}
    </article>`;
  }
  function videoCard(row) {
    const m=TrackingMath.stats(row);
    const meta=row.meta;
    return card(row,stat('조회수',fmt(meta.views))+stat('1시간 증감',delta(m.h1))+stat('6시간 증감',delta(m.h6))+
      stat('24시간 증감',delta(m.h24))+stat('속도 변화',signed(m.acceleration,'%'))+
      stat('구독자 대비',label(m.performance,'배'))+stat('평소 대비',label(m.typical,'배')),
      `<div class="watch-meta">구독자 ${fmt(meta.subs)} · 비교 영상 ${meta.baselineSize??0}개 중앙값 ${fmt(meta.baseline)}회 · 게시 ${time(meta.published)}</div>`);
  }
  function channelCard(row) {
    const m=TrackingMath.stats(row), meta=row.meta;
    const recent=meta.recent||[];
    const fresh=recent.filter(v=>v.published>row.added);
    const hit=meta.monthCount && meta.hits!=null ? `${meta.hits}/${meta.monthCount} (${label(meta.hits/meta.monthCount*100,'%')})` : '–';
    const list=recent.map(v=>`<li>${v.published>row.added?'<b class="watch-up">신규</b>':''}
      <a href="https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}" target="_blank" rel="noopener">${esc(v.title)}</a>
      <span>${time(v.published)} · ${fmt(v.views)}회 · ${meta.baseline>0?label(v.views/meta.baseline,'배'):'–'}</span>
      ${button(v.id)}</li>`).join('');
    return card(row,stat('구독자',fmt(meta.subs))+stat('24시간 구독자',delta(m.sub24))+
      stat('누적 조회수',fmt(meta.views))+stat('24시간 조회',delta(m.h24))+
      stat('최근 영상 중앙값',fmt(meta.baseline))+stat('30일 내 3배 이상',hit),
      `<details class="watch-uploads"><summary>최근 업로드 ${recent.length}개 · 추적 후 신규 ${fresh.length}개</summary>
      <p class="track-note">최근 공개 영상 최대 20개 중앙값과 비교합니다. 30일 집계는 최근 50개 범위입니다.</p>
      <ul>${list}</ul></details>`);
  }
  function savedCard(v) {
    const row=rows.get(v.videoId);
    if(!row) return `<article class="watch-item"><header><div class="watch-info">${title({id:v.videoId,kind:'video',meta:v})}
      <div class="watch-meta">저장 ${time(v.savedAt)} · 저장 기록 ${fmt(v.viewCount)}회</div></div>${button(v.videoId)}</header></article>`;
    const last=row.points.at(-1);
    const milestones=TrackingMath.milestones(row.points,v.savedAt);
    const multiple=v.viewCount>0 && last && last[0]>=v.savedAt ? last[1]/v.viewCount : null;
    return card(row,stat('저장 기록',fmt(v.viewCount))+milestones.map((point,i)=>stat(['24시간 후','3일 후','7일 후'][i],
      point?`<span title="${time(point[0])}">${fmt(point[1])}</span>`:'–')).join('')+
      stat('최근 조회수',fmt(last?.[1]))+stat('저장 대비',label(multiple,'배')),
      `<div class="watch-meta">저장 ${time(v.savedAt)} · 추적 시작 ${time(row.added)} · 측정 오차 ±30분 이내</div>`);
  }

  function hotForm() {
    return `<form id="hotCriteria">${Object.entries(fields).map(([key,name])=>
      `<label>${name}<input name="${key}" type="number" min="0" step="any" placeholder="제외" value="${esc(criteria[key])}"></label>`).join('')}
      <button class="primary-btn">조건 적용</button></form>
      <p class="track-note">입력한 조건을 모두 충족한 영상만 표시합니다. 빈칸은 제외합니다. 속도 변화는 직전 1시간과 그 전 1시간의 조회 속도를 비교합니다.</p>`;
  }

  function render() {
    const enabled=token && loaded;
    const status=$('trackStatus');
    $('trackReload').hidden=!token;
    $('trackSettings').textContent=token?'연결 관리':'서버 연결';
    const videos=[...rows.values()].filter(r=>r.kind==='video');
    const channels=[...rows.values()].filter(r=>r.kind==='channel');
    const hot=videos.filter(r=>TrackingMath.matches(r,criteria,Date.now()));
    const count={video:videos.length,channel:channels.length,hot:hot.length,saved:savedVideos.length};
    const titles={video:'영상',channel:'채널',hot:'급상승',saved:'저장 성과'};
    document.querySelectorAll('[data-watch-tab]').forEach(b=>{
      const key=b.dataset.watchTab;
      b.setAttribute('aria-pressed',String(key===tab));
      b.innerHTML=(key==='hot'?'<svg class="ui-icon" aria-hidden="true"><use href="#ui-flame"></use></svg> ':'')+titles[key]+' '+count[key];
    });
    if (!busy) status.textContent=message || (enabled?
      `영상 ${videos.length}/${snapshot.limits.video} · 채널 ${channels.length}/${snapshot.limits.channel} · 오늘 서버 API ${snapshot.calls}회 (미국 태평양 시간) · ${time(snapshot.at)} 갱신`:
      token?'서버 기록 확인 중…':'이 기기에 전용 연결 키를 등록하세요.');
    const heartbeat=snapshot?.scheduler;
    const late=heartbeat && (!heartbeat.succeeded || Date.now()-heartbeat.checked>15*60000);
    if(enabled && !busy && !message) {
      status.textContent+=!heartbeat?' · 첫 자동 점검 대기 중':
        ' · 서버 자동 점검 '+time(heartbeat.checked)+(late?' (지연 또는 실패)':'');
    }
    status.classList.toggle('watch-down',!!message || !!late);
    $('trackIntro').innerHTML=tab==='hot'?hotForm():tab==='saved'?
      '<p class="track-note">이 브라우저에서 저장한 영상입니다. 별표와 추적은 독립적으로 관리됩니다. 추적 전 과거 구간은 복원되지 않습니다.</p>':
      '<p class="track-note">자동 주기 · 영상은 게시 후 1일까지 30분, 3일까지 1시간, 7일까지 3시간, 이후 12시간마다 수집합니다. 채널은 1시간마다 확인합니다. 서버가 5분마다 수집 대상을 확인합니다.</p>';
    const target=$('trackRows');
    const expanded=new Set([...target.querySelectorAll('details[open]')].map(el=>el.closest('article').dataset.watchRow+el.className));
    const empty={
      video:'영상 찾기에서 추적을 누르면 여기에 표시됩니다.',
      hot:'조건에 맞는 실측 기록이 없습니다. 속도 변화에는 최소 2시간의 수집 기록이 필요합니다.',
      channel:'채널 찾기에서 추적할 채널을 선택하세요.',
      saved:'저장한 영상이 없습니다.',
    };
    const content=tab==='saved'?savedVideos.map(savedCard):!enabled?[]:tab==='channel'?channels.map(channelCard):
      (tab==='hot'?hot:videos).map(videoCard);
    target.innerHTML=content.join('') || `<p class="watch-empty">${enabled||tab==='saved'?empty[tab]:'서버 연결 후 추적 기록을 확인할 수 있습니다.'}</p>`;
    target.querySelectorAll('details').forEach(el=>{el.open=expanded.has(el.closest('article').dataset.watchRow+el.className)});
  }

  function open() {
    render();
    refreshIfNeeded();
  }

  function refreshIfNeeded() {
    if(token && (!snapshot || Date.now()-snapshot.at>60000)) load();
  }

  async function countries(command) {
    const key=token;
    if(!key) throw new Error('추적 탭에서 개인 서버를 연결하세요.');
    const options={headers:{Authorization:'Bearer '+key},cache:'no-store',credentials:'omit',
      redirect:'error',signal:AbortSignal.timeout(45000)};
    if(command) {
      options.method='POST';
      options.headers['Content-Type']='application/json';
      options.body=JSON.stringify(command);
    }
    const response=await fetch(endpoint.replace('/tracks','/countries'),options);
    const data=await response.json();
    if(token!==key || !response.ok || !Array.isArray(data.samples))
      throw new Error(data.error||'국가 비교 정보를 불러올 수 없습니다.');
    if(command) await load();
    return data;
  }

  function execute(id,kind,action,interval=0) {
    if (busy) { showToast('진행 중인 요청을 먼저 완료합니다.'); return; }
    if (!token) { connectModal(); return; }
    if (!loaded) { load(); return; }
    if (action==='remove' && !confirm('추적을 종료하고 이 항목의 서버 측정 기록을 삭제할까요? 저장과 검토 상태는 유지됩니다.')) return;
    load({id,kind,action,interval});
  }

  function init() {
    $('trackSettings').onclick=connectModal;
    $('trackReload').onclick=()=>load();
    $('trackForm').onsubmit=e=>{
      e.preventDefault();
      const key=$('trackToken').value.trim();
      if(!/^[\w-]{43}$/.test(key)) {
        $('trackMessage').textContent='전용 연결 키 형식을 확인하세요.';
        return;
      }
      load(null,key);
    };
    $('disconnectTrack').onclick=()=>{
      if (busy) return;
      localStorage.removeItem(storageKey);
      token=null;
      snapshot=null;
      loaded=false;
      message='';
      rows.clear();
      $('trackToken').value='';
      $('trackConnect').classList.add('hidden');
      sync();
    };
    document.addEventListener('click',e=>{
      const button=e.target.closest('[data-track-id]');
      if(!button) return;
      e.preventDefault();
      e.stopPropagation();
      const id=button.dataset.trackId;
      execute(id,button.dataset.trackKind,rows.has(id)?'remove':'add');
    },true);
    $('trackingSection').addEventListener('click',e=>{
      const item=e.target.closest('[data-watch-tab]');
      if(item && tabs.includes(item.dataset.watchTab)) {
        tab=item.dataset.watchTab;
        render();
        return;
      }
      const action=e.target.closest('[data-watch-action]');
      if(action) {
        const row=rows.get(action.closest('article').dataset.watchRow);
        execute(row.id,row.kind,action.dataset.watchAction);
      }
    });
    $('trackRows').addEventListener('change',e=>{
      if(!e.target.matches('[data-watch-interval]')) return;
      const row=rows.get(e.target.closest('article').dataset.watchRow);
      execute(row.id,row.kind,'interval',Number(e.target.value));
    });
    $('trackIntro').addEventListener('submit',e=>{
      e.preventDefault();
      const data=new FormData(e.target);
      criteria=Object.fromEntries(Object.keys(fields).map(k=>[k,data.get(k)===''?null:Number(data.get(k))]));
      localStorage.setItem(criteriaKey,JSON.stringify(criteria));
      render();
    });
    if(location.hash==='#tracking-connect' && window.opener) {
      // 로컬 연결 파일과 키를 교환한다. URL, 방문 기록, 페이지 소스에 키를 넣지 않는다.
      const receive=e=>{
        if(e.source!==window.opener || e.origin!=='null' || !/^[\w-]{43}$/.test(e.data?.ytTrackerToken||'')) return;
        window.removeEventListener('message',receive);
        history.replaceState(null,'',location.pathname);
        window.opener=null;
        load(null,e.data.ytTrackerToken);
        setSearchMode('tracking');
      };
      window.addEventListener('message',receive);
      window.opener.postMessage('yt-track-ready','*');
    } else if (token) load();
    setInterval(()=>{
      if(!document.hidden && searchMode==='tracking' && token && !$('hotCriteria')?.contains(document.activeElement)) load();
    },300000);
  }
  return {init,button,open,detail,refreshIfNeeded,countries,connected:()=>!!token,
    samples:()=>[...rows.values()],usage:()=>snapshot && {calls:snapshot.calls,at:snapshot.at,countries:snapshot.countries}};
})();
