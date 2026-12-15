from datetime import datetime
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import Mock

from monitor.calendar import SH
from monitor.config import ROOT, BOND_SERIES, BOND_DEFINITION
from monitor.pipeline import build
from monitor.signals import parse_dividends, update_signals
from monitor.sources import SourceError, observation
from monitor.store import Store


class SignalTests(TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        (self.root / "calendar.json").write_bytes((ROOT / "data/calendar.json").read_bytes())
        self.now = datetime(2026, 12, 11, 20, tzinfo=SH)
        self.day = "2026-12-11"
        self.values = {"2026-12-10": 3.1246, self.day: 3.252}
        self.bond(self.day, 1.5173)

    def bond(self, day, rate):
        row = observation(BOND_SERIES, "chinabond_official", BOND_DEFINITION, day,
                          rate, day + "T18:00:00+08:00", "https://example.invalid/", "a"*64)
        Store(self.root).merge([row], reviewed_jump=True)

    def check(self, fetch=None):
        def response():
            return self.values, self.now.isoformat(), "b"*64
        return update_signals(self.root, fetch or response, lambda: self.now)

    def test_hold_and_export(self):
        status = self.check()
        record = status["record"]
        self.assertEqual((record["spread_pp"], record["action"]), (1.7347, "HOLD"))
        self.assertIsNone(record["event_id"])
        output = self.root / "site"
        manifest = build(self.root, output, now=self.now)
        daily = manifest["hs300_signal"]["days"]
        self.assertEqual(len(daily), 1)
        self.assertEqual(daily[0]["spread_pp"], 1.7347)
        self.assertEqual(daily[0]["action"], "HOLD")
        self.assertIsNone(daily[0]["etf_close"])
        path = output / "data/159307-signal.json"
        self.assertEqual(json.loads(path.read_text(encoding="utf-8")), status)
        past = build(self.root, output, as_of="2026-12-10T20:00:00+08:00")
        self.assertNotIn("hs300_signal", past)
        self.assertFalse(path.exists())

    def test_sell_weekend_equality_then_buy_once(self):
        self.values[self.day] = 2.65
        self.bond(self.day, 1.7)
        first = self.check()["record"]
        self.assertEqual(first["action"], "SELL")
        self.assertEqual(first["next_trade_date"], "2026-12-14")
        self.now = datetime(2026, 12, 14, 9, 35, tzinfo=SH)
        fetch = Mock(side_effect=TimeoutError())
        self.assertEqual(self.check(fetch)["record"], first)
        fetch.assert_not_called()
        for day, value, action in [(14, 3.0, "HOLD"), (15, 3.0001, "BUY"), (16, 3.1, "HOLD")]:
            self.now = datetime(2026, 12, day, 20, tzinfo=SH)
            date = self.now.date().isoformat()
            self.bond(date, 1.5)
            self.values[date] = value
            record = self.check()["record"]
            self.assertEqual(record["action"], action)
            self.assertEqual(record["event_id"] is not None, action == "BUY")
        ledger = self.root / "signals/159307-2026.jsonl"
        self.assertEqual(len(ledger.read_text(encoding="utf-8").splitlines()), 4)

    def test_jump_boundaries_and_outage(self):
        self.assertEqual(self.check(Mock(side_effect=TimeoutError()))["state"], "pending")
        self.values[self.day] = 2.6245
        self.assertIsNone(self.check()["record"])
        self.values[self.day] = 2.6246
        self.bond(self.day, 1.6246)
        self.assertEqual(self.check()["record"]["action"], "HOLD")
        self.now = datetime(2026, 12, 14, 20, tzinfo=SH)
        self.values["2026-12-14"] = 2.7
        pending = self.check()
        self.assertEqual(pending["state"], "pending")
        self.assertIsNone(pending["record"])
        self.assertEqual(pending["last_record"]["trade_date"], self.day)
        days = build(self.root, self.root / "site", now=self.now)["hs300_signal"]["days"]
        self.assertEqual([r["trade_date"] for r in days], [self.day, "2026-12-14"])
        self.assertIsNone(days[-1]["spread_pp"])
        self.assertEqual(days[-1]["status"], "pending")

    def test_late_data_cannot_generate_a_past_sell(self):
        self.now = datetime(2026, 12, 12, 10, tzinfo=SH)
        self.values[self.day] = 2.65
        self.bond(self.day, 1.7)
        row = self.check()["record"]
        self.assertEqual((row["status"], row["target"]), ("backfill", 1))
        self.assertIsNone(row["action"])
        self.assertIsNone(row["event_id"])

    def test_wrong_series_unit_or_duplicate(self):
        item = {"date": self.day, "value": 3.252}
        good = dict(code="000300.SH", metric="xilv", series=[item])
        self.assertEqual(parse_dividends(good)[self.day], 3.252)
        for patch in (dict(code="000922.CSI"), dict(metric="dp2"), dict(series=[]),
                      dict(series=[item, item]), dict(series=[dict(item, value=0.03252)])):
            with self.assertRaises(SourceError):
                parse_dividends({**good, **patch})
