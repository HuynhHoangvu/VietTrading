"""Các consumer của outbox. Mỗi cái idempotent (chạy lại không đổi kết quả). Import module này để đăng ký."""
from sqlalchemy.orm import Session

from ..crm.ib import accrue_commissions
from ..pipeline.service import sync_clients
from .service import consumer


@consumer('trade.closed', 'commission.accrue')
def accrue(db: Session, p: dict) -> None:
    accrue_commissions(db, p['trade_id'])  # UNIQUE (trade_id, ib_user_id) chặn trả hai lần


@consumer('trade.closed', 'crm.sync')
@consumer('funding.completed', 'crm.sync')
@consumer('kyc.decided', 'crm.sync')
def crm_sync(db: Session, p: dict) -> None:
    sync_clients(db)  # shortcut: đồng bộ cả bảng, chưa theo từng khách; đủ cho dữ liệu cỡ demo
