"""Đồng bộ nến định kỳ vào bảng candles (nguồn sự thật cho biểu đồ lịch sử và engine phân tích). Chỉ ĐỌC dữ liệu công khai của sàn.

  python scripts/candle_sync.py --loop 5          # chạy mãi, kiểm tra mỗi 5 giây khung nào vừa đóng nến thì cập nhật khung đó
  python scripts/candle_sync.py --once            # một vòng đủ mọi khung (nạp bù khi mới dựng hoặc sau thời gian tắt)

Quy tắc: MỖI hợp đồng chỉ lấy nến từ ĐÚNG nguồn của nó (cột price_source): okx cho hợp đồng OKX, okx_basis cho vàng kỳ hạn (nến XAU-USDT-SWAP nhân basis), mô hình tất định cho FX mô phỏng. Không bao giờ
trộn nguồn trong một chuỗi nến vì giá mỗi sàn lệch nhau vài điểm cơ bản (đo bằng scripts/compare_exchanges.py), trộn sẽ tạo bước nhảy giả.
Kết nối DB qua DB_HOST/DB_PORT/DB_USER/DB_PASSWORD/DB_NAME. Nhật ký chỉ ghi lỗi và tóm tắt mỗi vòng."""
import argparse
import logging
import sys
import time
from datetime import datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from libs.heartbeat import beat  # noqa: E402
from services.collector.common import TF_SECONDS, utcnow  # noqa: E402

log = logging.getLogger('candle_sync')
DAYS = {'1m': 1, '5m': 3, '15m': 7, '1h': 30, '4h': 90, '1d': 365}  # số ngày nạp lần đầu mỗi khung (đủ cho 500 nến của engine, 1m chỉ 1 ngày)
GRACE_S = 3  # đợi sàn chốt nến vừa đóng


def boundary(now: datetime, tf: str) -> int:
    """Mốc đóng nến gần nhất của khung tf, tính bằng giây epoch (khung ngày căn theo 00:00 UTC, giống OKX)."""
    sec = TF_SECONDS[tf]
    ts = int((now - datetime(1970, 1, 1)).total_seconds())
    return ts // sec * sec


def due_timeframes(now: datetime, last: dict) -> list[str]:
    """Khung nào cần cập nhật: đã qua mốc đóng nến mới (cộng GRACE_S) mà chưa đồng bộ cho mốc đó. last[tf] = mốc đã đồng bộ gần nhất."""
    ts = int((now - datetime(1970, 1, 1)).total_seconds())
    return [tf for tf in DAYS if boundary(now, tf) > last.get(tf, -1) and ts >= boundary(now, tf) + GRACE_S]


def sync_okx(conn, source, tfs, now, record=False, price_source='okx') -> dict:
    """price_source='okx_basis': vàng kỳ hạn. Nến của mã gốc OKX (XAU-USDT-SWAP) nhân basis theo ngày của từng nến, khối lượng giữ nguyên."""
    from services.collector.incremental import _collect_one
    with conn.cursor() as cur:
        cur.execute("SELECT id, symbol, source_symbol FROM instruments WHERE price_source=%s AND status='active' ORDER BY id", (price_source,))
        insts = cur.fetchall()
    if price_source == 'okx_basis':
        from services.collector.basis import ScaledSource
        base = source
        source_of = lambda symbol: ScaledSource(base, symbol)  # noqa: E731
    else:
        source_of = lambda symbol: source  # noqa: E731
    rows = fail = 0
    for inst_id, symbol, ssym in insts:
        for tf in tfs:
            r = _collect_one(conn, source_of(symbol), inst_id, symbol, ssym, tf, now, DAYS[tf], 100, 50, record=record)
            rows += r['rows']
            if r['status'] != 'ok':
                fail += 1
                log.warning('lỗi %s %s: %s', symbol, tf, r.get('error', '')[:120])
    return {'instruments': len(insts), 'rows': rows, 'failed': fail}


def run_cycle(conn, source, last: dict, now: datetime | None = None, force_all: bool = False) -> dict:
    now = now or utcnow()
    tfs = list(DAYS) if force_all else due_timeframes(now, last)
    if not tfs:
        return {'timeframes': []}
    from services.collector.sources import YahooSource
    out = {'timeframes': tfs, 'okx': sync_okx(conn, source, tfs, now), 'okx_basis': sync_okx(conn, source, tfs, now, price_source='okx_basis'),
           'yahoo': sync_okx(conn, YahooSource(), tfs, now, price_source='yahoo')}
    from services.collector.seed_fx import extend_fx_candles
    out['fx_pairs_tf'] = extend_fx_candles(conn, now=now)  # chạy mọi khung mỗi vòng: rẻ (mô hình tất định, không gọi mạng)
    for tf in tfs:
        last[tf] = boundary(now, tf)
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument('--loop', type=int, metavar='GIÂY', help='chạy mãi, kiểm tra mỗi GIÂY giây')
    g.add_argument('--once', action='store_true')
    a = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format='%(asctime)s %(levelname)s %(message)s')
    from db.migrate import connect
    from services.collector.sources import CcxtOkxSource
    source, last = CcxtOkxSource(), {}
    if a.once:
        conn = connect()
        log.info('một vòng đủ: %s', run_cycle(conn, source, last, force_all=True))
        return
    fails = 0
    while True:
        try:
            conn = connect()
            try:
                r = run_cycle(conn, source, last)
                if r['timeframes']:
                    log.info('đã cập nhật %s: %s', r['timeframes'], r.get('okx'))
                    if r['okx']['failed'] < r['okx']['instruments'] * len(r['timeframes']):  # mọi mã OKX đều lỗi thì không tính là thành công
                        beat('candles')
            finally:
                conn.close()
            fails = 0
        except Exception as e:  # noqa: BLE001  DB hoặc mạng lỗi: thử lại, đợi lâu dần tới tối đa 60 giây
            fails += 1
            log.error('vòng lỗi (%d): %r', fails, e)
        time.sleep(min(a.loop * (2 ** min(fails, 4)), 60) if fails else a.loop)


if __name__ == '__main__':
    main()
