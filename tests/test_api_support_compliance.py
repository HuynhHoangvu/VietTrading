"""Pha 9: SLA và chuyển trạng thái (thuần), phiếu hỗ trợ có phạm vi và ghi chú nội bộ, xác minh danh tính, vụ việc tuân thủ, kiểm toán chỉ đọc."""
from datetime import datetime, timedelta

import pytest
from sqlalchemy import text

from services.api.compliance.service import KYC_DECISIONS, case_can_move
from services.api.support.service import can_move, sla_due, sla_state
from test_api_access import add_user
from test_api_core_env import bearer, infra, login, make_client, world  # noqa: F401

T0 = datetime(2026, 1, 1)


def test_sla_states():
    assert sla_due(T0, 'high') == T0 + timedelta(hours=4)
    assert sla_state(T0, 'high', None, T0 + timedelta(hours=1)) == 'ok'
    assert sla_state(T0, 'high', None, T0 + timedelta(hours=3.5)) == 'at_risk'
    assert sla_state(T0, 'high', None, T0 + timedelta(hours=5)) == 'breached'
    assert sla_state(T0, 'high', T0 + timedelta(hours=1), T0 + timedelta(hours=9)) == 'met'
    assert sla_state(T0, 'high', T0 + timedelta(hours=5), T0 + timedelta(hours=9)) == 'breached'


def test_transitions():
    assert can_move('open', 'pending') and can_move('resolved', 'open') and not can_move('closed', 'open')
    assert case_can_move('open', 'closed') and not case_can_move('closed', 'open')
    assert KYC_DECISIONS['approve'] == ('approved', 'verified') and KYC_DECISIONS['needs_info'][1] == 'pending'


@pytest.fixture
def tc(make_client, world):
    for n, role, uid in [('sup1', 'customer_support', 40), ('sup2', 'customer_support', 41), ('comp', 'compliance', 42), ('aud', 'auditor', 43), ('boss', 'super_admin', 44)]:
        add_user(world, n, role, uid)
    with world['engine'].begin() as c:
        c.execute(text('UPDATE client_profiles SET assigned_to = 40 WHERE user_id = 6'))
        c.execute(text("UPDATE client_profiles SET kyc_status = 'none' WHERE user_id IN (6, 7)"))
    return make_client()


def new_ticket(tc, who='c1', **kw):
    r = tc.post('/v1/support/tickets', json={'subject': 'Không nạp được tiền', 'category': 'funding', 'body': 'Mình nạp mà chưa thấy', **kw}, headers=bearer(tc, who))
    assert r.status_code == 201, r.text
    return r.json()['id']


def test_ticket_scope_internal_note_and_sla(tc):
    tid = new_ticket(tc)
    assert [t['id'] for t in tc.get('/v1/support/tickets', headers=bearer(tc, 'sup1')).json()] == [tid]
    assert tc.get('/v1/support/tickets', headers=bearer(tc, 'sup2')).json() == []  # khách không thuộc phạm vi của sup2
    assert tc.get(f'/v1/support/tickets/{tid}', headers=bearer(tc, 'sup2')).status_code == 403
    assert tc.get(f'/v1/support/tickets/mine/{tid}', headers=bearer(tc, 'c2')).status_code == 404  # khách khác không đọc được
    h = bearer(tc, 'sup1')
    assert tc.post(f'/v1/support/tickets/{tid}/messages', json={'body': 'khách này hay nhầm số tài khoản', 'internal': True}, headers=h).status_code == 201
    assert tc.get(f'/v1/support/tickets/{tid}', headers=h).json()['first_response_at'] is None  # ghi chú nội bộ chưa phải trả lời khách
    assert tc.post(f'/v1/support/tickets/{tid}/messages', json={'body': 'Mình đang kiểm tra giúp bạn'}, headers=h).status_code == 201
    t = tc.get(f'/v1/support/tickets/{tid}', headers=h).json()
    assert t['status'] == 'pending' and t['sla'] == 'met' and len(t['messages']) == 3 and t['assigned_to'] == 40
    mine = tc.get(f'/v1/support/tickets/mine/{tid}', headers=bearer(tc, 'c1')).json()
    assert [m['body'] for m in mine['messages']] == ['Mình nạp mà chưa thấy', 'Mình đang kiểm tra giúp bạn']  # khách không thấy ghi chú nội bộ
    assert tc.post(f'/v1/support/tickets/mine/{tid}/messages', json={'body': 'Đã nạp từ sáng'}, headers=bearer(tc, 'c1')).status_code == 201
    assert tc.get(f'/v1/support/tickets/{tid}', headers=h).json()['status'] == 'open'  # khách trả lời thì mở lại


def test_ticket_status_rules_and_assignment(tc):
    tid = new_ticket(tc)
    h, adm = bearer(tc, 'sup1'), bearer(tc, 'admin')
    assert tc.patch(f'/v1/support/tickets/{tid}', json={'status': 'closed'}, headers=h).status_code == 200
    assert tc.patch(f'/v1/support/tickets/{tid}', json={'status': 'open'}, headers=h).status_code == 409
    assert tc.post(f'/v1/support/tickets/{tid}/messages', json={'body': 'xin chào'}, headers=h).status_code == 409
    t2 = new_ticket(tc)
    assert tc.put(f'/v1/support/tickets/{t2}/assignee', json={'user_id': 41}, headers=h).status_code == 403  # chỉ người có quyền giao mới giao cho người khác
    assert tc.put(f'/v1/support/tickets/{t2}/assignee', json={'user_id': 41}, headers=adm).status_code == 200
    assert tc.put(f'/v1/support/tickets/{t2}/assignee', json={'user_id': 6}, headers=adm).status_code == 422  # khách không nhận phiếu
    assert tc.patch(f'/v1/support/tickets/{t2}', json={'priority': 'urgent'}, headers=bearer(tc, 'sup2')).status_code == 200  # sup2 là người nhận phiếu nên được xử lý


