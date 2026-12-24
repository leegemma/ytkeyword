// 검색 표본은 이 브라우저에만 보관한다. API 키와 검색어, 설명, 사용자 정보는 기록하지 않는다.
const DiscoveryStore = (() => {
  const max=2500, keep=29*86400000;
  function compact(row) {
    const {videoId,title,channelId,channelTitle,publishedAt,viewCount,subscriberCount,measuredAt,duration,isShorts}=row;
    return {videoId,title,channelId,channelTitle,publishedAt,viewCount,subscriberCount,measuredAt,duration,isShorts};
  }
  function access(rows,clear=false) {
    return new Promise((resolve,reject)=>{
      const request=indexedDB.open('ytkw-discovery',1);
      request.onupgradeneeded=()=>request.result.createObjectStore('sample',{keyPath:'videoId'}).createIndex('measured','measuredAt');
      request.onerror=()=>reject(request.error);
      request.onsuccess=()=>{
        const db=request.result;
        const tx=db.transaction('sample','readwrite');
        const store=tx.objectStore('sample');
        let result=[];
        tx.oncomplete=()=>{ db.close(); resolve(result); };
        tx.onabort=()=>{ db.close(); reject(tx.error); };
        if(clear) { store.clear(); return; }
        for(const row of rows) {
          const read=store.get(row.videoId);
          read.onsuccess=()=>{
            if(!read.result || read.result.measuredAt<=row.measuredAt) store.put(compact(row));
          };
        }
        const cursor=store.index('measured').openCursor(null,'prev');
        const cutoff=Date.now()-keep;
        cursor.onsuccess=()=>{
          const entry=cursor.result;
          if (!entry) return;
          if (entry.key<cutoff || result.length>=max) entry.delete();
          else result.push(entry.value);
          entry.continue();
        };
      };
    });
  }
  return {access};
})();
