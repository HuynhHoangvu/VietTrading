"""Lỗi theo mẫu Problem (RFC 7807), luôn application/problem+json."""
import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from redis.exceptions import RedisError
from sqlalchemy.exc import SQLAlchemyError
from starlette.exceptions import HTTPException as StarletteHTTPException

log = logging.getLogger('api')
TITLES = {400: 'Yêu cầu không hợp lệ', 401: 'Chưa xác thực', 403: 'Không đủ quyền', 404: 'Không tìm thấy',
          405: 'Phương thức không được phép', 409: 'Xung đột', 422: 'Dữ liệu không hợp lệ',
          429: 'Quá nhiều yêu cầu', 500: 'Lỗi máy chủ', 503: 'Dịch vụ tạm thời không khả dụng'}


class ApiError(Exception):
    def __init__(self, status: int, code: str, detail: str | None = None, headers: dict | None = None, errors: list | None = None):
        self.status, self.code, self.detail, self.headers, self.errors = status, code, detail, headers, errors


def problem(status: int, code: str, detail: str | None = None, headers: dict | None = None, errors: list | None = None) -> JSONResponse:
    body = {'type': f'/problems/{code}', 'title': TITLES.get(status, 'Lỗi'), 'status': status, 'code': code}
    if detail:
        body['detail'] = detail
    if errors:
        body['errors'] = errors
    return JSONResponse(body, status_code=status, media_type='application/problem+json', headers=headers)


def install(app: FastAPI) -> None:
    @app.exception_handler(ApiError)
    async def _api(_: Request, e: ApiError):
        return problem(e.status, e.code, e.detail, e.headers, e.errors)

    @app.exception_handler(StarletteHTTPException)
    async def _http(_: Request, e: StarletteHTTPException):
        return problem(e.status_code, {404: 'not_found', 405: 'method_not_allowed'}.get(e.status_code, 'http_error'),
                       headers=getattr(e, 'headers', None))

    @app.exception_handler(RequestValidationError)
    async def _val(_: Request, e: RequestValidationError):
        # chỉ vị trí và thông điệp, không phản chiếu giá trị đầu vào (có thể là mật khẩu)
        errs = [{'field': '.'.join(str(p) for p in x['loc'] if p != 'body'), 'message': x['msg']} for x in e.errors()]
        return problem(422, 'validation_error', errors=errs)

    @app.exception_handler(RedisError)
    @app.exception_handler(SQLAlchemyError)
    async def _dep(_: Request, e: Exception):
        log.error('phụ thuộc lỗi: %s.%s', type(e).__module__, type(e).__name__)
        return problem(503, 'dependency_unavailable')  # đóng cửa khi mất Redis/DB, không cho qua

    @app.exception_handler(Exception)
    async def _any(_: Request, e: Exception):
        log.exception('lỗi không bắt được')
        return problem(500, 'internal_error')
