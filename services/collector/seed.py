"""Seed bảng instruments: 24 coin crypto (nguồn OKX) và 8 hợp đồng hàng hoá MÔ PHỎNG. Chạy lại không đổi gì đã có.

Mọi thông số hàng hoá (contract_size, ký quỹ, tick) là GIÁ TRỊ MÔ PHỎNG chọn cho dễ hiểu, không phải đặc tả thật của sàn nào.
source_symbol của hàng hoá lấy từ https://contract.mexc.com/api/v1/contract/detail (đã tra tay; test không gọi mạng).
"""
from __future__ import annotations

import json
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path

# (coin, tick_size, price_decimals) giá trị gần đúng, mô phỏng
CRYPTO = [('BTC', '0.1', 1), ('ETH', '0.01', 2), ('SOL', '0.01', 2), ('LINK', '0.001', 3), ('NEAR', '0.001', 3),
          ('HYPE', '0.001', 3), ('WLD', '0.001', 3), ('ZEC', '0.01', 2), ('XRP', '0.0001', 4), ('DOGE', '0.00001', 5),
          ('ADA', '0.0001', 4), ('AVAX', '0.01', 2), ('DOT', '0.001', 3), ('ATOM', '0.001', 3), ('UNI', '0.001', 3),
          ('AAVE', '0.01', 2), ('ARB', '0.0001', 4), ('OP', '0.001', 3), ('SUI', '0.0001', 4), ('APT', '0.001', 3),
          ('INJ', '0.001', 3), ('TIA', '0.001', 3), ('LTC', '0.01', 2), ('BNB', '0.1', 1)]

# (symbol, tên, contract_size/lot, tick, decimals, margin, maintenance, commission/lot, nguồn, source_symbol, ghi chú đơn vị)
COMMODITIES = [
    ('XAU-USD', 'Vàng (mô phỏng)', '100', '0.01', 2, '0.05', '0.025', '3.00', 'mexc', 'XAU_USDT', 'oz'),
    ('XAG-USD', 'Bạc (mô phỏng)', '5000', '0.001', 3, '0.08', '0.04', '3.00', 'mexc', 'SILVER_USDT', 'oz'),
    ('XPT-USD', 'Bạch kim (mô phỏng)', '50', '0.01', 2, '0.08', '0.04', '3.00', 'mexc', 'XPT_USDT', 'oz'),
    ('XPD-USD', 'Paladi (mô phỏng)', '100', '0.01', 2, '0.10', '0.05', '3.00', 'mexc', 'XPD_USDT', 'oz'),
    ('WTI-USD', 'Dầu thô WTI (mô phỏng)', '1000', '0.01', 2, '0.06', '0.03', '3.00', 'mexc', 'USOIL_USDT', 'thùng'),
    ('BRENT-USD', 'Dầu Brent (mô phỏng)', '1000', '0.01', 2, '0.06', '0.03', '3.00', 'mexc', 'UKOIL_USDT', 'thùng'),
    ('COPPER-USD', 'Đồng (mô phỏng)', '25000', '0.0005', 4, '0.06', '0.03', '3.00', 'mexc', 'COPPER_USDT', 'pound'),
    ('NATGAS-USD', 'Khí tự nhiên (mô phỏng)', '10000', '0.001', 3, '0.10', '0.05', '3.00', 'sim', 'NATGAS-SIM', 'mmBtu'),
]

_INS = ("INSERT INTO instruments (symbol, name, grp, contract_size, tick_size, price_decimals, qty_step, min_qty, max_qty, "
        "margin_rate, maintenance_rate, commission_per_lot, trading_hours, price_source, source_symbol) "
        "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) ON DUPLICATE KEY UPDATE id=id")


