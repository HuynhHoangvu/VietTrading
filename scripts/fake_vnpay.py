"""Cổng VNPay GIẢ cho test và thử cục bộ: ký IPN/return bằng hash secret THỬ NGHIỆM rồi gửi vào API. Không phải VNPay, không gọi mạng ngoài
(chỉ chấp nhận địa chỉ API là loopback, trừ khi --allow-host). Bí mật lấy từ biến VNPAY_HASH_SECRET, KHÔNG dùng khoá thật.

  python scripts/fake_vnpay.py pay --url "<payment_url trả từ /payments/vnpay/create>" [--code 24] [--return]
  python scripts/fake_vnpay.py ipn --txn-ref <mã> --amount-vnd 500000 [--code 00] [--status 00] [--tamper-amount N]
Biến: VNPAY_HASH_SECRET (bắt buộc), VNPAY_TMN_CODE (cho lệnh ipn), API_BASE (mặc định http://127.0.0.1:8000)."""
import argparse
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from services.api.payments import vnpay  # noqa: E402

LOOPBACK = ('127.0.0.1', 'localhost', '::1')


def ipn_params(secret: str, tmn: str, txn_ref: str, amount_vnd: int, code: str = '00', status: str = '00', txn_no: str = '14000001') -> dict:
    """Tham số IPN/return như VNPay gửi (vnp_Amount = đồng x 100), đã ký."""
    p = {'vnp_TmnCode': tmn, 'vnp_Amount': str(int(amount_vnd) * 100), 'vnp_BankCode': 'NCB', 'vnp_BankTranNo': 'VNP' + txn_no,
         'vnp_CardType': 'ATM', 'vnp_OrderInfo': 'Nap tien tai khoan live ' + txn_ref, 'vnp_PayDate': datetime.now().strftime('%Y%m%d%H%M%S'),
         'vnp_ResponseCode': code, 'vnp_TransactionNo': txn_no, 'vnp_TransactionStatus': status, 'vnp_TxnRef': txn_ref}
    p['vnp_SecureHash'] = vnpay.sign(secret, p)
    return p


def send(base: str, path: str, params: dict, allow_host: bool = False) -> dict:
    host = urllib.parse.urlsplit(base).hostname
    if host not in LOOPBACK and not allow_host:
        raise SystemExit(f'Từ chối gửi tới {host}: cổng giả chỉ gọi loopback (dùng --allow-host nếu là mạng nội bộ của bạn).')
    url = f'{base.rstrip("/")}{path}?{urllib.parse.urlencode(params)}'
    try:
        with urllib.request.urlopen(url, timeout=10) as r:  # noqa: S310 (đã chặn host ở trên)
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        return {'http_status': e.code, 'body': e.read().decode()[:500]}


def parse_pay_url(url: str, secret: str) -> dict:
    q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(url).query, keep_blank_values=True))
    if not vnpay.verify(secret, q):
        raise SystemExit('payment_url có chữ ký KHÔNG hợp lệ với VNPAY_HASH_SECRET đang dùng.')
    return q


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('cmd', choices=['pay', 'ipn'])
    ap.add_argument('--url'), ap.add_argument('--txn-ref'), ap.add_argument('--amount-vnd', type=int)
    ap.add_argument('--code', default='00'), ap.add_argument('--status'), ap.add_argument('--return', dest='ret', action='store_true')
    ap.add_argument('--tamper-amount', type=int, help='gửi số tiền khác số đã ký (để thử phát hiện giả mạo)')
    ap.add_argument('--allow-host', action='store_true')
    a = ap.parse_args(argv)
    secret = os.environ.get('VNPAY_HASH_SECRET')
    if not secret:
        raise SystemExit('Thiếu VNPAY_HASH_SECRET (đặt secret THỬ NGHIỆM trùng với API đang chạy).')
    base = os.environ.get('API_BASE', 'http://127.0.0.1:8000')
    if a.cmd == 'pay':
        q = parse_pay_url(a.url or '', secret)
        ref, vnd, tmn = q['vnp_TxnRef'], int(q['vnp_Amount']) // 100, q['vnp_TmnCode']
    else:
        ref, vnd, tmn = a.txn_ref, a.amount_vnd, os.environ.get('VNPAY_TMN_CODE', '')
    p = ipn_params(secret, tmn, ref, vnd, a.code, a.status or a.code)
    if a.tamper_amount is not None:  # đổi số tiền SAU khi ký
        p['vnp_Amount'] = str(a.tamper_amount * 100)
    print('IPN :', json.dumps(send(base, '/v1/payments/vnpay/ipn', p, a.allow_host), ensure_ascii=False))
    if a.ret:
        print('RETURN:', json.dumps(send(base, '/v1/payments/vnpay/return', p, a.allow_host), ensure_ascii=False))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
