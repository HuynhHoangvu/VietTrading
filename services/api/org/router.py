"""Tổ chức nhân sự (Pha 2): cây chi nhánh > phòng > nhóm > nhân viên, điều chuyển, quan hệ báo cáo có lịch sử.
Xem theo phạm vi của quyền org.view (all, branch, department, team). Sửa cần org.manage. Ma trận: docs/MA_TRAN_QUYEN.md."""
from fastapi import APIRouter, Depends, Path, Request
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..core.app import ip_of
from ..core.audit import write_audit
from ..core.errors import ApiError
from ..core.rbac import Principal, get_db, grant_of, require_permission
from .service import unit_chain_ok, would_cycle

router = APIRouter(prefix='/v1/org')
NOT_EMPLOYEE = ('client', 'ib', 'master_ib')  # khách và đối tác không nằm trong cây nhân sự
CODE = '^[A-Za-z0-9_-]{1,32}$'
KINDS = {'branches': 'branches', 'departments': 'departments', 'teams': 'teams'}  # tên bảng cố định, không lấy từ đầu vào


class UnitIn(BaseModel):
    code: str = Field(pattern=CODE)
    name: str = Field(min_length=2, max_length=120)


class UnitPatch(BaseModel):
    name: str | None = Field(None, min_length=2, max_length=120)
    status: str | None = Field(None, pattern='^(active|closed)$')


class PlacementIn(BaseModel):
    branch_id: int = Field(ge=1)
    department_id: int | None = Field(None, ge=1)
    team_id: int | None = Field(None, ge=1)
    job_title: str | None = Field(None, max_length=80)
    reason: str | None = Field(None, max_length=255)


class ManagerIn(BaseModel):
    manager_user_id: int | None = Field(None, ge=1)


def _iso(v):
    return v.isoformat() + 'Z' if v else None  # DB lưu UTC, thiếu Z thì trình duyệt hiểu là giờ địa phương


def _scope_filter(db: Session, p: Principal):
    """(toàn bộ?, tập chi nhánh, tập phòng, tập nhóm) mà người gọi được xem."""
    scopes = grant_of(db, p, 'org.view').scopes
    if 'all' in scopes:
        return True, set(), set(), set()
    me = db.execute(text('SELECT branch_id, department_id, team_id FROM staff_profiles WHERE user_id = :i'), {'i': p.id}).mappings().first() or {}
    return (False, {me['branch_id']} if 'branch' in scopes and me else set(),
            {me['department_id']} if 'department' in scopes and me and me['department_id'] else set(),
            {me['team_id']} if 'team' in scopes and me and me['team_id'] else set())


def _employee(s: Session, uid: int):
    u = s.execute(text('SELECT id, role, status, email, full_name FROM users WHERE id = :i FOR UPDATE'), {'i': uid}).mappings().first()
    if not u or u['status'] == 'closed' or u['email'].endswith('@system.local'):
        raise ApiError(404, 'not_found', 'Không có nhân viên.')
    if u['role'] in NOT_EMPLOYEE:
        raise ApiError(422, 'not_employee', 'Khách hàng và IB không nằm trong cây nhân sự.')
    return u