def seed_instruments(conn) -> int:
    """Trả về số dòng mới thêm."""
    rows = []
    for coin, tick, dp in CRYPTO:
        rows.append((f'{coin}-USDT', f'{coin} / USDT', 'crypto', '1', tick, dp, '0.01', '0.01', '1000',
                     '0.05', '0.025', '0', json.dumps({'tz': 'UTC', 'always_open': True}), 'okx', f'{coin}/USDT:USDT'))
    for sym, name, size, tick, dp, mr, mm, comm, src, ssym, unit in COMMODITIES:
        grp = 'energy' if sym.startswith(('WTI', 'BRENT', 'NATGAS')) else 'metal'
        rows.append((sym, name, grp, size, tick, dp, '0.01', '0.01', '100', mr, mm, comm,
                     json.dumps({'tz': 'UTC', 'note': f'mô phỏng; 1 lot = {size} {unit}'}), src, ssym))
    with conn.cursor() as cur:
        cur.execute('SELECT COUNT(*) FROM instruments')
        before = cur.fetchone()[0]
        cur.executemany(_INS, rows)
        cur.execute('SELECT COUNT(*) FROM instruments')
        return cur.fetchone()[0] - before


# Hợp đồng có kỳ hạn (dated). Cần db/migrations/0001 (expiry_date) và 0002 (underlying); chạy sau migrate. Chạy lại không đổi gì đã có.
# (symbol, tên, grp, underlying, contract_size, tick, decimals, qty_step, margin, maintenance, commission/lot, nguồn, source_symbol, đáo hạn, ghi chú)
# Vàng kỳ hạn: giá = giá OKX của XAU-USDT-SWAP x (1 + basis theo ngày còn lại), price_source 'okx_basis' (services/gateway/basis_contracts.json là nơi khai báo
# chung với gateway; tests/test_basis.py kiểm hai nơi khớp nhau). Mã tháng theo quy ước CME: G = 02, M = 06, Z = 12. Đáo hạn đặt cuối tháng.
# Rollover: 26Z đáo hạn 31/12/2026 nên đã có thêm 27G (02/2027) và 27M (06/2027) để luôn còn hợp đồng kỳ hạn gần.
# Các kỳ hạn OKX thật (BTC-USD, ETH-USD) và 100 altcoin + hàng hoá vĩnh cửu: xem seed_okx_catalog bên dưới (đọc snapshot sinh bởi scripts/okx_catalog.py).
TERM_CONTRACTS = [
    ('XAU-USD-26Z', 'Vàng kỳ hạn 12/2026', 'metal', 'XAU-USD', '100', '0.01', 2, '0.01', '0.05', '0.025', '3.00', 'yahoo', 'GCZ26.CMX', '2026-12-31',
     'giá COMEX (CME) trễ khoảng 15 phút qua Yahoo Finance, không có bid/ask; 1 lot = 100 oz; đáo hạn cuối tháng 12/2026'),
    ('XAU-USD-27G', 'Vàng kỳ hạn 02/2027', 'metal', 'XAU-USD', '100', '0.01', 2, '0.01', '0.05', '0.025', '3.00', 'yahoo', 'GCG27.CMX', '2027-02-28',
     'giá COMEX (CME) trễ khoảng 15 phút qua Yahoo Finance, không có bid/ask; 1 lot = 100 oz; đáo hạn cuối tháng 2/2027'),
    ('XAU-USD-27M', 'Vàng kỳ hạn 06/2027', 'metal', 'XAU-USD', '100', '0.01', 2, '0.01', '0.05', '0.025', '3.00', 'yahoo', 'GCM27.CMX', '2027-06-30',
     'giá COMEX (CME) trễ khoảng 15 phút qua Yahoo Finance, không có bid/ask; 1 lot = 100 oz; đáo hạn cuối tháng 6/2027'),
]
BASIS_PERPETUAL = ('XAU-USD', 'Vàng COMEX GC, kỳ hạn gần nhất (trễ 15 phút)', 'GC=F')  # hợp đồng tương lai liên tục của Yahoo (GC=F)
_TERM = ("INSERT INTO instruments (symbol, name, grp, underlying, contract_size, tick_size, price_decimals, qty_step, min_qty, max_qty, margin_rate, "
         "maintenance_rate, commission_per_lot, trading_hours, price_source, source_symbol, expiry_date) "
         "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) "
         "ON DUPLICATE KEY UPDATE margin_rate = VALUES(margin_rate), maintenance_rate = VALUES(maintenance_rate), name = VALUES(name), "
         "price_source = VALUES(price_source), source_symbol = VALUES(source_symbol), expiry_date = VALUES(expiry_date), trading_hours = VALUES(trading_hours)")


