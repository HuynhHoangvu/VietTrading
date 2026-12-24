"""Thông số sản phẩm: kiểm hợp lệ thuần và giới hạn rủi ro. contract_size, tick_size không đổi qua đây vì vị thế đang mở phụ thuộc vào chúng."""
from decimal import Decimal, InvalidOperation

EDITABLE = ('margin_rate', 'maintenance_rate', 'min_qty', 'max_qty', 'qty_step', 'status')
STATUSES = ('active', 'halted')


def _d(v) -> Decimal:
    try:
        return Decimal(str(v))
    except InvalidOperation:
        raise ValueError('not_a_number') from None


def validate_params(old: dict, changes: dict) -> list[str]:
    """Mã lỗi (rỗng = hợp lệ) cho thông số sau khi áp changes lên old. Giữ đúng các ràng buộc CHECK của bảng instruments."""
    errs = [f'field_not_editable:{k}' for k in changes if k not in EDITABLE]
    new = {**old, **{k: v for k, v in changes.items() if k in EDITABLE}}
    try:
        mr, mt, lo, hi, step = (_d(new[k]) for k in ('margin_rate', 'maintenance_rate', 'min_qty', 'max_qty', 'qty_step'))
    except (ValueError, KeyError):
        return errs + ['not_a_number']
    if not (0 < mr <= 1):
        errs.append('margin_rate_range')
    if not (0 < mt <= mr):
        errs.append('maintenance_over_margin')
    if not (lo > 0 and hi >= lo):
        errs.append('qty_range')
    if step <= 0 or (lo % step) != 0:
        errs.append('qty_step_invalid')  # min_qty phải là bội của qty_step
    if new['status'] not in STATUSES and new['status'] != 'delisted':
        errs.append('status_invalid')
    if 'status' in changes and changes['status'] not in STATUSES:
        errs.append('status_not_settable')  # đưa về delisted là thao tác riêng, không qua yêu cầu thường
    return errs


def exceeds_limit(current_lots, new_lots, max_lots) -> bool:
    """Lệnh mới làm tổng lot đang mở vượt giới hạn?"""
    return _d(current_lots) + _d(new_lots) > _d(max_lots)