@router.get('/tree')
def tree(p: Principal = Depends(require_permission('org.view')), db: Session = Depends(get_db)):
    full, ab, ad, at = _scope_filter(db, p)
    branches = db.execute(text('SELECT id, code, name, status FROM branches ORDER BY id')).mappings().all()
    depts = db.execute(text('SELECT id, branch_id, code, name, status FROM departments ORDER BY id')).mappings().all()
    teams = db.execute(text('SELECT id, department_id, code, name, status FROM teams ORDER BY id')).mappings().all()
    members = db.execute(text(
        'SELECT sp.user_id, sp.branch_id, sp.department_id, sp.team_id, sp.job_title, u.full_name, u.email, u.role, u.status, '
        'srl.manager_user_id FROM staff_profiles sp JOIN users u ON u.id = sp.user_id '
        'LEFT JOIN staff_reporting_lines srl ON srl.user_id = sp.user_id AND srl.effective_to IS NULL ORDER BY u.full_name')).mappings().all()

    def mem(m):
        return {k: m[k] for k in ('user_id', 'full_name', 'email', 'role', 'status', 'job_title', 'manager_user_id')}

    def visible(b, d, t):
        return full or b in ab or (d is not None and d in ad) or (t is not None and t in at)
    out = []
    for b in branches:
        bd = []
        for d in (x for x in depts if x['branch_id'] == b['id']):
            dt = []
            for t in (x for x in teams if x['department_id'] == d['id']):
                ms = [mem(m) for m in members if m['team_id'] == t['id'] and visible(b['id'], d['id'], t['id'])]
                if visible(b['id'], d['id'], t['id']):
                    dt.append({**t, 'members': ms})
            dm = [mem(m) for m in members if m['department_id'] == d['id'] and m['team_id'] is None and visible(b['id'], d['id'], None)]
            if dt or dm or visible(b['id'], d['id'], None):
                bd.append({**d, 'teams': dt, 'members': dm})
        bm = [mem(m) for m in members if m['branch_id'] == b['id'] and m['department_id'] is None and visible(b['id'], None, None)]
        if bd or bm or visible(b['id'], None, None):
            out.append({**b, 'departments': bd, 'members': bm})
    unplaced = []
    if full:  # nhân viên chưa xếp vào đơn vị nào (tài khoản tạo sau Pha 2)
        unplaced = [dict(r) for r in db.execute(text(
            "SELECT u.id AS user_id, u.full_name, u.email, u.role, u.status FROM users u LEFT JOIN staff_profiles sp ON sp.user_id = u.id "
            "WHERE sp.user_id IS NULL AND u.role NOT IN ('client','ib','master_ib') AND u.status <> 'closed' AND u.email NOT LIKE '%@system.local' ORDER BY u.id")).mappings()]
    return {'organization': db.execute(text('SELECT id, code, name FROM organizations ORDER BY id LIMIT 1')).mappings().first(), 'branches': out, 'unplaced': unplaced}


def _create(request: Request, p: Principal, table: str, parent_col: str | None, parent_id: int | None, body: UnitIn, action: str):
    eng = request.app.state.engine
    try:
        with Session(eng) as s, s.begin():
            if parent_col:
                parent_tbl = 'branches' if parent_col == 'branch_id' else 'departments'
                st = s.execute(text(f'SELECT status FROM {parent_tbl} WHERE id = :i'), {'i': parent_id}).scalar()
                if st is None:
                    raise ApiError(404, 'not_found', 'Không có đơn vị cha.')
                if st != 'active':
                    raise ApiError(422, 'org_unit_closed', 'Đơn vị cha đã đóng.')
                new = s.execute(text(f'INSERT INTO {table} ({parent_col}, code, name) VALUES (:p, :c, :n)'), {'p': parent_id, 'c': body.code.upper(), 'n': body.name.strip()}).lastrowid
            else:
                new = s.execute(text('INSERT INTO branches (organization_id, code, name) SELECT id, :c, :n FROM organizations ORDER BY id LIMIT 1'), {'c': body.code.upper(), 'n': body.name.strip()}).lastrowid
    except IntegrityError as e:
        if 'uq_' in str(e):
            raise ApiError(409, 'org_code_taken', 'Mã đơn vị đã có.') from None
        raise
    write_audit(eng, action, table, new, actor_id=p.id, ip=ip_of(request), detail={'code': body.code.upper(), 'name': body.name, 'parent_id': parent_id})
    return {'id': new, 'code': body.code.upper(), 'name': body.name.strip(), 'status': 'active'}


@router.post('/branches', status_code=201)
def create_branch(body: UnitIn, request: Request, p: Principal = Depends(require_permission('org.manage'))):
    return _create(request, p, 'branches', None, None, body, 'org.branch_create')


@router.post('/branches/{id}/departments', status_code=201)
def create_department(body: UnitIn, request: Request, id: int = Path(ge=1), p: Principal = Depends(require_permission('org.manage'))):
    return _create(request, p, 'departments', 'branch_id', id, body, 'org.department_create')


@router.post('/departments/{id}/teams', status_code=201)
def create_team(body: UnitIn, request: Request, id: int = Path(ge=1), p: Principal = Depends(require_permission('org.manage'))):
    return _create(request, p, 'teams', 'department_id', id, body, 'org.team_create')


