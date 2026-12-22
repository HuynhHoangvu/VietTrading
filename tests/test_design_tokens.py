"""Kiểm bộ màu giao diện: tương phản WCAG AA cho mọi cặp chữ/nền được dùng, và đỏ đô thương hiệu phải đủ khác đỏ 'giá giảm'."""
import json
import math
from pathlib import Path

import pytest

C = json.loads((Path(__file__).parent.parent / 'contracts' / 'design-tokens.json').read_text(encoding='utf-8'))['color']
M = C['market']


def _lin(c):
    c /= 255
    return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4


def _rgb(h):
    h = h.lstrip('#')
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def lum(h):
    r, g, b = (_lin(x) for x in _rgb(h))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def ratio(a, b):
    la, lb = sorted((lum(a), lum(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)


def lab(h):
    r, g, b = (_lin(x) for x in _rgb(h))
    x, y, z = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047, 0.2126 * r + 0.7152 * g + 0.0722 * b, (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883
    f = lambda t: t ** (1 / 3) if t > 0.008856 else 7.787 * t + 16 / 116
    return 116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))


def delta_e(a, b):
    return math.dist(lab(a), lab(b))


PAIRS = [
    ('text', 'bg'), ('text', 'bgAlt'), ('textMuted', 'bg'), ('textMuted', 'bgAlt'),
    ('brand', 'bg'), ('brand', 'bgAlt'), ('brandDark', 'brandSoft'), ('onBrand', 'brand'), ('text', 'brandSoft'),
]


@pytest.mark.parametrize('fg,bg', PAIRS)
def test_text_contrast_aa(fg, bg):
    assert ratio(C[fg], C[bg]) >= 4.5, f'{fg} trên {bg}: {ratio(C[fg], C[bg]):.2f}'


@pytest.mark.parametrize('name', ['up', 'down', 'ref'])
@pytest.mark.parametrize('bg', ['bg', 'bgAlt', 'brandSoft'])
def test_market_colors_readable_as_text(name, bg):
    assert ratio(M[name], C[bg]) >= 4.5, f'{name} trên {bg}: {ratio(M[name], C[bg]):.2f}'


def test_brand_is_distinguishable_from_price_down():
    """Phòng nút thương hiệu bị đọc nhầm thành tín hiệu giảm giá."""
    assert delta_e(C['brand'], M['down']) >= 25, delta_e(C['brand'], M['down'])


def test_up_and_down_distinguishable_without_hue():
    """Người mù màu đỏ-xanh: hai màu phải khác nhau rõ về độ sáng (kèm mũi tên và dấu trong giao diện)."""
    assert delta_e(M['up'], M['down']) >= 40
