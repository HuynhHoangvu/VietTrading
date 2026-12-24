"""Outbox (Pha 8): ghi sự kiện cùng giao dịch DB với thay đổi nghiệp vụ, worker xử lý sau.
Đảm bảo: sự kiện chỉ tồn tại nếu thay đổi nghiệp vụ được commit (không mất, không ma); mỗi consumer chạy tối đa một lần thành công trên một sự kiện
(outbox_consumer_log cùng giao dịch với tác dụng); lỗi thì thử lại với giãn cách tăng dần, hết lượt thì dead để người vận hành xem và chạy lại."""
import json
import logging
from datetime import datetime, timedelta, timezone
from typing import Callable

from sqlalchemy import text
from sqlalchemy.orm import Session

from ..core import correlation

log = logging.getLogger('outbox')
BACKOFF_BASE, BACKOFF_CAP = 30, 3600
Consumer = Callable[[Session, dict], None]
CONSUMERS: dict[str, list[tuple[str, Consumer]]] = {}


def backoff_seconds(attempts: int) -> int:
    """Lần lỗi thứ n (n >= 1) chờ 30s, 60s, 120s... tối đa 1 giờ."""
    return min(BACKOFF_CAP, BACKOFF_BASE * 2 ** max(attempts - 1, 0))


def next_state(attempts: int, max_attempts: int) -> str:
    return 'dead' if attempts >= max_attempts else 'pending'


def consumer(event_type: str, name: str):
    def deco(fn: Consumer) -> Consumer:
        CONSUMERS.setdefault(event_type, []).append((name, fn))
        return fn
    return deco


def emit(db: Session, event_type: str, aggregate_type: str, aggregate_id: int, payload: dict, *, key: str | None = None) -> None:
    """Gọi trong giao dịch của nghiệp vụ, không commit. Cùng khoá thì bỏ qua (gọi lại không sinh hai sự kiện)."""
    db.execute(text('INSERT IGNORE INTO outbox_events (event_type, aggregate_type, aggregate_id, payload, idempotency_key, correlation_id, next_attempt_at) '
                    'VALUES (:t, :at, :ai, :p, :k, :c, UTC_TIMESTAMP(3))'),
               {'t': event_type, 'at': aggregate_type, 'ai': aggregate_id, 'p': json.dumps(payload), 'k': key or f'{event_type}:{aggregate_id}', 'c': correlation.current() or correlation.new_id()})


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def run_one(engine, event_id: int, now: datetime | None = None) -> str | None:
    """Xử lý một sự kiện tới hạn. Trả trạng thái mới ('done', 'pending' khi sẽ thử lại, 'dead') hoặc None nếu đã có nơi khác xử lý."""
    now = now or _now()
    with Session(engine) as s, s.begin():
        ev = s.execute(text("SELECT * FROM outbox_events WHERE id = :i AND status = 'pending' AND next_attempt_at <= :n FOR UPDATE SKIP LOCKED"), {'i': event_id, 'n': now}).mappings().first()
        if not ev:
            return None
        payload = json.loads(ev['payload']) if isinstance(ev['payload'], (str, bytes)) else ev['payload']
        token = correlation.set_id(ev['correlation_id'])
        err = None
        try:
            for name, fn in CONSUMERS.get(ev['event_type'], []):
                if s.execute(text('SELECT 1 FROM outbox_consumer_log WHERE event_id = :e AND consumer = :c'), {'e': event_id, 'c': name}).first():
                    continue
                try:
                    with s.begin_nested():
                        fn(s, payload)
                        s.execute(text('INSERT INTO outbox_consumer_log (event_id, consumer) VALUES (:e, :c)'), {'e': event_id, 'c': name})
                except Exception as e:  # noqa: BLE001  mọi lỗi của consumer đều thành thử lại, không làm sập worker
                    err = f'{name}: {type(e).__name__}: {e}'[:500]
                    log.warning('sự kiện %s lỗi: %s', event_id, err)
                    break
        finally:
            correlation.reset(token)
        if err is None:
            s.execute(text("UPDATE outbox_events SET status = 'done', processed_at = :n, last_error = NULL WHERE id = :i"), {'n': now, 'i': event_id})
            return 'done'
        attempts = ev['attempts'] + 1
        st = next_state(attempts, ev['max_attempts'])
        s.execute(text('UPDATE outbox_events SET status = :st, attempts = :a, last_error = :e, next_attempt_at = :nx WHERE id = :i'),
                  {'st': st, 'a': attempts, 'e': err, 'nx': now + timedelta(seconds=backoff_seconds(attempts)), 'i': event_id})
        return st


def process_batch(engine, limit: int = 20, now: datetime | None = None) -> dict[str, int]:
    now = now or _now()
    with Session(engine) as s:
        ids = [r[0] for r in s.execute(text("SELECT id FROM outbox_events WHERE status = 'pending' AND next_attempt_at <= :n ORDER BY id LIMIT :l"), {'n': now, 'l': limit})]
    out = {'done': 0, 'pending': 0, 'dead': 0}
    for i in ids:
        st = run_one(engine, i, now)
        if st:
            out[st] += 1
    return out


def requeue(db: Session, event_id: int) -> bool:
    """Đưa sự kiện dead (hoặc đang chờ thử lại) về hàng đợi ngay, làm lại từ lượt 0. Consumer đã chạy xong không chạy lại."""
    return db.execute(text("UPDATE outbox_events SET status = 'pending', attempts = 0, next_attempt_at = UTC_TIMESTAMP(3) WHERE id = :i AND status IN ('dead', 'pending')"), {'i': event_id}).rowcount == 1


def tick(engine, limit: int = 20) -> dict:
    """Một vòng của worker: xử lý sự kiện tới hạn và các việc theo giờ (áp thay đổi cây IB đã tới ngày hiệu lực)."""
    from ..partner.service import apply_due
    res = process_batch(engine, limit)
    res['tree_changes'] = apply_due(engine)
    return res