@router.patch('/{kind}/{id}')
def patch_unit(body: UnitPatch, request: Request, kind: str = Path(pattern='^(branches|departments|teams)$'), id: int = Path(ge=1),
               p: Principal = Depends(require_permission('org.manage'))):
    if body.name is None and body.status is None:
        raise ApiError(422, 'validation_error', 'Không có gì để đổi.')
    table, eng = KINDS[kind], request.app.state.engine
    col = {'branches': 'branch_id', 'departments': 'department_id', 'teams': 'team_id'}[kind]
    with Session(eng) as s, s.begin():
        row = s.execute(text(f'SELECT id, name, status FROM {table} WHERE id = :i FOR UPDATE'), {'i': id}).mappings().first()
        if not row:
            raise ApiError(404, 'not_found', 'Không có đơn vị.')
        if body.status == 'closed' and row['status'] != 'closed':
            children = {'branches': 'SELECT 1 FROM departments WHERE branch_id = :i AND status = \'active\' LIMIT 1',
                        'departments': 'SELECT 1 FROM teams WHERE department_id = :i AND status = \'active\' LIMIT 1', 'teams': 'SELECT 1 WHERE FALSE'}[kind]
            if s.execute(text(children), {'i': id}).first() or s.execute(text(f'SELECT 1 FROM staff_profiles WHERE {col} = :i LIMIT 1'), {'i': id}).first():
                raise ApiError(409, 'org_unit_not_empty', 'Còn đơn vị con hoặc nhân viên trong đơn vị này.')
        s.execute(text(f'UPDATE {table} SET name = COALESCE(:n, name), status = COALESCE(:s, status) WHERE id = :i'), {'n': body.name and body.name.strip(), 's': body.status, 'i': id})
        out = s.execute(text(f'SELECT id, code, name, status FROM {table} WHERE id = :i'), {'i': id}).mappings().one()
    write_audit(eng, 'org.unit_update', table, id, actor_id=p.id, ip=ip_of(request), detail={'from': dict(row), 'to': dict(out)})
    return dict(out)


@router.put('/staff/{user_id}/placement')
def place_staff(body: PlacementIn, request: Request, user_id: int = Path(ge=1), p: Principal = Depends(require_permission('org.manage'))):
    """Xếp hoặc điều chuyển nhân viên. Đóng dòng lịch sử đang mở rồi mở dòng mới, cập nhật vị trí hiện tại, cùng một giao dịch."""
    if user_id == p.id:
        raise ApiError(409, 'self_change_forbidden', 'Không tự điều chuyển chính mình.')
    eng = request.app.state.engine
    with Session(eng) as s, s.begin():
        _employee(s, user_id)
        get = lambda tbl, i: s.execute(text(f'SELECT * FROM {tbl} WHERE id = :i'), {'i': i}).mappings().first() if i else None  # noqa: E731 (tbl cố định bên dưới)
        b, d, t = get('branches', body.branch_id), get('departments', body.department_id), get('teams', body.team_id)
        if b is None or (body.department_id and d is None) or (body.team_id and t is None):
            raise ApiError(404, 'not_found', 'Không có đơn vị.')
        bad = unit_chain_ok(b, d, t)
        if bad:
            raise ApiError(422, bad, 'Phòng phải thuộc chi nhánh, nhóm phải thuộc phòng, và đơn vị phải còn hoạt động.')
        cur = s.execute(text('SELECT branch_id, department_id, team_id, job_title FROM staff_profiles WHERE user_id = :i FOR UPDATE'), {'i': user_id}).mappings().first()
        new = {'branch_id': body.branch_id, 'department_id': body.department_id, 'team_id': body.team_id, 'job_title': body.job_title}
        if cur and dict(cur) == new:
            return {'user_id': user_id, **new, 'changed': False}
        s.execute(text('UPDATE staff_assignment_history SET effective_to = NOW(3) WHERE user_id = :i AND effective_to IS NULL'), {'i': user_id})
        s.execute(text('INSERT INTO staff_assignment_history (user_id, branch_id, department_id, team_id, job_title, changed_by, reason) VALUES (:u, :b, :d, :t, :j, :c, :r)'),
                  {'u': user_id, 'b': body.branch_id, 'd': body.department_id, 't': body.team_id, 'j': body.job_title, 'c': p.id, 'r': body.reason})
        s.execute(text('INSERT INTO staff_profiles (user_id, branch_id, department_id, team_id, job_title) VALUES (:u, :b, :d, :t, :j) '
                       'ON DUPLICATE KEY UPDATE branch_id = VALUES(branch_id), department_id = VALUES(department_id), team_id = VALUES(team_id), job_title = VALUES(job_title)'),
                  {'u': user_id, 'b': body.branch_id, 'd': body.department_id, 't': body.team_id, 'j': body.job_title})
    write_audit(eng, 'org.placement', 'user', user_id, actor_id=p.id, ip=ip_of(request), detail={'from': dict(cur) if cur else None, 'to': new, 'reason': body.reason})
    return {'user_id': user_id, **new, 'changed': True}


