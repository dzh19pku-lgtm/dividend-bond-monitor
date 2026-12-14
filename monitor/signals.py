"""沪深300息差 → 159307 模型仓位。只接受当晚首次确认的切换。"""
from datetime import date, datetime
from decimal import Decimal
import hashlib
import json
from pathlib import Path

from .calendar import SH, TradingCalendar
from .config import BOND_SERIES, ROOT
from .sources import SourceError, get, percent, utc_now
from .store import Store, atomic_text, write_json

START = "2026-12-10"
URL = "https://ai2.jiucaishuo.com/api/index-valuation/history?code=000300.SH&metric=xilv&years2=10"


def parse_dividends(payload):
    if payload.get("code") != "000300.SH" or payload.get("metric") != "xilv":
        raise SourceError("股息率指数或字段不符")
    if not isinstance(payload.get("series"), list) or not payload["series"]:
        raise SourceError("缺少股息率序列")
    values = {}
    for item in payload["series"]:
        day = date.fromisoformat(item["date"]).isoformat()
        if day < START:
            continue
        if day in values:
            raise SourceError(f"股息率日期重复 {day}")
        value = percent(item["value"], 20)
        if value < 0.1:
            raise SourceError(f"股息率单位可疑 {day}")
        values[day] = value
    return values


def fetch_dividends():
    response = get(URL)
    return parse_dividends(response.json()), utc_now(), hashlib.sha256(response.content).hexdigest()


def decision(day, previous, values, bond, position, checked, calendar):
    for required in (previous, day):
        if required not in values:
            raise SourceError(f"缺少 {required} 的沪深300股息率")
    if not bond or bond["trade_date"] != day or bond["series_id"] != BOND_SERIES:
        raise SourceError(f"缺少 {day} 的同日中债10年期国债收益率")
    rate = percent(bond["value"], 15, bond["unit"])
    if rate < 0.1 or datetime.fromisoformat(bond["available_at"]) > checked:
        raise SourceError("中债单位或可用时间异常")
    dividend = Decimal(str(values[day]))
    if abs(dividend - Decimal(str(values[previous]))) > Decimal("0.5"):
        raise SourceError(f"{day} 股息率日变动超过0.5个百分点")
    spread = dividend - Decimal(str(rate))
    local_time = checked.astimezone(SH)
    timely = local_time.date().isoformat() == day and local_time.hour >= 15
    target = position
    if timely:
        if spread > Decimal("1.5"):
            target = 1
        elif spread < Decimal("1"):
            target = 0
    action = "HOLD" if target == position else ("BUY" if target else "SELL")
    return {
        "trade_date": day, "computed_at": checked.isoformat(timespec="seconds"),
        "status": "confirmed" if timely else "backfill",
        "dividend_percent": values[day], "previous_dividend_percent": values[previous],
        "bond_percent": rate, "spread_pp": float(spread),
        "before": position, "target": target, "action": action if timely else None,
        "next_trade_date": calendar.next_session(day).isoformat(),
        "event_id": f"159307-{day}-{action}" if target != position else None,
        "bond_observed_at": bond["observed_at"], "bond_revision": bond["revision"],
    }


def read_history(folder):
    rows = {}
    position = 1  # 2026-12-10 收盘后已满仓，初始化不构成新买入。
    for path in sorted(folder.glob("159307-????.jsonl")):
        for line in path.read_text(encoding="utf-8").splitlines():
            row = json.loads(line)
            day = row["trade_date"]
            if day <= next(reversed(rows), START) or row["before"] != position or row["target"] not in (0, 1):
                raise SourceError(f"信号历史重复或仓位不连续 {day}")
            position = row["target"]
            rows[day] = row
    return rows, position


def update_signals(root=ROOT / "data", fetch=fetch_dividends, clock=lambda: datetime.now(SH)):
    root = Path(root)
    store = Store(root)
    folder = root / "signals"
    snapshot = folder / "159307.json"
    with store.lock():
        now = clock().astimezone(SH)
        result = {"schema_version": 1, "symbol": "159307", "index": "000300.SH",
                  "dividend_source": URL, "bond_series": BOND_SERIES,
                  "expected_date": None, "state": "pending", "record": None}
        try:
            calendar = TradingCalendar(root / "calendar.json")
            refresh = root / "calendar_refresh.json"
            if refresh.exists() and json.loads(refresh.read_text(encoding="utf-8")).get("requires_review"):
                raise SourceError("交易日历冲突，等待核验")
            day = calendar.expected_date(now)
            result["expected_date"] = day
            rows, position = read_history(folder)
            last = max(rows, default=START)
            if last > day or day <= START:
                raise SourceError("信号日期超出监控范围")
            if day not in rows:
                result["last_record"] = rows.get(last)
                values, observed, digest = fetch()
                checked = clock().astimezone(SH)
                if datetime.fromisoformat(observed) > checked:
                    raise SourceError("股息率采集时间异常")
                if max(values, default=START) > day:
                    raise SourceError("股息率含未收盘日期")
                bonds = store.latest(BOND_SERIES, as_of=checked.isoformat())
                sessions = calendar.sessions(last, day)
                for previous, current in zip(sessions, sessions[1:]):
                    try:
                        row = decision(current, previous, values, bonds.get((BOND_SERIES, current)),
                                       position, checked, calendar)
                    except SourceError as exc:
                        if current == day:
                            raise
                        print(f"历史缺口 {current}: {exc}")
                        continue
                    row.update(dividend_observed_at=observed, dividend_sha256=digest)
                    rows[current] = row
                    position = row["target"]
                    path = folder / f"159307-{current[:4]}.jsonl"
                    content = "".join(json.dumps(r, separators=(",", ":")) + "\n"
                                      for d, r in rows.items() if d[:4] == current[:4])
                    atomic_text(path, content)
                    result["last_record"] = row
            result.pop("last_record", None)
            result.update(state=rows[day]["status"], record=rows[day])
        except Exception as exc:
            result["error"] = f"{type(exc).__name__}: {exc}"
        result["checked_at"] = clock().astimezone(SH).isoformat(timespec="seconds")
        write_json(snapshot, result)
        return result


if __name__ == "__main__":
    status = update_signals()
    print(json.dumps(status, ensure_ascii=True))
    raise SystemExit(2 if status["state"] == "pending" else 0)