def _purge_fake_candles(conn, symbols: list[str]) -> int:
    """Hợp đồng vừa đổi từ nguồn giả/công thức sang yahoo: xoá nến cũ (không phải giá thật) để bộ đồng bộ nạp lại từ nguồn thật.
    Chỉ xoá khi nguồn hiện tại KHÁC yahoo nên chạy lại không xoá nến thật. Trả về số nến đã xoá."""
    n = 0
    with conn.cursor() as cur:
        for sym in symbols:
            cur.execute("SELECT id FROM instruments WHERE symbol=%s AND price_source <> 'yahoo'", (sym,))
            for (iid,) in cur.fetchall():
                n += cur.execute('DELETE FROM candles WHERE instrument_id=%s', (iid,))
    return n


def seed_term_contracts(conn) -> int:
    """Trả về số dòng mới thêm. Đổi XAU-USD và các kỳ hạn vàng sang nguồn yahoo, giá COMEX thật của từng tháng (xoá nến cũ nếu có)."""
    _purge_fake_candles(conn, [BASIS_PERPETUAL[0], *(r[0] for r in TERM_CONTRACTS)])
    with conn.cursor() as cur:
        cur.execute("UPDATE instruments SET price_source='yahoo', source_symbol=%s, name=%s, status='active' WHERE symbol=%s", (BASIS_PERPETUAL[2], BASIS_PERPETUAL[1], BASIS_PERPETUAL[0]))
    rows = [(sym, name, grp, und, size, tick, dp, step, step, '100', mr, mm, comm, json.dumps({'tz': 'UTC', 'always_open': True, 'note': note}, ensure_ascii=False),
             src, ssym, exp) for sym, name, grp, und, size, tick, dp, step, mr, mm, comm, src, ssym, exp, note in TERM_CONTRACTS]
    with conn.cursor() as cur:
        cur.execute('SELECT COUNT(*) FROM instruments')
        before = cur.fetchone()[0]
        cur.executemany(_TERM, rows)
        cur.execute('SELECT COUNT(*) FROM instruments')
        return cur.fetchone()[0] - before


# ---------- danh mục OKX từ snapshot ----------
CATALOG_FILE = Path(__file__).with_name('okx_catalog.json')
# nhóm (grp) của hàng hoá theo tiền tệ của ctVal; mã lạ rơi vào 'index'
_COMMODITY_GRP = {'XAU': 'metal', 'XAG': 'metal', 'XPT': 'metal', 'XPD': 'metal', 'XCU': 'metal', 'CL': 'energy', 'BZ': 'energy', 'NG': 'energy'}


# category của snapshot -> grp; hàng hoá tra tiếp theo _COMMODITY_GRP
_CATEGORY_GRP = {'crypto': 'crypto', 'equity': 'equity', 'index': 'index'}
_KIND_LABEL = {'crypto': 'vĩnh cửu', 'commodity': 'hàng hoá, vĩnh cửu', 'equity': 'cổ phiếu/ETF, vĩnh cửu', 'index': 'chỉ số, vĩnh cửu'}


def _decimals(x: str) -> int:
    return len(x.split('.')[1]) if '.' in x else 0