@router.put('/staff/{user_id}/manager')
def set_manager(body: ManagerIn, request: Request, user_id: int = Path(ge=1), p: Principal = Depends(require_permission('org.manage'))):
    """Đặt hoặc bỏ người quản lý trực tiếp. Chặn vòng lặp. Dòng cũ được đóng (effective_to), không xoá."""
    if user_id == p.id:
        raise ApiError(409, 'self_change_forbidden', 'Không tự đổi quan hệ báo cáo của chính mình.')
    eng = request.app.state.engine
    with Session(eng) as s, s.begin():
        _employee(s, user_id)
        if not s.execute(text('SELECT 1 FROM staff_profiles WHERE user_id = :i'), {'i': user_id}).first():
            raise ApiError(422, 'org_unit_mismatch', 'Hãy xếp nhân viên vào đơn vị trước.')
        if body.manager_user_id is not None:
            _employee(s, body.manager_user_id)
            if not s.execute(text('SELECT 1 FROM staff_profiles WHERE user_id = :i'), {'i': body.manager_user_id}).first():
                raise ApiError(422, 'org_unit_mismatch', 'Người quản lý chưa được xếp vào đơn vị.')
        lines = {r[0]: r[1] for r in s.execute(text('SELECT user_id, manager_user_id FROM staff_reporting_lines WHERE effective_to IS NULL FOR UPDATE'))}
        old = lines.get(user_id)
        if old == body.manager_user_id:
            return {'user_id': user_id, 'manager_user_id': old, 'changed': False}
        if body.manager_user_id is not None and would_cycle(lines, user_id, body.manager_user_id):
            raise ApiError(409, 'org_cycle', 'Quan hệ báo cáo tạo vòng lặp.')
        s.execute(text('UPDATE staff_reporting_lines SET effective_to = NOW(3) WHERE user_id = :i AND effective_to IS NULL'), {'i': user_id})
        if body.manager_user_id is not None:
            s.execute(text('INSERT INTO staff_reporting_lines (user_id, manager_user_id, changed_by) VALUES (:u, :m, :c)'), {'u': user_id, 'm': body.manager_user_id, 'c': p.id})
    write_audit(eng, 'org.reporting_line', 'user', user_id, actor_id=p.id, ip=ip_of(request), detail={'from': old, 'to': body.manager_user_id})
    return {'user_id': user_id, 'manager_user_id': body.manager_user_id, 'changed': True}


@router.get('/staff/{user_id}/history')
def staff_history(user_id: int = Path(ge=1), p: Principal = Depends(require_permission('org.view')), db: Session = Depends(get_db)):
    full, ab, ad, at = _scope_filter(db, p)
    cur = db.execute(text('SELECT branch_id, department_id, team_id FROM staff_profiles WHERE user_id = :i'), {'i': user_id}).mappings().first()
    if not cur:
        raise ApiError(404, 'not_found', 'Nhân viên chưa có trong cây tổ chức.')
    if not (full or cur['branch_id'] in ab or cur['department_id'] in ad or cur['team_id'] in at):
        raise ApiError(403, 'forbidden_scope')
    placements = db.execute(text('SELECT id, branch_id, department_id, team_id, job_title, effective_from, effective_to, changed_by, reason FROM staff_assignment_history WHERE user_id = :i ORDER BY id'), {'i': user_id}).mappings()
    lines = db.execute(text('SELECT id, manager_user_id, effective_from, effective_to, changed_by FROM staff_reporting_lines WHERE user_id = :i ORDER BY id'), {'i': user_id}).mappings()
    fix = lambda r: {**r, 'effective_from': _iso(r['effective_from']), 'effective_to': _iso(r['effective_to'])}  # noqa: E731
    return {'user_id': user_id, 'placements': [fix(r) for r in placements], 'reporting_lines': [fix(r) for r in lines]}
