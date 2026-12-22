"""Chữ ký VNPay: vector cố định và đối chiếu bằng cài đặt ĐỘC LẬP viết riêng trong file này (mã hoá từng byte kiểu PHP urlencode + hmac thuần),
không dùng quote_plus của mã chính. Không cần Docker. Secret dưới đây là giả, chỉ dùng trong test.
Chưa đối chiếu với thư viện npm `vnpay` (không cài gói từ mạng ngoài)."""
import hashlib
import hmac
from datetime import datetime

from services.api.payments import vnpay

SECRET = 'unit-test-hash-secret-NOT-REAL'
PARAMS = {'vnp_Version': '2.1.0', 'vnp_Command': 'pay', 'vnp_TmnCode': 'TESTTMN1', 'vnp_Amount': '50000000', 'vnp_CreateDate': '20261222103111',
          'vnp_CurrCode': 'VND', 'vnp_IpAddr': '127.0.0.1', 'vnp_Locale': 'vn', 'vnp_OrderInfo': 'Nap tien tai khoan live abc~1', 'vnp_OrderType': 'other',
          'vnp_ReturnUrl': 'http://localhost:3000/wallet/payment-result?x=1&y=2', 'vnp_ExpireDate': '20261222104611',
          'vnp_TxnRef': '0123456789abcdef0123456789abcdef'}
HASH_DATA = ('vnp_Amount=50000000&vnp_Command=pay&vnp_CreateDate=20261222103111&vnp_CurrCode=VND&vnp_ExpireDate=20261222104611&vnp_IpAddr=127.0.0.1'
             '&vnp_Locale=vn&vnp_OrderInfo=Nap+tien+tai+khoan+live+abc%7E1&vnp_OrderType=other'
             '&vnp_ReturnUrl=http%3A%2F%2Flocalhost%3A3000%2Fwallet%2Fpayment-result%3Fx%3D1%26y%3D2&vnp_TmnCode=TESTTMN1'
             '&vnp_TxnRef=0123456789abcdef0123456789abcdef&vnp_Version=2.1.0')
EXPECT = ('ab4c137c616164de116e860e9b2c62a3306fa16bb86b2037f29041ce33ea55e6ab9004a65ef8d8c0b98c3e8ce272f5aa'
          '13331b7dd87f4c0410f9ecbdd396f2c6')


def php_urlencode(s) -> str:
    out = []
    for b in str(s).encode('utf-8'):
        c = chr(b)
        out.append(c if (c.isascii() and c.isalnum()) or c in '-_.' else '+' if c == ' ' else '%%%02X' % b)
    return ''.join(out)


def ref_sign(secret, params):
    data = '&'.join(f'{php_urlencode(k)}={php_urlencode(params[k])}' for k in sorted(params) if k.startswith('vnp_') and k not in ('vnp_SecureHash', 'vnp_SecureHashType'))
    return hmac.new(secret.encode(), data.encode(), hashlib.sha512).hexdigest()


def test_fixed_vector():
    assert vnpay.hash_data(PARAMS) == HASH_DATA
    assert vnpay.sign(SECRET, PARAMS) == EXPECT


def test_matches_independent_implementation_on_awkward_values():
    for extra in ({}, {'vnp_OrderInfo': 'Thanh toán đơn #1 & 2 *~ +%'}, {'vnp_OrderInfo': 'a b  c'}, {'vnp_ReturnUrl': 'https://x.vn/a?b=c d&e=ü'}):
        p = {**PARAMS, **extra}
        assert vnpay.sign(SECRET, p) == ref_sign(SECRET, p)


def test_secure_hash_fields_are_excluded_and_non_vnp_ignored():
    p = {**PARAMS, 'vnp_SecureHash': 'x', 'vnp_SecureHashType': 'HmacSHA512', 'utm_source': 'zzz'}
    assert vnpay.sign(SECRET, p) == EXPECT


def test_verify_accepts_good_and_rejects_tampered():
    good = {**PARAMS, 'vnp_SecureHash': EXPECT}
    assert vnpay.verify(SECRET, good) and vnpay.verify(SECRET, {**good, 'vnp_SecureHash': EXPECT.upper()})
    assert not vnpay.verify(SECRET, {**good, 'vnp_Amount': '50000001'})           # đổi số tiền sau khi ký
    assert not vnpay.verify(SECRET, {**good, 'vnp_SecureHash': EXPECT[:-1] + '0'})  # sửa 1 ký tự chữ ký
    assert not vnpay.verify('other-secret-NOT-REAL', good)
    assert not vnpay.verify(SECRET, PARAMS) and not vnpay.verify(SECRET, {}) and not vnpay.verify('', good)


def test_verify_accepts_java_style_signature_that_skips_empty_values():
    p = {**PARAMS, 'vnp_BankTranNo': ''}
    java = {**p, 'vnp_SecureHash': ref_sign(SECRET, PARAMS)}   # ký khi bỏ giá trị rỗng
    php = {**p, 'vnp_SecureHash': ref_sign(SECRET, p)}        # ký khi giữ giá trị rỗng
    assert vnpay.verify(SECRET, java) and vnpay.verify(SECRET, php)


def test_build_url_and_timezone():
    url = vnpay.build_url('https://pay.example/vpcpay.html', SECRET, PARAMS)
    assert url == f'https://pay.example/vpcpay.html?{HASH_DATA}&vnp_SecureHash={EXPECT}'
    assert SECRET not in url
    assert vnpay.vn_time(datetime(2026, 12, 22, 3, 31, 11)) == '20261222103111'  # UTC 03:31 = GMT+7 10:31
    assert vnpay.vn_time(datetime(2026, 12, 31, 20, 0, 0)) == '20270101030000'
