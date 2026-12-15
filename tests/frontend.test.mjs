import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {expectedDate,validateManifest,validateSeries,formatNumber,selectRange,decisionText} from '../site/data-utils.mjs';
const calendar=JSON.parse(readFileSync(new URL('../data/calendar.json',import.meta.url),'utf8'));
test('实时过期检测：盘前、盘后、休市与未知年份',()=>{
  assert.equal(expectedDate(calendar,new Date('2026-11-17T10:00:00+08:00')),'2026-11-16');
  assert.equal(expectedDate(calendar,new Date('2026-11-17T20:00:00+08:00')),'2026-11-17');
  assert.equal(expectedDate(calendar,new Date('2026-10-10T20:00:00+08:00')),'2026-10-09');
  assert.equal(expectedDate(calendar,new Date('2099-01-05T20:00:00+08:00')),null);
});
test('前端拒绝单位错误、重复日期和虚构利差',()=>{
  assert.throws(()=>validateManifest({schema_version:1,unit:'fraction',indexes:[]}));
  const row={trade_date:'2026-11-16',dividend_percent:4,bond_percent:1.6,spread_pp:2.4};
  assert.equal(validateSeries({schema_version:1,code:'000922',rows:[row]}).rows.length,1);
  assert.throws(()=>validateSeries({schema_version:1,code:'000922',rows:[row,row]}));
  assert.throws(()=>validateSeries({schema_version:1,code:'000922',rows:[{...row,spread_pp:3}]}));
});
test('样本范围不填充历史；缺失数值显示 NA',()=>{
  const rows=[{trade_date:'2020-01-01'},{trade_date:'2026-11-16'}];
  assert.equal(selectRange(rows,'1').length,1);assert.equal(selectRange(rows,'all').length,2);
  assert.equal(formatNumber(null),'NA');assert.equal(formatNumber(0),'0.00');
});
test('迟到和过期数据不得显示为下一开盘已就绪',()=>{
  const row={trade_date:'2026-11-16',tplus1_ready:false,tplus1_open:'2026-11-17T09:30:00+08:00'};
  assert.match(decisionText(row,'2026-11-16'),/迟到/);
  assert.match(decisionText({...row,tplus1_ready:true},'2026-11-16',new Date('2026-11-17T10:00:00+08:00')),/已过/);
  assert.match(decisionText(row,'2026-11-17'),/等待/);
});
test('实际生成文件可被前端读取，CSV 与 JSON 同日同数',()=>{
  const manifest=validateManifest(JSON.parse(readFileSync(new URL('../site/data/manifest.json',import.meta.url),'utf8')));
  for(const item of manifest.indexes){
    const data=validateSeries(JSON.parse(readFileSync(new URL(`../site/data/${item.code}.json`,import.meta.url),'utf8')));
    const csv=readFileSync(new URL(`../site/data/${item.code}.csv`,import.meta.url),'utf8').trim().split('\n');
    assert.equal(csv.length,data.rows.length+1);
    assert.equal(item.code,data.code);
    assert.equal(data.rows.length,item.rows);
  }
});
import {compareETF} from '../site/data-utils.mjs';
import {extendListing, modelStatus, validateDays} from '../site/signal.mjs';

test('沪深300模型区分持有、补录和待采集，拒绝错日或错值',()=>{
  const row = {trade_date:'2026-12-15', computed_at:'2026-12-15T18:46:55+08:00',
    status:'confirmed', dividend_percent:3.0971, bond_percent:1.501, spread_pp:1.5961,
    target:1, action:'HOLD'};
  assert.equal(modelStatus(validateDays([row])[0]), '维持满仓');
  assert.equal(modelStatus({...row,status:'backfill',action:null}), '事后补录');
  assert.equal(modelStatus(undefined), '等待数据');
  assert.throws(()=>validateDays([row,row]));
  assert.throws(()=>validateDays([{...row,trade_date:'2026-12-14'}]));
  assert.throws(()=>validateDays([{...row,spread_pp:0.015961}]));
});

test('上市以来沪深300双轴图追加实际交易日，保留缺口且不串入中证红利',()=>{
  const snapshot = JSON.parse(readFileSync(new URL('../site/snapshots/listing-159307-hs300.json',import.meta.url),'utf8'));
  const manifest = JSON.parse(readFileSync(new URL('../site/data/manifest.json',import.meta.url),'utf8'));
  if (!manifest.expected_date) {
    assert.equal(manifest.hs300_signal, undefined);
    return;
  }
  const days = validateDays(manifest.hs300_signal.days);
  const combined = extendListing(snapshot, days);
  assert.equal(combined.at(-1).trade_date, manifest.expected_date);
  assert.equal(combined.length, snapshot.rows.length + days.length);
  assert.equal(extendListing({...snapshot,index_code:'000922'}, days),snapshot.rows);
  const split = [days[0], {spread_pp:null,etf_close:1}, days.at(-1)];
  assert.equal(compareETF(split).changes.n, 0);
});
test('ETF相关性仅使用同日，缺口两侧不计算日变动',()=>{
  const rows=[[1,3],[2,2],[null,9],[4,1],[5,0.5]].map(([spread_pp,etf_close])=>({spread_pp,etf_close}));
  const result=compareETF(rows);
  assert.equal(result.levels.n,4);assert.ok(result.levels.r < -0.95);
  assert.equal(result.changes.n,2);assert.equal(result.changes.r,null);
  assert.equal(compareETF([]).levels.r,null);
});

for (const [code,file] of [['000922','listing-159307.json'],['000300','listing-159307-hs300.json']]) {
test(`${code} 上市以来的研究快照日期唯一，息差缺失保留断点，样本数按相邻交易日计`,()=>{
  const {rows,start,end,index_code}=JSON.parse(readFileSync(new URL(`../site/snapshots/${file}`,import.meta.url),'utf8'));
  assert.equal(index_code,code);
  assert.equal(start,'2024-04-25');assert.equal(rows[0].trade_date,start);assert.equal(rows.at(-1).trade_date,end);
  for(const [i,r] of rows.entries()){
    assert.ok(i===0 || rows[i-1].trade_date<r.trade_date);
    assert.ok(Number.isFinite(r.etf_close) && r.etf_close>0);
    assert.ok(r.spread_pp===null || Number.isFinite(r.spread_pp));
  }
  const stats=compareETF(rows);
  assert.equal(stats.levels.n,rows.filter(r=>r.spread_pp!==null).length);
  assert.equal(stats.changes.n,rows.filter((r,i)=>i>0 && r.spread_pp!==null && rows[i-1].spread_pp!==null).length);
});
}
