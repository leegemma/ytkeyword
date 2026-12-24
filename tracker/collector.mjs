export const HOUR = 3600000;
export const DAY = HOUR * 24;
export const KEEP = DAY * 29;
export const intervals = [0, 30, 60, 180, 360, 720, 1440];
export const limits = { video: 36, channel: 8 };
export const apiDay = now => new Date(now).toLocaleDateString('sv-SE', { timeZone: 'America/Los_Angeles' });

export function period(row, now) {
  if (row.interval_min) return row.interval_min;
  if (row.kind === 'channel') return 60;
  const age = (now - row.meta.published) / DAY;
  return age < 1 ? 30 : age < 3 ? 60 : age < 7 ? 180 : 720;
}

export function nextDue(row, now) {
  let due = now + period(row, now) * 60000;
  // 측정 주기가 길어져도 추적 시작 후 1·3·7일 시점을 건너뛰지 않는다.
  if (row.kind === 'video') {
    for (const day of [1, 3, 7]) {
      const at = row.added + day * DAY;
      if (at > now) due = Math.min(due, at);
    }
  }
  return due;
}

function number(value) {
  return value != null && value !== '' && Number.isFinite(+value) ? +value : null;
}

export function median(values) {
  const sorted = values.filter(Number.isFinite).sort((a,b) => a - b);
  if (!sorted.length) return null;
  const i = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[i] : (sorted[i-1] + sorted[i]) / 2;
}

export function channelSummary(uploads, now) {
  const recent = uploads.slice(0,20);
  const baseline = median(recent.map(v => v.views));
  const month = uploads.filter(v => now - v.published < 30 * DAY && v.published <= now);
  const hits = baseline > 0 ? month.filter(v => v.views >= baseline * 3).length : null;
  return { recent, baseline, hits, monthCount: month.length, limited: month.length === 50 };
}

function videoInfo(item) {
  return {
    id: item.id, title: item.snippet.title, channelId: item.snippet.channelId,
    channel: item.snippet.channelTitle, published: Date.parse(item.snippet.publishedAt),
    views: number(item.statistics?.viewCount),
  };
}

function publicError(code) {
  if (['quotaExceeded','dailyLimitExceeded'].includes(code)) return 'YouTube 일일 할당량 소진';
  if (['keyInvalid','accessNotConfigured','forbidden','ipRefererBlocked','API_KEY_HTTP_REFERRER_BLOCKED'].includes(code))
    return '서버용 YouTube API 키 권한을 확인하세요';
  return 'YouTube 통계 요청 실패';
}

export function youtube(key, request = fetch) {
  let calls = 0;
  async function list(endpoint, params) {
    const url = new URL('https://www.googleapis.com/youtube/v3/' + endpoint);
    url.search = new URLSearchParams(params);
    calls++;
    const res = await request(url, { headers: { 'X-Goog-Api-Key': key }, signal: AbortSignal.timeout(10000) });
    const data = await res.json();
    if (!res.ok || data.error) throw new Error(publicError(data.error?.errors?.[0]?.reason));
    return data.items || [];
  }
  async function videos(ids) {
    if (!ids.length) return [];
    const items = await list('videos', { id: ids.join(','), part: 'snippet,statistics',
      fields: 'items(id,snippet(title,channelId,channelTitle,publishedAt),statistics(viewCount))' });
    return items.filter(x=>x.snippet).map(videoInfo).filter(v=>v.views != null && Number.isFinite(v.published));
  }
  async function channels(ids) {
    if (!ids.length) return [];
    return list('channels', { id: ids.join(','), part: 'snippet,statistics,contentDetails',
      fields:'items(id,snippet(title),statistics(viewCount,subscriberCount,hiddenSubscriberCount,videoCount),contentDetails/relatedPlaylists/uploads)' });
  }
  async function uploads(channel, size) {
    const playlistId = channel.contentDetails?.relatedPlaylists?.uploads;
    if (!playlistId) throw new Error('업로드 목록 없음');
    const items = await list('playlistItems', { playlistId, part:'contentDetails', maxResults:size,
      fields:'items(contentDetails/videoId)' });
    const ids = [...new Set(items.map(i=>i.contentDetails?.videoId).filter(Boolean))];
    return (await videos(ids)).filter(v=>v.channelId === channel.id).sort((a,b)=>b.published-a.published);
  }
  async function search(q,regionCode,now) {
    const items=await list('search',{part:'snippet',type:'video',order:'relevance',q,regionCode,
      publishedAfter:new Date(now-14*DAY).toISOString(),maxResults:50,fields:'items(id/videoId)'});
    return [...new Set(items.map(x=>x.id?.videoId).filter(Boolean))].slice(0,50);
  }
  return { videos, channels, uploads, search, get calls() { return calls; } };
}

