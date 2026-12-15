import {formatNumber} from './data-utils.mjs';

export function modelStatus(row) {
  if (!row || row.status === 'pending') return '等待数据';
  if (row.status === 'backfill') return '事后补录';
  const position = row.target === 1 ? '满仓' : '空仓';
  if (row.action === 'HOLD') return '维持' + position;
  return row.action === 'BUY' ? '买入 · 满仓' : '卖出 · 空仓';
}

export function validateDays(days) {
  let previous = '';
  for (const row of days) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.trade_date) || row.trade_date <= previous)
      throw new Error('模型交易日重复或无序');
    previous = row.trade_date;
    if (row.status === 'pending' && row.spread_pp === null && !row.action) continue;
    const {dividend_percent, bond_percent, spread_pp, action, target} = row;
    if (![dividend_percent, bond_percent, spread_pp].every(Number.isFinite) ||
        Math.abs(dividend_percent - bond_percent - spread_pp) > 1e-6 ||
        !Number.isFinite(Date.parse(row.computed_at)))
      throw new Error('息差或时间校验失败');
    if (row.status === 'backfill' && action === null) continue;
    if (row.status !== 'confirmed' || !['BUY','SELL','HOLD'].includes(action) ||
        ![0,1].includes(target) || (action === 'BUY' && target !== 1) ||
        (action === 'SELL' && target !== 0) || row.computed_at.slice(0,10) !== row.trade_date)
      throw new Error('信号状态与日期不匹配');
  }
  return days;
}

export function extendListing(snapshot, days) {
  if (snapshot.index_code !== '000300') return snapshot.rows;
  return snapshot.rows.concat(days.filter(row => row.trade_date > snapshot.end));
}

const percent = value => Number.isFinite(value) ? formatNumber(value, 4) + '%' : '—';
const number = (value, digits) => Number.isFinite(value) ? formatNumber(value, digits) : '—';
const stamp = value => value ? value.slice(0,16).replace('T',' ') : '—';
const el = id => document.getElementById('daily-' + id);

export function renderDaily(days, expected, error) {
  const latest = days.at(-1);
  const row = latest?.trade_date === expected ? latest : null;
  const confirmed = row?.status === 'confirmed';
  el('state').className = confirmed ? 'badge' : 'badge warning';
  el('state').textContent = error && !days.length ? '读取失败' : modelStatus(row);
  el('time').textContent = expected ? '交易日 ' + expected +
    (row?.computed_at ? '　计算于 ' + stamp(row.computed_at) + ' 北京时间' : '') : '交易日历待核验';
  el('spread').textContent = number(row?.spread_pp, 4);
  el('dividend').textContent = percent(row?.dividend_percent);
  el('bond').textContent = percent(row?.bond_percent);
  el('close').textContent = number(row?.etf_close, 3);
  let note = error || '当日数据尚未齐备，请稍后刷新。';
  if (confirmed) {
    note = '对应 ' + row.next_trade_date + ' 开盘　·　模型目标仓位 ' + (row.target * 100) + '%' +
      (Number.isFinite(row.etf_close) ? '' : '　·　ETF 行情待更新');
  } else if (row?.status === 'backfill') {
    note = '数据于交易日后补录，仅供历史对照。';
  } else if (latest && !row) {
    note = '等待本期数据，已有记录截至 ' + latest.trade_date + '。';
  }
  el('note').textContent = note;
}

export function renderHistory(days) {
  el('history').hidden = !days.length;
  const body = document.createDocumentFragment();
  for (const row of [...days].reverse()) {
    const tr = document.createElement('tr');
    for (const text of [row.trade_date, percent(row.dividend_percent), percent(row.bond_percent),
                        number(row.spread_pp, 4), number(row.etf_close, 3), modelStatus(row), stamp(row.computed_at)]) {
      const td = document.createElement('td');
      td.textContent = text;
      tr.append(td);
    }
    body.append(tr);
  }
  el('rows').replaceChildren(body);
}