def test_kyc_flow_with_needs_info_then_approval_updates_profile_and_emits_event(tc, world):
    c, comp = bearer(tc, 'c1'), bearer(tc, 'comp')
    docs = {'documents': [{'doc_type': 'id_card', 'file_name': 'cccd-truoc.jpg'}]}
    rid = tc.post('/v1/compliance/kyc', json=docs, headers=c).json()['id']
    assert tc.post('/v1/compliance/kyc', json=docs, headers=c).status_code == 409
    assert tc.post(f'/v1/compliance/kyc/{rid}/decision', json={'decision': 'needs_info'}, headers=comp).status_code == 422
    assert tc.post(f'/v1/compliance/kyc/{rid}/decision', json={'decision': 'needs_info', 'note': 'Ảnh mờ, gửi lại mặt sau'}, headers=comp).json()['status'] == 'needs_info'
    again = tc.post('/v1/compliance/kyc', json={'documents': [{'doc_type': 'id_card', 'file_name': 'cccd-sau.jpg'}]}, headers=c)
    assert again.json()['id'] == rid  # bổ sung vào yêu cầu cũ
    assert tc.post(f'/v1/compliance/kyc/{rid}/decision', json={'decision': 'approve'}, headers=comp).json()['status'] == 'approved'
    mine = tc.get('/v1/compliance/kyc/mine', headers=c).json()
    assert mine['kyc_status'] == 'verified' and len(mine['request']['documents']) == 2
    assert tc.post('/v1/compliance/kyc', json=docs, headers=c).status_code == 409
    assert tc.post(f'/v1/compliance/kyc/{rid}/decision', json={'decision': 'reject', 'note': 'x'}, headers=comp).status_code == 409
    with world['engine'].connect() as cn:
        assert cn.execute(text("SELECT COUNT(*) FROM outbox_events WHERE event_type = 'kyc.decided'")).scalar() == 2


def test_auditor_reads_but_cannot_decide_and_client_cannot_see_queue(tc):
    c = bearer(tc, 'c1')
    rid = tc.post('/v1/compliance/kyc', json={'documents': [{'doc_type': 'selfie', 'file_name': 'a.jpg'}]}, headers=c).json()['id']
    aud = bearer(tc, 'aud')
    assert [r['id'] for r in tc.get('/v1/compliance/kyc', headers=aud).json()] == [rid]
    assert tc.post(f'/v1/compliance/kyc/{rid}/decision', json={'decision': 'approve'}, headers=aud).status_code == 403
    assert tc.get('/v1/compliance/kyc', headers=c).status_code == 403
    assert tc.get('/v1/compliance/cases', headers=aud).status_code == 200
    assert tc.post('/v1/compliance/cases', json={'summary': 'Giao dịch bất thường'}, headers=aud).status_code == 403


def test_case_lifecycle(tc):
    comp = bearer(tc, 'comp')
    cid = tc.post('/v1/compliance/cases', json={'user_id': 6, 'kind': 'suspicious_activity', 'severity': 'high', 'summary': 'Nạp rút liên tục trong ngày'}, headers=comp).json()['id']
    assert tc.post(f'/v1/compliance/cases/{cid}/notes', json={'body': 'Đã xem lịch sử nạp rút'}, headers=comp).status_code == 201
    assert tc.patch(f'/v1/compliance/cases/{cid}', json={'status': 'closed'}, headers=comp).status_code == 422  # đóng cần kết luận
    assert tc.patch(f'/v1/compliance/cases/{cid}', json={'status': 'closed', 'resolution': 'Không có dấu hiệu vi phạm'}, headers=comp).status_code == 200
    assert tc.patch(f'/v1/compliance/cases/{cid}', json={'status': 'open'}, headers=comp).status_code == 409
    d = tc.get(f'/v1/compliance/cases/{cid}', headers=bearer(tc, 'aud')).json()
    assert d['status'] == 'closed' and len(d['notes']) == 1 and d['closed_at']


def test_kb_is_readable_by_clients_and_editable_by_support_roles(tc):
    assert tc.put('/v1/support/kb/fund-wallet', json={'title_vi': 'Nạp tiền', 'title_en': 'Funding', 'body_vi': 'Nội dung', 'body_en': 'Body'}, headers=bearer(tc, 'c1')).status_code == 403
    assert tc.put('/v1/support/kb/fund-wallet', json={'title_vi': 'Nạp tiền', 'title_en': 'Funding', 'body_vi': 'Nội dung', 'body_en': 'Body'}, headers=bearer(tc, 'sup1')).status_code == 200
    assert [a['slug'] for a in tc.get('/v1/support/kb', headers=bearer(tc, 'c1')).json()] == ['fund-wallet']
