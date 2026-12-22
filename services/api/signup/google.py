"""Đăng nhập Google bằng OAuth 2.0 mã uỷ quyền + PKCE (OpenID Connect). Bí mật chỉ qua biến môi trường GOOGLE_CLIENT_ID,
GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI. Không có hai biến đầu thì tính năng tắt (503 google_disabled), nút Google bị ẩn."""
import base64
import hashlib
import json
import os
import secrets
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass

AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
TOKEN_URL = 'https://oauth2.googleapis.com/token'
ISSUERS = ('https://accounts.google.com', 'accounts.google.com')
DEFAULT_REDIRECT = 'http://localhost:3000/api/session/google/callback'
STATE_TTL = 600


@dataclass(frozen=True)
class GoogleConfig:
    client_id: str
    client_secret: str
    redirect_uri: str

    def __repr__(self) -> str:  # không để bí mật lọt vào log
        return f'GoogleConfig(client_id={self.client_id!r}, redirect_uri={self.redirect_uri!r})'

    @classmethod
    def from_env(cls, e=None) -> 'GoogleConfig | None':
        e = os.environ if e is None else e
        cid, sec = (e.get('GOOGLE_CLIENT_ID') or '').strip(), (e.get('GOOGLE_CLIENT_SECRET') or '').strip()
        if not cid or not sec:
            return None
        return cls(cid, sec, (e.get('GOOGLE_REDIRECT_URI') or '').strip() or DEFAULT_REDIRECT)


def b64url(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b'=').decode()


def new_flow(cfg: GoogleConfig) -> tuple[str, dict]:
    """Trả (địa chỉ uỷ quyền, dữ liệu cần nhớ phía máy chủ theo state)."""
    state, nonce, verifier = secrets.token_urlsafe(32), secrets.token_urlsafe(32), secrets.token_urlsafe(48)
    q = {'client_id': cfg.client_id, 'redirect_uri': cfg.redirect_uri, 'response_type': 'code', 'scope': 'openid email profile',
         'state': state, 'nonce': nonce, 'code_challenge': b64url(hashlib.sha256(verifier.encode()).digest()),
         'code_challenge_method': 'S256', 'prompt': 'select_account'}
    return f'{AUTH_URL}?{urllib.parse.urlencode(q)}', {'state': state, 'nonce': nonce, 'verifier': verifier}


def token_post(url: str, data: dict) -> dict:
    """Gọi điểm cuối token của Google. Tách hàm để test thay bằng bản giả (không gọi mạng)."""
    req = urllib.request.Request(url, data=urllib.parse.urlencode(data).encode(), method='POST',
                                 headers={'content-type': 'application/x-www-form-urlencoded', 'accept': 'application/json'})
    with urllib.request.urlopen(req, timeout=10) as r:  # noqa: S310 (url cố định HTTPS)
        return json.loads(r.read())


class OAuthError(Exception):
    pass


def claims_of(id_token: str) -> dict:
    try:
        return json.loads(base64.urlsafe_b64decode(id_token.split('.')[1] + '=' * (-len(id_token.split('.')[1]) % 4)))
    except Exception as e:  # noqa: BLE001
        raise OAuthError('id_token không đọc được') from e


def verify(claims: dict, cfg: GoogleConfig, nonce: str, now: float | None = None) -> dict:
    """Kiểm các claim bắt buộc của OIDC. Chữ ký không kiểm lại vì id_token nhận TRỰC TIẾP từ điểm cuối token qua TLS cùng client_secret
    (OpenID Connect Core 3.1.3.7 cho phép thay bằng xác thực TLS); nếu sau này nhận id_token từ nơi khác thì phải kiểm chữ ký bằng JWKS."""
    now = time.time() if now is None else now
    if claims.get('iss') not in ISSUERS:
        raise OAuthError('iss sai')
    aud = claims.get('aud')
    if cfg.client_id not in (aud if isinstance(aud, list) else [aud]):
        raise OAuthError('aud sai')
    if not isinstance(claims.get('exp'), (int, float)) or claims['exp'] <= now:
        raise OAuthError('id_token hết hạn')
    if not secrets.compare_digest(str(claims.get('nonce') or ''), nonce):
        raise OAuthError('nonce sai')
    if not claims.get('sub') or not claims.get('email'):
        raise OAuthError('thiếu sub hoặc email')
    if claims.get('email_verified') is not True:  # Google gửi bool; chuỗi "true" cũng không chấp nhận
        raise OAuthError('email Google chưa xác minh')
    return {'sub': str(claims['sub']), 'email': str(claims['email']).strip().lower(), 'name': str(claims.get('name') or '').strip()}
