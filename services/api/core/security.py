"""Argon2id, JWT truy cập ngắn hạn, refresh token đục xoay vòng lưu Redis."""
import hashlib
import secrets
import time
import uuid

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError

from .errors import ApiError

_ph = PasswordHasher()  # mặc định là Argon2id
DUMMY_HASH = _ph.hash('dummy-password-for-timing')


def hash_password(pw: str) -> str:
    return _ph.hash(pw)


def verify_password(h: str, pw: str) -> bool:
    try:
        return _ph.verify(h, pw)
    except (VerificationError, InvalidHashError):
        return False


def _h(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def make_access(cfg, uid: int, role: str, sid: str) -> tuple[str, str, int]:
    now = int(time.time())
    jti = uuid.uuid4().hex
    tok = jwt.encode({'sub': str(uid), 'role': role, 'jti': jti, 'sid': sid, 'iat': now, 'exp': now + cfg.access_ttl},
                     cfg.jwt_secret, algorithm='HS256')
    return tok, jti, now + cfg.access_ttl


def decode_access(cfg, token: str) -> dict:
    try:
        return jwt.decode(token, cfg.jwt_secret, algorithms=['HS256'], options={'require': ['exp', 'sub', 'jti', 'sid']})
    except jwt.ExpiredSignatureError:
        raise ApiError(401, 'token_expired', headers={'WWW-Authenticate': 'Bearer'})
    except jwt.PyJWTError:
        raise ApiError(401, 'invalid_token', headers={'WWW-Authenticate': 'Bearer'})


def issue_pair(cfg, r, uid: int, role: str, sid: str | None = None) -> dict:
    """Cấp cặp token. sid là mã 'họ' token (một phiên đăng nhập); refresh cũ bị đánh dấu đã dùng khi xoay."""
    sid = sid or uuid.uuid4().hex
    refresh = secrets.token_urlsafe(48)
    p = r.pipeline()
    p.set(f'fam:{sid}', str(uid), ex=cfg.refresh_ttl)  # họ còn sống = phiên còn hiệu lực
    p.sadd(f'us:{uid}', sid)  # chỉ mục phiên theo người dùng (để đăng xuất các thiết bị khác)
    p.expire(f'us:{uid}', cfg.refresh_ttl)
    p.set(f'rt:{_h(refresh)}', f'{uid}:{sid}', ex=cfg.refresh_ttl)
    p.execute()
    access, _, _ = make_access(cfg, uid, role, sid)
    return {'access_token': access, 'refresh_token': refresh, 'token_type': 'Bearer', 'expires_in': cfg.access_ttl}


def consume_refresh(cfg, r, token: str) -> tuple[int, str]:
    """Dùng một lần: lấy và xoá nguyên tử. Dùng lại token đã xoay => thu hồi cả họ. Trả (uid, sid)."""
    hh = _h(token)
    val = r.getdel(f'rt:{hh}')
    if val is None:
        fam = r.get(f'used:{hh}')
        if fam:
            revoke_family(r, fam)
            raise ApiError(401, 'refresh_reuse_detected', 'Phiên đã bị thu hồi.')
        raise ApiError(401, 'invalid_refresh_token')
    uid, sid = val.split(':')
    if not r.exists(f'fam:{sid}'):
        raise ApiError(401, 'invalid_refresh_token')
    r.set(f'used:{hh}', sid, ex=cfg.refresh_ttl)
    return int(uid), sid


def revoke_family(r, sid: str) -> None:
    r.delete(f'fam:{sid}')


def revoke_other_sessions(r, uid: int, keep_sid: str) -> int:
    """Thu hồi mọi phiên của người dùng trừ phiên hiện tại. Trả số phiên còn sống đã bị thu hồi."""
    n = 0
    for sid in r.smembers(f'us:{uid}'):
        if sid != keep_sid:
            n += r.delete(f'fam:{sid}')
            r.srem(f'us:{uid}', sid)
    return n


def revoke_jti(r, jti: str, exp: int) -> None:
    ttl = exp - int(time.time())
    if ttl > 0:
        r.set(f'deny:{jti}', '1', ex=ttl)
