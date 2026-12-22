"""GET /v1/news: tin tức vĩ mô (RSS công khai) và lịch kinh tế, do services/collector/news.py thu thập. Dữ liệu chung, mọi người dùng đã đăng nhập đọc được; chỉ đọc."""
from fastapi import APIRouter, Depends, Query
from sqlalchemy import text
from sqlalchemy.orm import Session

from ..core.errors import ApiError
from ..core.rbac import Principal, get_db, get_principal

router = APIRouter(prefix='/v1')
KINDS = ('headline', 'event')
IMPACTS = ('High', 'Medium', 'Low', 'Holiday')


def _item(r) -> dict:
    out = {'id': r['id'], 'kind': r['kind'], 'source': r['source'], 'title': r['title'], 'published_at': r['published_at'].isoformat() + 'Z'}
    for k in ('summary', 'url', 'country', 'impact', 'forecast', 'previous'):
        if r[k] is not None:
            out[k] = r[k]
    return out


@router.get('/news')
def list_news(kind: str | None = Query(None), source: str | None = Query(None, max_length=32), upcoming: bool = Query(False),
              impact: str | None = Query(None), page: int = Query(1, ge=1), page_size: int = Query(30, ge=1, le=100),
              p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    """upcoming=true: chỉ sự kiện lịch từ bây giờ trở đi, sắp xếp tăng dần theo giờ; mặc định mới nhất trước."""
    if kind is not None and kind not in KINDS:
        raise ApiError(422, 'validation_error', f'kind phải là một trong {", ".join(KINDS)}.')
    if impact is not None and impact not in IMPACTS:
        raise ApiError(422, 'validation_error', f'impact phải là một trong {", ".join(IMPACTS)}.')
    if upcoming:
        kind = 'event'
    conds, args = [], {}
    for col, val in (('kind', kind), ('source', source), ('impact', impact)):
        if val is not None:
            conds.append(f'{col} = :{col}')
            args[col] = val
    if upcoming:
        conds.append('published_at >= UTC_TIMESTAMP(3)')
    where = ('WHERE ' + ' AND '.join(conds)) if conds else ''
    order = 'published_at ASC, id ASC' if upcoming else 'published_at DESC, id DESC'
    total = db.execute(text(f'SELECT COUNT(*) FROM news_items {where}'), args).scalar_one()
    rows = db.execute(text(f'SELECT * FROM news_items {where} ORDER BY {order} LIMIT :n OFFSET :o'),
                      {**args, 'n': page_size, 'o': (page - 1) * page_size}).mappings().all()
    return {'page': page, 'page_size': page_size, 'total': total, 'items': [_item(r) for r in rows]}
