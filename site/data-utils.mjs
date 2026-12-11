export function formatNumber(value, digits=2) {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(digits) : 'NA';
}
export function validateManifest(value) {
  if (value?.schema_version !== 1 || value.unit !== 'percent' || !Array.isArray(value.indexes) || !value.calendar?.years) throw new Error('数据清单格式不兼容，请重新构建');
  return value;
}
export function validateSeries(value) {
  if(value?.schema_version !== 1 || !/^\d{6}$/.test(value.code) || !Array.isArray(value.rows)) throw new Error('历史数据格式错误');
  let previous='';
  for(const row of value.rows){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(row.trade_date) || row.trade_date<=previous) throw new Error('历史数据日期重复或无序');
    previous=row.trade_date;
    for(const key of ['dividend_percent','bond_percent','spread_pp']) if(row[key]!==null && (typeof row[key]!=='number'||!Number.isFinite(row[key]))) throw new Error('历史数据包含非法数值');
    if(row.spread_pp!==null && (row.dividend_percent===null||row.bond_percent===null||Math.abs(row.dividend_percent-row.bond_percent-row.spread_pp)>1e-6)) throw new Error('股债差与两项收益率不一致');
  }
  return value;
}
export function expectedDate(calendar, now=new Date()){
  const china = new Date(now.getTime()+8*3600000);
  let day = new Date(Date.UTC(china.getUTCFullYear(),china.getUTCMonth(),china.getUTCDate()));
  if(china.getUTCHours()<15) day.setUTCDate(day.getUTCDate()-1);
  for(let i=0;i<370;i++){
    const iso=day.toISOString().slice(0,10), spec=calendar.years[iso.slice(0,4)];
    if(!spec) return null;
    const open = spec.sessions ? spec.sessions.includes(iso) : day.getUTCDay()!==0 && day.getUTCDay()!==6 && !spec.closures.some(([a,b])=>a<=iso&&iso<=b);
    if(open) return iso;
    day.setUTCDate(day.getUTCDate()-1);
  }
  return null;
}
export function selectRange(rows, years){
  if(years==='all'||!rows.length) return rows;
  const date=new Date(rows.at(-1).trade_date+'T00:00:00Z');
  date.setUTCFullYear(date.getUTCFullYear()-Number(years));
  return rows.filter(r=>r.trade_date>=date.toISOString().slice(0,10));
}

// 只在所选区间计算描述性统计。rows 含每个交易日，保留空行以阻断跨缺口收益。
export function compareETF(rows) {
  const pairs = rows.filter(r => Number.isFinite(r.spread_pp) && Number.isFinite(r.etf_close) && r.etf_close > 0);
  const changes = [];
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1], b = rows[i];
    if ([a.spread_pp, b.spread_pp, a.etf_close, b.etf_close].every(Number.isFinite) && a.etf_close > 0 && b.etf_close > 0)
      changes.push([b.spread_pp - a.spread_pp, b.etf_close / a.etf_close - 1]);
  }
  function stats(points) {
    const n = points.length;
    if (n < 2) return {r:null, n};
    const mx = points.reduce((s, p) => s + p[0], 0) / n, my = points.reduce((s, p) => s + p[1], 0) / n;
    let xx = 0, yy = 0, xy = 0;
    for (const [x, y] of points) {
      xx += (x - mx) ** 2; yy += (y - my) ** 2; xy += (x - mx) * (y - my);
    }
    const sx = points.every(p=>p[0]===points[0][0]) ? 0 : Math.sqrt(xx/(n-1));
    const sy = points.every(p=>p[1]===points[0][1]) ? 0 : Math.sqrt(yy/(n-1));
    return {r:sx && sy ? Math.max(-1,Math.min(1,xy/Math.sqrt(xx*yy))) : null, n, mx, my, sx, sy};
  }
  const levels = stats(pairs.map(r=>[r.spread_pp,r.etf_close]));
  const values = rows.map(r=>{
    const matched = Number.isFinite(r.spread_pp) && Number.isFinite(r.etf_close) && r.etf_close > 0;
    return {...r, spread_z:matched && levels.sx ? (r.spread_pp-levels.mx)/levels.sx : null,
      etf_z:matched && levels.sy ? (r.etf_close-levels.my)/levels.sy : null};
  });
  return {values, levels, changes:stats(changes)};
}
export function decisionText(latest, expected, now=new Date()){
  if(!expected) return '交易日历待核验';
  if(!latest || latest.trade_date!==expected) return '等待同日数据补齐';
  if(!latest.tplus1_ready) return '回补或迟到数据 · 不满足原定次日开盘';
  if(!latest.tplus1_open || now>=new Date(latest.tplus1_open)) return '原定开盘已过 · 等待新的收盘数据';
  return '数据时点条件已满足 · 仅供观察';
}
