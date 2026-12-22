"""Nạp nến ĐÃ ĐÓNG từ OKX (API công khai, chỉ đọc) vào bảng candles để engine phân tích đọc được. Kết nối qua DB_HOST/DB_PORT/DB_USER/DB_PASSWORD/DB_NAME.

    python scripts/load_candles.py --symbols BTC-USDT-SWAP XAU-USDT-SWAP     # mã cụ thể
    python scripts/load_candles.py --group metal energy index                # theo grp
    python scripts/load_candles.py --top-equity 15                           # N mã cổ phiếu đầu danh mục

Số ngày nạp mỗi khung (DAYS): đủ cho MAX_BARS=500 nến của engine ở mọi khung, trừ 1m (1 ngày). Chạy lại chỉ nạp phần mới (tải lại nến cuối để ghi đè bản dở)."""
import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from db.migrate import connect  # noqa: E402
from services.collector.common import utcnow  # noqa: E402
from services.collector.incremental import _collect_one  # noqa: E402
from services.collector.sources import CcxtOkxSource  # noqa: E402

DAYS = {'1m': 1, '5m': 3, '15m': 7, '1h': 30, '4h': 90, '1d': 365}


def pick(conn, symbols, groups, top_equity):
    with conn.cursor() as cur:
        cur.execute("SELECT id, symbol, source_symbol, grp FROM instruments WHERE price_source='okx' AND status='active' ORDER BY id")
        rows = cur.fetchall()
    want = {r[1]: r for r in rows if r[1] in set(symbols)} | {r[1]: r for r in rows if r[3] in set(groups)}
    eq = [r for r in rows if r[3] == 'equity'][:top_equity]  # snapshot đã xếp theo doanh số 24h giảm dần
    want |= {r[1]: r for r in eq}
    return list(want.values())


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--symbols', nargs='*', default=[])
    ap.add_argument('--group', nargs='*', default=[])
    ap.add_argument('--top-equity', type=int, default=0)
    ap.add_argument('--timeframes', nargs='*', default=list(DAYS))
    a = ap.parse_args()
    conn = connect()
    todo = pick(conn, a.symbols, a.group, a.top_equity)
    src, now, failed = CcxtOkxSource(), utcnow(), 0
    for inst_id, symbol, ssym, _ in todo:
        out = [_collect_one(conn, src, inst_id, symbol, ssym, tf, now, DAYS[tf], 100, 60) for tf in a.timeframes]
        failed += sum(r['status'] != 'ok' for r in out)
        print(symbol, {r['timeframe']: r['rows'] if r['status'] == 'ok' else 'LỖI ' + r.get('error', '')[:60] for r in out}, flush=True)
    print(f'xong {len(todo)} mã, {failed} lần lỗi')
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    main()
