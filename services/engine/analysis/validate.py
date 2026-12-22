"""Kiểm tra chuỗi nến đầu vào. Không bao giờ tự lấp nến, sửa giá hay suy diễn: lỗi thì báo, thiếu thì nói thiếu."""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from decimal import Decimal

TF_SECONDS = {'1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400}


@dataclass(frozen=True)
class Bar:
    """Một nến. time = giây Unix UTC của GIỜ MỞ (giống Candle.time trong hợp đồng). symbol/timeframe là nhãn tuỳ chọn để bắt chuỗi lẫn."""
    time: int
    open: Decimal
    high: Decimal
    low: Decimal
    close: Decimal
    volume: Decimal
    symbol: str | None = None
    timeframe: str | None = None
    closed: bool = True

    @staticmethod
    def of(time, o, h, l, c, v, **kw) -> 'Bar':
        return Bar(int(time), *(Decimal(str(x)) for x in (o, h, l, c, v)), **kw)


@dataclass
class Validated:
    bars: list                                 # nến dùng được (sau khi cắt phần trước khoảng trống gần nhất)
    issues: list = field(default_factory=list)  # lỗi chặn: có thì engine trả insufficient_data
    notes: list = field(default_factory=list)   # ghi chú không chặn (đã bỏ nến cũ trước khoảng trống)


def iso(t: int) -> str:
    return datetime.fromtimestamp(t, timezone.utc).strftime('%Y-%m-%dT%H:%MZ')


def _in_break(t: int, breaks) -> bool:
    return any(a <= t < b for a, b in breaks)


def validate(bars: list, symbol: str, timeframe: str, *, now: int | None = None, breaks=()) -> Validated:
    """breaks: các khoảng (bắt đầu, kết thúc) giây Unix, nửa mở, nơi KHÔNG có nến (phiên nghỉ). Mặc định không có.
    now: giây Unix; nến có giờ mở + khung > now là chưa đóng. Nến có closed=False luôn bị từ chối."""
    tf = TF_SECONDS[timeframe]
    v, bad = Validated(list(bars)), []

    def add(code, msg):
        bad.append(f'{code}: {msg}')
    for i, b in enumerate(bars):
        if b.symbol is not None and b.symbol != symbol:
            add('mixed_symbol', f'nến {iso(b.time)} thuộc mã {b.symbol}, yêu cầu {symbol}')
        if b.timeframe is not None and b.timeframe != timeframe:
            add('mixed_timeframe', f'nến {iso(b.time)} thuộc khung {b.timeframe}, yêu cầu {timeframe}')
        if b.time % tf:
            add('misaligned', f'nến {iso(b.time)} không nằm trên lưới khung {timeframe} (UTC)')
        if not b.closed or (now is not None and b.time + tf > now):
            add('unclosed', f'nến {iso(b.time)} chưa đóng')
        if not (b.high >= max(b.open, b.close) and b.low <= min(b.open, b.close) and b.high >= b.low and b.volume >= 0
                and min(b.open, b.high, b.low, b.close) > 0):
            add('bad_ohlc', f'nến {iso(b.time)} có OHLC/khối lượng không hợp lệ')
        if i:
            p = bars[i - 1].time
            if b.time == p:
                add('duplicate', f'nến {iso(b.time)} bị trùng')
            elif b.time < p:
                add('out_of_order', f'nến {iso(b.time)} đứng sau nến {iso(p)}')
    v.issues = bad[:5] + ([f'... và {len(bad) - 5} lỗi nữa'] if len(bad) > 5 else [])
    if bad:
        return v
    # khoảng trống: lấy đoạn liên tục MỚI NHẤT, không lấp. Thiếu nến trong phiên nghỉ khai báo thì không tính là trống.
    start = 0
    for i in range(1, len(bars)):
        miss = range(bars[i - 1].time + tf, bars[i].time, tf)
        if any(not _in_break(t, breaks) for t in miss):
            start = i
            v.notes = [f'thiếu nến từ {iso(bars[i - 1].time + tf)} đến {iso(bars[i].time - tf)}; bỏ {i} nến cũ trước khoảng trống']
    v.bars = list(bars[start:])
    return v
