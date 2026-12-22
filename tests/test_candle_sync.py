"""Lịch đồng bộ nến (tính tay) và nến FX mô phỏng được bổ sung đúng. Không gọi mạng."""
from datetime import datetime

from scripts.candle_sync import boundary, due_timeframes

T = datetime(2026, 12, 22, 5, 15, 0)  # đúng mốc 5m, 15m, 1h? 05:15 là mốc 5m và 15m, không phải 1h


def test_boundary_hand_computed():
    assert boundary(datetime(2026, 12, 22, 5, 17, 42), '5m') == boundary(datetime(2026, 12, 22, 5, 15, 0), '5m')
    assert boundary(datetime(2026, 12, 22, 5, 17, 42), '1h') == boundary(datetime(2026, 12, 22, 5, 0, 0), '1h')
    assert boundary(datetime(2026, 12, 22, 23, 59, 59), '1d') == boundary(datetime(2026, 12, 22, 0, 0, 0), '1d')
    assert boundary(datetime(2026, 12, 22, 4, 0, 0), '4h') - boundary(datetime(2026, 12, 22, 0, 0, 0), '4h') == 4 * 3600


def test_first_run_catches_up_but_waits_for_grace_on_the_boundary_just_passed():
    # 2 giây sau 05:15:00: mốc 1m, 5m, 15m vừa qua chưa đủ GRACE_S (3 giây) nên chưa chạy; 1h, 4h, 1d đã qua từ lâu nên chạy bù
    assert set(due_timeframes(datetime(2026, 12, 22, 5, 15, 2), {})) == {'1h', '4h', '1d'}
    assert set(due_timeframes(datetime(2026, 12, 22, 5, 15, 4), {})) == {'1m', '5m', '15m', '1h', '4h', '1d'}


def test_each_boundary_synced_once_and_next_minute_only_1m():
    last = {tf: boundary(datetime(2026, 12, 22, 5, 15, 4), tf) for tf in ('1m', '5m', '15m', '1h', '4h', '1d')}
    assert due_timeframes(datetime(2026, 12, 22, 5, 15, 30), last) == []  # đã đồng bộ rồi
    assert due_timeframes(datetime(2026, 12, 22, 5, 16, 5), last) == ['1m']
    assert set(due_timeframes(datetime(2026, 12, 22, 6, 0, 5), last)) == {'1m', '5m', '15m', '1h'}
