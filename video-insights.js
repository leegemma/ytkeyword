// 영상 찾기에서 받은 통계만 사용한다. 미제공 값과 공개된 0을 구분한다.
const VideoInsights = (() => {
  function count(value) {
    if (value == null || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }

  function averageVph(views, publishedAt, at = Date.now()) {
    const age = at - Date.parse(publishedAt);
    return views != null && age > 0 ? views * 3600000 / age : null;
  }

  function metrics(video = {}, channel = {}, publishedAt, at = Date.now()) {
    const viewCount = count(video.viewCount);
    const likeCount = count(video.likeCount);
    const commentCount = count(video.commentCount);
    const subscriberCount = channel.hiddenSubscriberCount ? null : count(channel.subscriberCount);
    const channelViewCount = count(channel.viewCount);
    const channelVideoCount = count(channel.videoCount);
    const avg = channelVideoCount > 0 && channelViewCount > 0 ? channelViewCount / channelVideoCount : null;
    const performance = viewCount != null && subscriberCount > 0 ? viewCount / subscriberCount : null;
    const contribution = viewCount != null && avg != null ? viewCount / avg : null;
    const hours = (at - Date.parse(publishedAt)) / 3600000;
    const days = hours > 0 ? Math.floor(hours / 24) : 0;
    const rate = n => viewCount > 0 && n != null ? n / viewCount * 100 : null;
    return {
      viewCount, likeCount, commentCount, subscriberCount, channelViewCount, channelVideoCount,
      hours, days, performance, contribution, vph: averageVph(viewCount, publishedAt, at),
      recentPerformance: performance != null && hours > 0 ? performance / Math.max(1, days) : null,
      outlierScore: contribution != null ? contribution / Math.sqrt(Math.max(1, days)) : null,
      likeRate: rate(likeCount), commentRate: rate(commentCount),
      engagement: likeCount != null && commentCount != null ? rate(likeCount + commentCount) : null,
    };
  }

  function compare(previous, current) {
    if (!previous || previous.at >= current.at || !Number.isFinite(previous.views)
        || !Number.isFinite(current.views)) return null;
    const delta = current.views - previous.views;
    const elapsed = current.at - previous.at;
    return {
      previousAt: previous.at, previousViews: previous.views, elapsed, delta,
      percent: previous.views > 0 ? delta / previous.views * 100 : null,
      hourly: delta * 3600000 / elapsed,
    };
  }

  // 영상별로 직전 측정값 하나만 보존한다. 여러 탭에서도 읽기와 갱신은 같은 트랜잭션에서 처리한다.
  function openDatabase() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('ytkw-video-views', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('last', { keyPath: 'id' });
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
  }

  async function record(results, at) {
    const db = await openDatabase();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('last', 'readwrite');
        const store = tx.objectStore('last');
        const comparisons = new Map();
        tx.oncomplete = () => resolve(comparisons);
        tx.onabort = () => reject(tx.error);
        for (const { videoId: id, viewCount: views } of results) {
          if (!Number.isFinite(views)) continue;
          const read = store.get(id);
          read.onsuccess = () => {
            const previous = read.result;
            if (previous && previous.at >= at) return;
            const current = { id, views, at };
            comparisons.set(id, compare(previous, current));
            store.put(current);
          };
        }
      });
    } finally {
      db.close();
    }
  }

  return { metrics, averageVph, compare, record };
})();
