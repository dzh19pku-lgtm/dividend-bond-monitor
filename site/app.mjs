import {formatNumber as fmt,validateManifest,validateSeries,expectedDate,selectRange,decisionText,compareETF} from './data-utils.mjs';
import {extendListing, renderDaily, renderHistory, validateDays} from './signal.mjs';
let modelDays = [], modelError = '';
const $=id=>document.getElementById(id);
const params=new URLSearchParams(location.search);
let manifest, selected=params.get('index')==='000300'?'000300':'000922', range='all', rows=[], loadId=0;
const listingRequested=params.get('view')==='listing';
const listingFiles={'000922':'listing-159307.json','000300':'listing-159307-hs300.json'};
let listingSnapshot,listingError;
const numberIds={spread:'spread_pp',dividend:'dividend_percent',bond:'bond_percent',percentile:'percentile_expanding',zscore:'zscore_252',position:'range_position','mean-252':'mean_252','std-252':'std_252','mean-756':'mean_756','std-756':'std_756'};
function timeText(value){return value?new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'未知 / NA';}
async function readJSON(path){const response=await fetch(path,{cache:'no-store'});if(!response.ok) throw new Error(`数据读取失败（HTTP ${response.status}）`);return response.json();}
function clearMetrics(){for(const id of Object.keys(numberIds)) $(id).textContent='NA';$('data-date').textContent='暂无共同数据';$('export').setAttribute('aria-disabled','true');$('decision').textContent='数据未加载';}
function showError(error){clearMetrics();for(const id of ['etf-coverage','etf-level','etf-change']) $(id).textContent='NA';$('error').hidden=false;$('error').textContent=`${error.message}。请通过本地 HTTP 服务打开网站，并运行 python -m monitor build 生成数据。`;$('header-status').textContent='读取失败';$('header-status').className='badge warning';for(const id of ['yield-chart','spread-chart','etf-chart']) $(id).replaceChildren();}
function updateState(){
  if(!manifest) return;
  const item=manifest.indexes.find(i=>i.code===selected), current=item?.latest, expected=expectedDate(manifest.calendar);
  if(!item) return;
  const isCurrent=expected && current?.trade_date===expected;
  renderDaily(modelDays, expected, modelError);
  $('header-status').textContent=isCurrent?'官方 D/P2 已更新':'官方 D/P2 待更新';$('header-status').className=`badge ${isCurrent?'':'warning'}`;
  $('quality').className=`notice ${isCurrent&&!item.missing_dates.length?'good':''}`;
  const runBad=['degraded','error','not_run'].includes(manifest.run.state);
  $('quality').textContent=!expected?'交易日历超出已核验年份，无法判断最新交易日。':!isCurrent?`应更新至 ${expected}；最新共同日期 ${current?.trade_date??'NA'}。股息率 ${item.dividend_latest_date??'NA'} / 国债 ${item.bond_latest_date??'NA'}，未对缺失日期进行填充。`:`同日匹配 ${expected} · ${item.matched_rows} 个共同观测日。${item.missing_dates.length?`历史缺失 ${item.missing_dates.length} 日（${item.missing_dates.slice(0,3).join('、')}），图中保留断点。`:''}${runBad?'最近采集存在失败，请查看来源详情。':'股息率采用官方 D/P2 替代口径；历史发布时间未知。'}`;
  $('decision').textContent=decisionText(current,expected);
}
async function selectIndex(code){
  const ticket=++loadId;selected=code;clearMetrics();$('error').hidden=true;
  for(const button of document.querySelectorAll('#index-nav button')){button.classList.toggle('active',button.dataset.code===code);button.setAttribute('aria-pressed',button.dataset.code===code);}
  try{
    const [data,historical]=await Promise.all([
      readJSON(`data/${code}.json?v=${encodeURIComponent(manifest.generated_at)}`).then(validateSeries),
      listingRequested && listingFiles[code] ? loadListing(code) : null
    ]);
    if(ticket!==loadId)return;
    listingSnapshot=historical?.snapshot;listingError=historical?.error;
    if(data.code!==code)throw new Error('指数代码与文件不一致');
    rows=data.rows;const item=manifest.indexes.find(i=>i.code===code),current=item.latest;
    $('selected-code').textContent=code;$('selected-name').textContent=item.name;
    for(const [id,key] of Object.entries(numberIds))$(id).textContent=fmt(current?.[key],id==='percentile'||id==='position'?1:2);
    $('data-date').textContent=current?.trade_date??'无共同观测';$('sample-count').textContent=`${item.matched_rows} 个共同观测日`;
    $('percentile-note').textContent=item.matched_rows<252?`样本不足 252 日 · 当前 ${item.matched_rows} 日`:'截至当前的扩展样本分位（含当前值）';
    $('available-time').textContent=timeText(current?.available_at);$('trade-open').textContent=timeText(current?.earliest_trade_open);
    $('updated-time').textContent=timeText(manifest.run.finished_at);$('build-time').textContent=`构建于 ${timeText(manifest.generated_at)}`;
    $('signal').textContent=current?.zscore_252==null?'完整历史样本不足，暂不判断高低位或偏离程度。':`利差位于已观测历史的 ${fmt(current.percentile_expanding,1)}% 分位；252 日 Z-score 为 ${fmt(current.zscore_252)}。这不是买卖建议。`;
    $('export').href=`data/${code}.csv`;$('export').download=`${code}-dividend-bond.csv`;$('export').setAttribute('aria-disabled','false');
    const stateNames={current:'已更新',degraded:'部分数据异常',error:'采集失败',not_run:'尚未采集',stale_or_quarantined:'过期或异常值待核验',skipped_non_session_or_before_close:'非交易日或未收盘，正常跳过',historical_as_of:'历史时点快照'};
    const sourceLines=Object.entries(manifest.run.sources??{}).map(([id,s])=>`${id==='chinabond_cgb_10y'?'中债国债':manifest.indexes.find(i=>id.includes(i.code))?.name??id}：${stateNames[s.state]??s.state}${s.latest_date?' / '+s.latest_date:''}${s.error?' / '+s.error:''}`);
    $('source-details').textContent=`股息率：${manifest.dividend_label}\n国债：${manifest.bond_label}\n股息率最新归属日：${item.dividend_latest_date??'NA'}\n国债最新归属日：${item.bond_latest_date??'NA'}\n缺失日期：${item.missing_dates.join('、')||'当前区间无缺失'}\n本轮采集状态：${stateNames[manifest.run.state]??manifest.run.state}\n${sourceLines.join('\n')}\n${manifest.warnings.join('\n')}\n来源：oss-ch.csindex.com.cn / yield.chinabond.com.cn\n统计：1年=252、3年=756 个完整交易日；分位至少252个有效观测。CSV 为最新修订快照；严格按时点导出请使用 build --as-of。`;
    updateState();renderCharts();
  }catch(error){if(ticket===loadId)showError(error);}
}
const NS='http://www.w3.org/2000/svg';
function svgNode(name,attrs={},text){const el=document.createElementNS(NS,name);for(const [key,val] of Object.entries(attrs))el.setAttribute(key,val);if(text!==undefined)el.textContent=text;return el;}
function chart(id, data, series, height){
  const svg=$(id);svg.replaceChildren();const tooltip=svg.parentElement.querySelector('.tooltip');tooltip.hidden=true;
  const dual=series.some(s=>s.axis==='right');
  const width=1000,left=dual?66:48,right=dual?66:20,top=24,bottom=30,plotH=height-top-bottom;
  const scales={};
  for(const side of (dual?['left','right']:['left'])){
    const group=series.filter(s=>(s.axis??'left')===side);
    const values=data.flatMap(row=>group.map(s=>row[s.key])).filter(Number.isFinite);
    if(!values.length)continue;
    let lo=Math.min(...values),hi=Math.max(...values);
    if(id==='spread-chart'){lo=Math.min(0,lo);hi=Math.max(0,hi);}
    const digits=dual?group[0].digits:2;
    const padding=Math.max((hi-lo)*.18,dual?2*10**(-digits):.10);
    lo-=padding;hi+=padding;
    scales[side]={lo,hi,digits,color:group[0].color,y:v=>top+(hi-v)/(hi-lo)*plotH};
  }
  if(!Object.keys(scales).length){svg.append(svgNode('text',{x:500,y:height/2,'text-anchor':'middle'},'暂无可展示数据 · 缺失不会填充'));return;}
  const dates=data.map(r=>Date.parse(r.trade_date+'T00:00:00Z'));const start=dates[0],stop=dates.at(-1);
  const x=i=>left+(dates[i]-start)/Math.max(stop-start,86400000)*(width-left-right);
  for(let t=0;t<=4;t++){
    const yy=top+plotH*(1-t/4);
    svg.append(svgNode('line',{x1:left,x2:width-right,y1:yy,y2:yy,class:'grid-line'}));
    for(const [side,scale] of Object.entries(scales)){
      const val=scale.lo+(scale.hi-scale.lo)*t/4;
      const tick=svgNode('text',{x:side==='left'?left-10:width-right+10,y:yy+3,'text-anchor':side==='left'?'end':'start'},val.toFixed(scale.digits));
      if(dual)tick.style.fill=scale.color;
      svg.append(tick);
    }
  }
  const primary=scales.left;
  if(!dual && primary.lo<0 && primary.hi>0)svg.append(svgNode('line',{x1:left,x2:width-right,y1:primary.y(0),y2:primary.y(0),class:'zero-line'}));
  const indexes=[...new Set([0,Math.floor(data.length/4),Math.floor(data.length/2),Math.floor(data.length*3/4),data.length-1])];
  for(const i of indexes)svg.append(svgNode('text',{x:x(i),y:height-8,'text-anchor':i===0?'start':i===data.length-1?'end':'middle'},data[i].trade_date));
  for(const s of series){
    const scale=scales[s.axis??'left'];
    if(!scale)continue;
    let path='',connected=false;
    data.forEach((r,i)=>{
      const value=r[s.key];
      if(!Number.isFinite(value)){connected=false;return;}
      path+=`${connected?'L':'M'}${x(i).toFixed(2)},${scale.y(value).toFixed(2)} `;
      if(!connected && !Number.isFinite(data[i+1]?.[s.key]))svg.append(svgNode('circle',{cx:x(i),cy:scale.y(value),r:3,fill:s.color}));
      connected=true;
    });
    svg.append(svgNode('path',{d:path,class:'series-line',stroke:s.color}));
  }
  const cross=svgNode('line',{x1:left,x2:left,y1:top,y2:height-bottom,stroke:'#718499','stroke-dasharray':'3 4',visibility:'hidden'});svg.append(cross);
  let active=0;
  function show(i){active=i;cross.setAttribute('x1',x(i));cross.setAttribute('x2',x(i));cross.setAttribute('visibility','visible');tooltip.textContent=data[i].trade_date+'\n'+series.map(s=>`${s.label}  ${fmt(data[i][s.key],s.digits??2)} ${s.unit??(id==='spread-chart'?'百分点':'%')}`).join('\n');tooltip.hidden=false;tooltip.style.left=`${Math.min(70,Math.max(3,x(i)/width*100-8))}%`;}
  svg.onpointermove=event=>{const box=svg.getBoundingClientRect(),point=(event.clientX-box.left)/box.width*width;let nearest=0;for(let i=1;i<data.length;i++)if(Math.abs(x(i)-point)<Math.abs(x(nearest)-point))nearest=i;show(nearest);};
  svg.onpointerleave=()=>{tooltip.hidden=true;cross.setAttribute('visibility','hidden');};
  svg.onkeydown=event=>{if(['ArrowLeft','ArrowRight'].includes(event.key)){event.preventDefault();show(Math.max(0,Math.min(data.length-1,active+(event.key==='ArrowRight'?1:-1))));}};
}
function renderCharts(){const data=selectRange(rows,range);$('coverage').textContent=data.length?`${data[0].trade_date} — ${data.at(-1).trade_date} · ${data.filter(r=>r.spread_pp!==null).length} 个共同观测日（实际可用样本）`:'尚未积累历史';chart('yield-chart',data,[{key:'dividend_percent',label:'股息率 D/P2',color:'#62d6c3'},{key:'bond_percent',label:'10年国债',color:'#d7b47b'}],285);chart('spread-chart',data,[{key:'spread_pp',label:'股债收益差',color:'#86a9ed'}],190);
  const listing=listingRequested && Boolean(listingFiles[selected]);
  $('etf-basis').hidden=!listingFiles[selected];
  $('etf-official').href=`?index=${selected}#etf-comparison`;
  const indexName=manifest?.indexes.find(i=>i.code===selected)?.name??selected;
  $('etf-method').textContent=listing?`上市以来 · ${selected==='000300'?'历史快照与每日记录':'研究快照'}。息差为韭圈儿${indexName}股息率减中债 10 年期国债收益率，股息率口径尚未验证为 TTM。单日股息率变动超过 0.5 个百分点时，该日息差留空。`:'日频监控 · 所选指数官方 D/P2 减中债 10 年期国债收益率。';
  const listingRows = listingSnapshot ? extendListing(listingSnapshot, modelDays) : [];
  const chartData=listing?selectRange(listingRows,range):data;
  const comparison=compareETF(chartData);
  const latest=manifest?.etf?.latest_date;
  const expected=manifest && expectedDate(manifest.calendar);
  const period=listing?`研究区间 ${chartData[0]?.trade_date??'NA'} — ${chartData.at(-1)?.trade_date??'NA'}`:`ETF 行情截至 ${latest??'NA'}${expected && latest!==expected?'（待补至 '+expected+'）':''}`;
  $('etf-coverage').textContent=listing && listingError?`上市以来的历史快照加载失败：${listingError}`:`${period} · ${comparison.levels.n} 个共同交易日 · ${comparison.changes.n} 对相邻日变化`;
  $('etf-level').textContent=fmt(comparison.levels.r,3);
  $('etf-change').textContent=fmt(comparison.changes.r,3);
  chart('etf-chart',chartData,[
    {key:'spread_pp',axis:'left',label:'息差',unit:'百分点',digits:4,color:'#62d6c3'},
    {key:'etf_close',axis:'right',label:'159307 收盘',unit:'元/份',digits:3,color:'#d7b47b'}
  ],285);
}
async function load(){
  $('refresh').disabled = true;
  try {
    manifest = validateManifest(await readJSON('data/manifest.json?at=' + Date.now()));
    modelDays = [];
    modelError = manifest.hs300_signal?.error || '';
    try {
      modelDays = validateDays(manifest.hs300_signal?.days ?? []);
    } catch (error) {
      modelError = error.message;
    }
    renderHistory(modelDays);
    renderDaily(modelDays, expectedDate(manifest.calendar), modelError);
    $('index-nav').replaceChildren();
    for(const item of manifest.indexes){
      const button=document.createElement('button');
      button.dataset.code=item.code;
      button.append(document.createTextNode(item.name));
      const code=document.createElement('span');
      code.textContent=item.code;
      button.append(code);
      button.onclick=()=>selectIndex(item.code);
      $('index-nav').append(button);
    }
    await selectIndex(selected);
  } catch(error) {
    manifest = null;
    renderDaily([], null, '未能读取最新数据，请刷新重试。');
    renderHistory([]);
    showError(error);
  } finally {
    $('refresh').disabled = false;
  }
}
$('refresh').onclick=load;
for(const button of document.querySelectorAll('#range-buttons button'))button.onclick=()=>{range=button.dataset.years;for(const other of document.querySelectorAll('#range-buttons button'))other.classList.toggle('active',other===button);renderCharts();};
setInterval(updateState,60000);
function refreshIfOutdated() {
  if (document.hidden || $('refresh').disabled) return;
  const expected = manifest && expectedDate(manifest.calendar);
  const day = modelDays.at(-1);
  if (!manifest || !day || day.trade_date !== expected || day.status === 'pending' ||
      manifest.indexes.some(item => item.latest?.trade_date !== expected)) load();
}
document.addEventListener('visibilitychange', refreshIfOutdated);
setInterval(refreshIfOutdated, 5 * 60 * 1000);
async function loadListing(code){
  try{
    const snapshot=await readJSON(`snapshots/${listingFiles[code]}`);
    if(snapshot.index_code!==code || !Array.isArray(snapshot.rows) || snapshot.rows[0]?.trade_date!=='2024-04-25' ||
       snapshot.end!==snapshot.rows.at(-1)?.trade_date) throw new Error('指数或历史区间校验失败');
    return {snapshot};
  }catch(error){return {error:error.message};}
}
load();
