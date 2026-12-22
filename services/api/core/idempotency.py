"""Idempotency-Key dùng chung: gắn route_class=IdempotentRoute vào APIRouter chứa các lệnh ghi tiền/đặt lệnh.
Cùng khoá + cùng nội dung => trả lại phản hồi cũ (201 thành 200 theo hợp đồng). Cùng khoá khác nội dung => 422.
Đang xử lý song song cùng khoá => 409. Chỉ lưu phản hồi 2xx; lỗi thì nhả khoá để thử lại."""
import hashlib
import json
from typing import Callable

import jwt
from fastapi import Request, Response
from fastapi.routing import APIRoute

from .errors import ApiError


class IdempotentRoute(APIRoute):
    def get_route_handler(self) -> Callable:
        inner = super().get_route_handler()

        async def handler(request: Request) -> Response:
            key = request.headers.get('idempotency-key')
            if not key or not 8 <= len(key) <= 100:
                raise ApiError(422, 'idempotency_key_required', 'Header Idempotency-Key (8 đến 100 ký tự) là bắt buộc.')
            st = request.app.state
            body = await request.body()
            # phạm vi theo người gọi (sub trong JWT, chỉ để đặt tên khoá; xác thực thật nằm ở dependency của route)
            try:
                who = jwt.decode(request.headers.get('authorization', '')[7:], options={'verify_signature': False}).get('sub', '')
            except jwt.PyJWTError:
                who = ''
            fp = hashlib.sha256(request.method.encode() + b'\0' + request.url.path.encode() + b'\0' + body).hexdigest()
            rk = f'idem:{who}:{hashlib.sha256(key.encode()).hexdigest()}'
            r, ttl = st.redis, st.cfg.idem_ttl
            if not r.set(rk, json.dumps({'fp': fp, 'state': 'processing'}), nx=True, ex=ttl):
                rec = json.loads(r.get(rk) or 'null')
                if rec is None:  # vừa hết hạn giữa hai lệnh, coi là yêu cầu mới
                    return await handler(request)
                if rec['fp'] != fp:
                    raise ApiError(422, 'idempotency_key_reuse', 'Idempotency-Key đã dùng cho nội dung khác.')
                if rec['state'] == 'processing':
                    raise ApiError(409, 'idempotency_in_progress', 'Yêu cầu cùng khoá đang xử lý.')
                return Response(rec['body'], status_code=200 if rec['status'] == 201 else rec['status'],
                                media_type=rec['ct'], headers={'Idempotent-Replayed': 'true'})
            try:
                resp = await inner(request)
            except BaseException:
                r.delete(rk)
                raise
            if 200 <= resp.status_code < 300:
                r.set(rk, json.dumps({'fp': fp, 'state': 'done', 'status': resp.status_code,
                                      'ct': resp.media_type or 'application/json', 'body': resp.body.decode()}), ex=ttl)
            else:
                r.delete(rk)
            return resp
        return handler