MARGIN_LEVER_CAP = 20  # trần đòn bẩy của demo: BTC, ETH, vàng cho 100x trên OKX nhưng ký quỹ 1% làm stop-out chạm quá sớm khi giá đóng theo bid/ask


def margin_for(lever) -> tuple[str, str]:
    """(ký quỹ ban đầu, duy trì) = 1/min(đòn bẩy OKX, trần), duy trì bằng một nửa (khớp stop-out 50%). Thiếu đòn bẩy: 5% và 2.5%."""
    try:
        n = min(int(lever), MARGIN_LEVER_CAP)
    except (TypeError, ValueError):
        return '0.050000', '0.025000'
    if n < 1:
        return '0.050000', '0.025000'
    m = Decimal(1) / n
    return f'{m:.6f}', f'{m / 2:.6f}'


def catalog_rows(snapshot: dict) -> list[tuple]:
    """Ánh xạ snapshot -> dòng instruments. Hợp đồng TUYẾN TÍNH USDT (vĩnh cửu): qty tính bằng hợp đồng OKX, contract_size = ctVal (đơn vị cơ sở), nên lãi lỗ
    = chênh giá x qty x ctVal bằng USD, đúng như OKX. Kỳ hạn BTC-USD/ETH-USD của OKX là hợp đồng NGƯỢC (ctVal tính bằng USD): terminal đơn giản hoá thành
    tuyến tính, 1 lot = 1 đồng coin (qty_step 0.01), lãi lỗ bằng USD; tickSz và ngày đáo hạn lấy đúng của OKX. Ký quỹ cố định 5%, duy trì 2.5%, phí 0."""
    rows = []
    for i in snapshot['instruments']:
        dated, base = i['category'] == 'dated', i['family'].split('-')[0]
        if dated:
            name = f"{i['family']} kỳ hạn {datetime.fromtimestamp(i['exp_time_ms'] / 1000, timezone.utc):%d/%m/%Y} (OKX)"
            grp, size, step, mn, mx, und = 'crypto', '1', '0.01', '0.01', '100', i['family']
            exp = datetime.fromtimestamp(i['exp_time_ms'] / 1000, timezone.utc).date().isoformat()
            note = f"OKX {i['symbol']} (ngược, ctVal {i['ct_val']} {i['ct_val_ccy']}); terminal mô phỏng tuyến tính, 1 lot = 1 {base}"
        else:
            kind = _KIND_LABEL[i['category']]
            name = f"{base} / USDT {kind} (OKX)"
            grp = _CATEGORY_GRP.get(i['category']) or _COMMODITY_GRP.get(i['ct_val_ccy'], 'index')
            size, step, mn, mx, und, exp = i['ct_val'], i['lot_size'], i['min_size'], str(min(Decimal(i['max_mkt_size'] or '100000'), Decimal('1000000000'))), i['family'], None
            note = f"OKX {i['symbol']} (tuyến tính, 1 hợp đồng = {i['ct_val']} {i['ct_val_ccy']}); lãi lỗ bằng USDT = chênh giá x qty x ctVal"
        meta = {'tz': 'UTC', 'always_open': True, 'note': note,
                'okx': {k: i[k] for k in ('ct_val', 'ct_val_ccy', 'ct_type', 'tick_size', 'lot_size', 'min_size', 'max_mkt_size')}, 'snapshot_at': snapshot['generated_at']}
        margin, maint = margin_for(i.get('lever'))
        rows.append((i['symbol'], name, grp, und, size, i['tick_size'], _decimals(i['tick_size']), step, mn, mx, margin, maint, '0',
                     json.dumps(meta, ensure_ascii=False), 'okx', i['symbol'], exp))
    return rows


def seed_okx_catalog(conn, path: Path = CATALOG_FILE) -> int:
    """Thêm hợp đồng từ snapshot (chạy lại không đổi gì đã có). Cần migration 0001, 0002. Trả về số dòng mới."""
    rows = catalog_rows(json.loads(Path(path).read_text(encoding='utf-8')))
    with conn.cursor() as cur:
        cur.execute('SELECT COUNT(*) FROM instruments')
        before = cur.fetchone()[0]
        cur.executemany(_TERM, rows)
        cur.execute('SELECT COUNT(*) FROM instruments')
        return cur.fetchone()[0] - before


