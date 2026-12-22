"""Seed ngoại hối MÔ PHỎNG (grp 'fx', price_source 'sim'): 10 cặp và lịch sử nến tất định. Cần migration 0006 (ENUM grp có 'fx'). Chạy lại không đổi gì đã có.

Giá là MÔ PHỎNG neo tỷ giá tham chiếu ECB hằng ngày (services/gateway/fx_anchor.json), không phải giá liên ngân hàng thời gian thực.
Thông số theo docs/finance/instrument_specs.json (mục fx): 1 lot chuẩn = 100.000 đơn vị tiền cơ sở, đòn bẩy tối đa 1:30 (ký quỹ 3,3333%, duy trì 1,6667%),
AUD và NZD 1:20 (5%, 2,5%), spread nằm trong giá (phí lot = 0).

CẢNH BÁO tiền định giá khác USD: engine hiện coi lãi lỗ và ký quỹ đã là USD (xem libs/finance/fxconv.py và docs/reports/fx.md). Vì vậy cặp có tiền định giá
KHÔNG phải USD (USDJPY, USDCAD, USDCHF, EURJPY, GBPJPY, EURGBP) mặc định được seed ở trạng thái 'halted' (có giá, có biểu đồ, chưa đặt lệnh được) cho đến khi
engine nối quy đổi. Bật bằng seed_fx_instruments(conn, non_usd_status='active') hoặc UPDATE instruments SET status='active' WHERE grp='fx'.
"""
from __future__ import annotations

import json
from datetime import datetime, timezone
from decimal import Decimal

from .common import TF_SECONDS, upsert_candles
from .fx_model import DEFAULT_SEED, history_candles, load_anchor, pair_params

_INS = ("INSERT INTO instruments (symbol, name, grp, quote_currency, contract_size, tick_size, price_decimals, qty_step, min_qty, max_qty, "
        "margin_rate, maintenance_rate, commission_per_lot, trading_hours, price_source, source_symbol, status) "
        "VALUES (%s,%s,'fx',%s,'100000',%s,%s,'0.01','0.01','100',%s,%s,'0',%s,'sim',%s,%s) ON DUPLICATE KEY UPDATE id=id")
MARGIN_20X = {'AUDUSD', 'NZDUSD'}  # đòn bẩy tối đa 1:20; còn lại 1:30
HISTORY_TFS = ('1m', '5m', '15m', '1h', '4h', '1d')


def fx_rows(anchor: dict, non_usd_status: str = 'halted') -> list[tuple]:
    rows = []
    for sym, p in anchor['pairs'].items():
        dp, pips = p['decimals'], p['spread_pips']
        meta = {'tz': 'UTC', 'sessions': 'Thứ Hai đến thứ Sáu, nghỉ thứ Bảy và Chủ nhật', 'days': [1, 2, 3, 4, 5],
                'note': f"Ngoại hối MÔ PHỎNG neo tỷ giá tham chiếu ECB ngày {anchor['ecb_date']}, không phải giá liên ngân hàng thời gian thực. "
                        f"1 lot = 100.000 {p['base']}; 1 pip = {Decimal(1).scaleb(-dp + 1)}; spread mô phỏng {pips} pip; đòn bẩy tối đa 1:{20 if sym in MARGIN_20X else 30}"}
        mr, mm = ('0.05', '0.025') if sym in MARGIN_20X else ('0.033333', '0.016667')
        rows.append((sym, f"{p['base']}/{p['quote']}, ngoại hối (mô phỏng)", p['quote'], format(Decimal(1).scaleb(-dp), 'f'), dp,
                     mr, mm, json.dumps(meta, ensure_ascii=False), sym, 'active' if p['quote'] == 'USD' else non_usd_status))
    return rows


def seed_fx_instruments(conn, anchor: dict | None = None, non_usd_status: str = 'halted') -> int:
    """Trả về số dòng mới thêm."""
    rows = fx_rows(anchor or load_anchor(), non_usd_status)
    with conn.cursor() as cur:
        cur.execute('SELECT COUNT(*) FROM instruments')
        before = cur.fetchone()[0]
        cur.executemany(_INS, rows)
        cur.execute('SELECT COUNT(*) FROM instruments')
        return cur.fetchone()[0] - before


def extend_fx_candles(conn, anchor: dict | None = None, now: datetime | None = None, seed: int = DEFAULT_SEED, max_count: int = 500) -> int:
    """Bổ sung nến FX mô phỏng còn thiếu tới nến đóng gần nhất (nến sinh tất định nên chạy lại cho cùng kết quả; upsert idempotent).
    Số nến sinh = khoảng cách từ nến cuối đã lưu tới bây giờ (tối thiểu 2, tối đa max_count). Trả về số (symbol, khung) đã cập nhật."""
    anchor = anchor or load_anchor()
    now = now or datetime.now(timezone.utc).replace(tzinfo=None)
    done = 0
    for sym in anchor['pairs']:
        with conn.cursor() as cur:
            cur.execute('SELECT id FROM instruments WHERE symbol=%s', (sym,))
            r = cur.fetchone()
        if r is None:
            continue
        for tf in HISTORY_TFS:
            with conn.cursor() as cur:
                cur.execute('SELECT MAX(open_time) FROM candles WHERE instrument_id=%s AND timeframe=%s', (r[0], tf))
                last = cur.fetchone()[0]
            sec = TF_SECONDS[tf]
            n = max_count if last is None else min(max_count, max(2, int((now - last).total_seconds() // sec) + 1))
            upsert_candles(conn, r[0], tf, history_candles(anchor, sym, tf, n, now, seed))
            done += 1
    return done


def seed_fx_candles(conn, anchor: dict | None = None, count: int = 500, now: datetime | None = None, seed: int = DEFAULT_SEED) -> int:
    """Nạp `count` nến đã đóng mỗi khung (1m...1d) cho từng cặp, sinh tất định từ cùng mô hình với gateway (fx_model.py). Bỏ qua (symbol, khung)
    đã có từ `count` nến trở lên nên chạy lại rất nhanh. Trả về số (symbol, khung) vừa nạp."""
    anchor = anchor or load_anchor()
    done = 0
    for sym in anchor['pairs']:
        with conn.cursor() as cur:
            cur.execute('SELECT id FROM instruments WHERE symbol=%s', (sym,))
            r = cur.fetchone()
        if r is None:
            raise KeyError(f'chưa có instrument {sym}: chạy seed_fx_instruments trước')
        for tf in HISTORY_TFS:
            with conn.cursor() as cur:
                cur.execute('SELECT COUNT(*) FROM candles WHERE instrument_id=%s AND timeframe=%s', (r[0], tf))
                if cur.fetchone()[0] >= count:
                    continue
            upsert_candles(conn, r[0], tf, history_candles(anchor, sym, tf, count, now, seed))
            done += 1
    return done
