"""TOTP (RFC 6238, SHA-1, 6 chữ số, bước 30 giây) bằng thư viện chuẩn, bí mật mã hoá Fernet bằng khoá suy từ JWT_SECRET,
mã khôi phục băm, thử thách đăng nhập hai bước trong Redis."""
import base64
import hashlib
import hmac
import secrets
import struct
import time
import urllib.parse

from cryptography.fernet import Fernet
from sqlalchemy import text

STEP, DIGITS, WINDOW = 30, 6, 1
CHALLENGE_TTL, CHALLENGE_TRIES = 300, 5


def new_secret() -> str:
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip('=')


def code_at(secret: str, step: int) -> str:
    key = base64.b32decode(secret + '=' * (-len(secret) % 8))
    d = hmac.new(key, struct.pack('>Q', step), hashlib.sha1).digest()
    o = d[-1] & 0x0F
    return str((struct.unpack('>I', d[o:o + 4])[0] & 0x7FFFFFFF) % 10 ** DIGITS).zfill(DIGITS)


def match_step(secret: str, code: str, now: float | None = None) -> int | None:
    """Bước thời gian khớp mã (cho phép lệch ±1 bước), None nếu không khớp."""
    if not (len(code) == DIGITS and code.isdigit()):
        return None
    cur = int((now if now is not None else time.time()) // STEP)
    for s in range(cur - WINDOW, cur + WINDOW + 1):
        if hmac.compare_digest(code_at(secret, s), code):
            return s
    return None


def otpauth_url(secret: str, email: str, issuer: str = 'VietTrading') -> str:
    return f'otpauth://totp/{urllib.parse.quote(issuer)}:{urllib.parse.quote(email)}?secret={secret}&issuer={urllib.parse.quote(issuer)}&digits={DIGITS}&period={STEP}'


def _f(cfg) -> Fernet:
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256((cfg.jwt_secret + ':totp').encode()).digest()))


def seal(cfg, secret: str) -> str:
    return _f(cfg).encrypt(secret.encode()).decode()


def unseal(cfg, blob: str) -> str:
    return _f(cfg).decrypt(blob.encode()).decode()


def new_recovery_codes(n: int = 8) -> list[str]:
    return [f'{secrets.token_hex(2)}-{secrets.token_hex(2)}' for _ in range(n)]


def rec_hash(code: str) -> str:
    return hashlib.sha256(code.strip().lower().encode()).hexdigest()


def mfa_enabled(db, uid: int) -> bool:
    return db.execute(text('SELECT 1 FROM user_totp WHERE user_id = :u AND enabled_at IS NOT NULL'), {'u': uid}).first() is not None


def check_second_factor(db, cfg, uid: int, code: str) -> bool:
    """Mã TOTP (mỗi bước chỉ dùng một lần) hoặc một mã khôi phục (dùng xong bị xoá). Tự commit khi dùng được."""
    import json
    row = db.execute(text('SELECT secret_enc, last_step, recovery_hashes FROM user_totp WHERE user_id = :u AND enabled_at IS NOT NULL FOR UPDATE'), {'u': uid}).mappings().first()
    if not row:
        return False
    code = code.strip()
    step = match_step(unseal(cfg, row['secret_enc']), code)
    if step is not None:
        if step <= int(row['last_step']):
            db.rollback()
            return False
        db.execute(text('UPDATE user_totp SET last_step = :s WHERE user_id = :u'), {'s': step, 'u': uid})
        db.commit()
        return True
    hashes = row['recovery_hashes'] if isinstance(row['recovery_hashes'], list) else json.loads(row['recovery_hashes'] or '[]')
    h = rec_hash(code)
    if h in hashes:
        hashes.remove(h)
        db.execute(text('UPDATE user_totp SET recovery_hashes = :r WHERE user_id = :u'), {'r': json.dumps(hashes), 'u': uid})
        db.commit()
        return True
    db.rollback()
    return False


def start_challenge(r, uid: int) -> str:
    tok = secrets.token_urlsafe(32)
    r.set(f'mfa:{hashlib.sha256(tok.encode()).hexdigest()}', str(uid), ex=CHALLENGE_TTL)
    return tok


def take_challenge(r, tok: str, consume: bool) -> int | None:
    """Đọc thử thách; sai quá CHALLENGE_TRIES lần thì huỷ. consume=True (đã đúng mã) thì xoá luôn."""
    k = hashlib.sha256(tok.encode()).hexdigest()
    uid = r.get(f'mfa:{k}')
    if uid is None:
        return None
    if consume:
        r.delete(f'mfa:{k}', f'mfa_try:{k}')
    return int(uid)


def challenge_failed(r, tok: str) -> None:
    k = hashlib.sha256(tok.encode()).hexdigest()
    if r.incr(f'mfa_try:{k}') >= CHALLENGE_TRIES:
        r.delete(f'mfa:{k}', f'mfa_try:{k}')
    else:
        r.expire(f'mfa_try:{k}', CHALLENGE_TTL)