# Hợp đồng mô phỏng không bao giờ có giá: nguồn MEXC bị chặn ở Việt Nam và OKX đã có hợp đồng thật cùng loại (XAG, XPT, XPD, CL, BZ, XCU, NG).
UNPRICED: tuple[str, ...] = ()  # trước đây 7 hàng hoá không có nguồn giá; nay đã có nguồn yahoo (seed_yahoo)


def retire_instruments(conn, symbols=UNPRICED) -> int:
    """Đặt status='delisted' (danh sách và đặt lệnh coi như không có). Chạy lại không đổi gì. Trả về số dòng vừa đổi."""
    with conn.cursor() as cur:
        cur.executemany("UPDATE instruments SET status = 'delisted' WHERE symbol = %s AND status <> 'delisted'", [(s,) for s in symbols])
        return cur.rowcount


# ---------- hàng hoá và ngoại hối từ Yahoo Finance (trễ ~15 phút, không có bid/ask) ----------
# (symbol, source_symbol, tên). Thông số hợp đồng (contract_size, tick, ký quỹ) giữ nguyên bản đã seed; contract_size khớp đặc tả CME: GC 100 oz, SI 5000 oz, PL 50 oz, PA 100 oz,
# CL/BZ 1000 thùng, NG 10000 mmBtu, HG 25000 lb. LME và TOCOM không có nguồn miễn phí hợp pháp nên không có mã.
YAHOO_INSTRUMENTS = [
    ('XAG-USD', 'SI=F', 'Bạc COMEX SI (trễ 15 phút)'), ('XPT-USD', 'PL=F', 'Bạch kim NYMEX PL (trễ 15 phút)'), ('XPD-USD', 'PA=F', 'Paladi NYMEX PA (trễ 15 phút)'),
    ('WTI-USD', 'CL=F', 'Dầu thô WTI NYMEX CL (trễ 15 phút)'), ('BRENT-USD', 'BZ=F', 'Dầu Brent BZ (trễ 15 phút)'), ('COPPER-USD', 'HG=F', 'Đồng COMEX HG (trễ 15 phút)'),
    ('NATGAS-USD', 'NG=F', 'Khí tự nhiên NYMEX NG (trễ 15 phút)'),
    *[(p, f'{p}=X', f'{p[:3]}/{p[3:]} ngoại hối (trễ 15 phút)') for p in ('EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'USDCAD', 'USDCHF', 'NZDUSD', 'EURJPY', 'GBPJPY', 'EURGBP')],
]


def seed_yahoo(conn) -> int:
    """Chuyển mã hàng hoá/ngoại hối đang dùng nguồn khác (mô phỏng, mexc) sang price_source='yahoo': xoá nến cũ (không phải giá thật), mở lại status.
    Chạy lại không đổi gì. Trả về số mã vừa chuyển."""
    n = 0
    with conn.cursor() as cur:
        for sym, ssym, name in YAHOO_INSTRUMENTS:
            cur.execute("SELECT id FROM instruments WHERE symbol=%s AND price_source <> 'yahoo'", (sym,))
            row = cur.fetchone()
            if not row:
                continue
            cur.execute('DELETE FROM candles WHERE instrument_id=%s', (row[0],))
            cur.execute("UPDATE instruments SET price_source='yahoo', source_symbol=%s, name=%s, status='active', trading_hours=%s WHERE id=%s",
                        (ssym, name, json.dumps({'tz': 'UTC', 'note': 'giá trễ khoảng 15 phút từ Yahoo Finance; không có bid/ask'}, ensure_ascii=False), row[0]))
            n += 1
    return n
