"""Pha 6: đổi thông số sản phẩm có người duyệt thứ hai và lịch sử, giới hạn rủi ro, kiểm thông số thuần."""
import pytest
from sqlalchemy import text

from services.api.products.service import exceeds_limit, validate_params
from test_api_access import add_user
from test_api_core_env import bearer, infra, login, make_client, world  # noqa: F401

OLD = {'margin_rate': '0.05', 'maintenance_rate': '0.025', 'min_qty': '0.01', 'max_qty': '100', 'qty_step': '0.01', 'status': 'active'}


def test_validate_params_keeps_table_constraints():
    assert validate_params(OLD, {'margin_rate': '0.1', 'maintenance_rate': '0.05'}) == []
    assert validate_params(OLD, {'maintenance_rate': '0.2'}) == ['maintenance_over_margin']
    assert 'qty_step_invalid' in validate_params(OLD, {'min_qty': '0.015'})
    assert 'qty_range' in validate_params(OLD, {'max_qty': '0.001'})
    assert validate_params(OLD, {'contract_size': '9'}) == ['field_not_editable:contract_size']
    assert validate_params(OLD, {'status': 'delisted'}) == ['status_not_settable']
    assert validate_params(OLD, {'margin_rate': 'abc'}) == ['not_a_number']


def test_exceeds_limit_is_strict_greater():
    assert not exceeds_limit('4', '1', '5') and exceeds_limit('4', '1.01', '5')


@pytest.fixture
def tc(make_client, world):
    add_user(world, 'boss', 'super_admin', 30)
    with world['engine'].begin() as c:
        c.execute(text('SET FOREIGN_KEY_CHECKS=0'))
        c.execute(text('TRUNCATE TABLE instrument_param_changes'))
        c.execute(text('DELETE FROM instruments WHERE symbol = :s'), {'s': 'TST-USD'})
        c.execute(text("INSERT INTO instruments (id, symbol, name, grp, contract_size, tick_size, price_decimals, margin_rate, maintenance_rate, price_source, source_symbol) "
                       "VALUES (9001, 'TST-USD', 'Test', 'metal', 100, 0.01, 2, 0.05, 0.025, 'sim', 'TST')"))
        c.execute(text('SET FOREIGN_KEY_CHECKS=1'))
    return make_client()


def test_change_needs_second_person_and_applies_with_history(tc, world):
    r = tc.post('/v1/products/9001/changes', json={'changes': {'margin_rate': '0.10', 'maintenance_rate': '0.05'}, 'reason': 'biến động mạnh'}, headers=bearer(tc, 'manager'))
    assert r.status_code == 201, r.text
    rid = r.json()['id']
    assert tc.post('/v1/products/9001/changes', json={'changes': {'max_qty': '50'}, 'reason': 'x y z'}, headers=bearer(tc, 'manager')).status_code == 409  # đang có yêu cầu chờ
    assert tc.post(f'/v1/products/changes/{rid}/decision', json={'decision': 'approve'}, headers=bearer(tc, 'manager')).status_code == 403  # người tạo không tự duyệt
    assert tc.post(f'/v1/products/changes/{rid}/decision', json={'decision': 'approve'}, headers=bearer(tc, 'boss')).json()['status'] == 'applied'
    with world['engine'].connect() as c:
        assert float(c.execute(text('SELECT margin_rate FROM instruments WHERE id = 9001')).scalar()) == 0.1
        assert c.execute(text("SELECT COUNT(*) FROM policy_changes WHERE subject LIKE 'param:TST-USD:%'")).scalar() == 2


def test_invalid_change_and_reject_leave_product_untouched(tc, world):
    assert tc.post('/v1/products/9001/changes', json={'changes': {'maintenance_rate': '0.5'}, 'reason': 'thử sai'}, headers=bearer(tc, 'manager')).status_code == 422
    rid = tc.post('/v1/products/9001/changes', json={'changes': {'status': 'halted'}, 'reason': 'tạm dừng'}, headers=bearer(tc, 'manager')).json()['id']
    assert tc.post(f'/v1/products/changes/{rid}/decision', json={'decision': 'reject'}, headers=bearer(tc, 'boss')).json()['status'] == 'rejected'
    with world['engine'].connect() as c:
        assert c.execute(text('SELECT status FROM instruments WHERE id = 9001')).scalar() == 'active'


def test_risk_limits_crud_and_scope_rules(tc):
    h = bearer(tc, 'manager')
    assert tc.put('/v1/risk/limits', json={'scope_kind': 'global', 'scope_value': '', 'max_open_lots': '20', 'reason': 'giới hạn chung'}, headers=h).status_code == 200
    assert tc.put('/v1/risk/limits', json={'scope_kind': 'group', 'scope_value': '', 'max_open_lots': '5', 'reason': 'thiếu nhóm'}, headers=h).status_code == 422
    assert tc.put('/v1/risk/limits', json={'scope_kind': 'instrument', 'scope_value': 'KHONG-CO', 'max_open_lots': '5', 'reason': 'mã lạ'}, headers=h).status_code == 404
    assert tc.put('/v1/risk/limits', json={'scope_kind': 'instrument', 'scope_value': 'TST-USD', 'max_open_lots': '5', 'reason': 'mã mới'}, headers=h).status_code == 200
    assert [x['scope_kind'] for x in tc.get('/v1/risk/limits', headers=h).json()] == ['global', 'instrument']
    assert tc.put('/v1/risk/limits', json={'scope_kind': 'global', 'scope_value': '', 'max_open_lots': None, 'reason': 'gỡ giới hạn'}, headers=h).status_code == 200
    assert tc.get('/v1/risk/limits', headers=bearer(tc, 'c1')).status_code == 403