export function unpack(row, now) {
  const stale = !row.measured || row.measured < now - KEEP;
  const meta = stale ? {} : JSON.parse(row.metadata);
  if (meta.baselineAt && meta.baselineAt < now - KEEP) {
    delete meta.baseline; delete meta.baselineAt;
  }
  return { id:row.id, kind:row.kind, added:row.added, due:row.due, interval_min:row.interval_min,
    measured:stale ? null : row.measured, error:row.error, version:row.version, meta,
    points:JSON.parse(row.samples).filter(point=>point[0]>=now-KEEP) };
}

function fail(row, message, now) {
  row.error = message;
  row.due = now + (message.includes('할당량') ? 6 : 1) * HOUR;
}

export async function collect(rows, api, now) {
  if (!rows.length) return;
  try {
    const videos = await api.videos(rows.filter(r=>r.kind==='video').map(r=>r.id));
    const byId = new Map(videos.map(v=>[v.id,v]));
    const tracked = rows.filter(r=>r.kind==='channel').map(r=>r.id);
    const ids = [...new Set([...tracked, ...videos.map(v=>v.channelId)])];
    const channels = new Map((await api.channels(ids)).map(c=>[c.id,c]));
    // 같은 채널의 기준값은 같이 수집한다. 영상 전용 기준은 하루에 한 번만 갱신한다.
    const extra = rows.filter(r=>r.kind==='video' && (!r.meta.baselineAt || now-r.meta.baselineAt>=DAY))
      .sort((a,b)=>(a.meta.baselineAt||0)-(b.meta.baselineAt||0)).map(r=>byId.get(r.id)?.channelId)
      .filter(id=>id && !tracked.includes(id));
    const baselines = [...tracked, ...[...new Set(extra)].slice(0,5)];
    const lists = new Map();
    for (const id of baselines) {
      if (!channels.has(id)) continue;
      try { lists.set(id, await api.uploads(channels.get(id), tracked.includes(id) ? 50 : 21)); }
      catch { /* 영상 수치는 목록 조회 실패와 분리한다. */ }
    }
    for (const row of rows) {
      const video = byId.get(row.id);
      const isVideo = row.kind==='video';
      const cid = isVideo ? video?.channelId : row.id;
      const ch = channels.get(cid);
      const views = isVideo ? video?.views : number(ch?.statistics?.viewCount);
      if (views == null) {
        fail(row, '공개 통계 없음 · 일시적 오류 또는 비공개', now);
        continue;
      }
      const subs = ch?.statistics?.hiddenSubscriberCount ? null : number(ch?.statistics?.subscriberCount);
      const list = lists.get(cid);
      const meta = isVideo ? {...video, subs} : {title:ch.snippet.title, views, subs, count:number(ch.statistics.videoCount)};
      row.error = null;
      if (isVideo) {
        if (list) {
          const others = list.filter(v=>v.id!==row.id).slice(0,20);
          meta.baseline = median(others.map(v=>v.views));
          meta.baselineSize = others.length;
          meta.baselineAt = now;
        } else {
          for (const key of ['baseline','baselineAt','baselineSize']) meta[key] = row.meta[key] ?? null;
        }
      } else if (list) {
        Object.assign(meta, channelSummary(list, now));
      } else {
        row.error = '업로드 목록을 갱신하지 못했습니다';
      }
      row.meta = meta;
      row.measured = now;
      row.points.push([now, views, subs]);
      row.due = nextDue(row,now);
    }
  } catch (error) {
    const message = error.message?.startsWith('YouTube ') || error.message?.startsWith('서버용 ') ?
      error.message : '수집 실패 · 연결을 확인하세요';
    for (const row of rows) fail(row, message, now);
  }
}
