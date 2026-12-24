const TrackingMath = (() => {
  const hour=3600000;
  const defaults={performance:10, typical:5, velocity:3000, acceleration:200, age:48};

  function nearest(points, target, tolerance) {
    let best=null;
    for(const p of points) {
      const distance=Math.abs(p[0]-target);
      if(distance<=tolerance && (!best || distance<Math.abs(best[0]-target))) best=p;
    }
    return best;
  }

  function stats(row) {
    const points=row.points;
    const last=points.at(-1);
    if(!last) return {};
    const [at,views,subs]=last;
    const ratio=(a,b)=>a!=null && b>0 ? a/b : null;
    function delta(hours,index=1) {
      const old=nearest(points,at-hours*hour,Math.min(hours/4,0.5)*hour);
      if(!old || old[index]==null || last[index]==null) return null;
      return { value:last[index]-old[index], elapsed:(at-old[0])/hour };
    }
    const h1=delta(1), h6=delta(6), h24=delta(24);
    const two=delta(2);
    const velocity=h1 ? h1.value/h1.elapsed : null;
    const prior=h1 && two ? (two.value-h1.value)/(two.elapsed-h1.elapsed) : null;
    const acceleration=prior>0 ? 100*(velocity/prior-1) : null;
    return {h1,h6,h24,sub24:delta(24,2),velocity,acceleration,
      performance:ratio(views,subs), typical:ratio(views,row.meta.baseline),
      age:row.meta.published ? (at-row.meta.published)/hour : null};
  }

  function matches(row,criteria,now) {
    if(row.kind!=='video'||!row.measured||row.error||now>row.due+30*60000) return false;
    const m=stats(row);
    const enabled=Object.keys(defaults).filter(k=>criteria[k]!=null);
    return enabled.length>0 && enabled.every(k=>Number.isFinite(m[k]) &&
      (k==='age' ? now-row.meta.published<=criteria.age*hour && m.age>=0 : m[k]>=criteria[k]));
  }

  function milestones(points,savedAt) {
    return [24,72,168].map(h=>nearest(points,savedAt+h*hour,0.5*hour));
  }

  return {defaults,stats,matches,milestones};
})();
