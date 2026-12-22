"""Gửi thư giao dịch qua SMTP cấu hình bằng biến môi trường SMTP_HOST, SMTP_PORT (587), SMTP_USER, SMTP_PASSWORD, SMTP_FROM, SMTP_SECURITY (starttls|ssl|none).
Chưa cấu hình SMTP_HOST thì KHÔNG gửi và chỉ ghi nhật ký một dòng (không in nội dung thư vì có mã dùng một lần). Gọi qua BackgroundTasks để thời gian phản hồi không lộ email có tồn tại hay không."""
import logging
import os
import smtplib
import ssl
from email.message import EmailMessage

log = logging.getLogger('mail')


def configured() -> bool:
    return bool(os.environ.get('SMTP_HOST', '').strip())


def send(to: str, subject: str, body: str) -> bool:
    e = os.environ
    if not configured():
        log.warning('SMTP chưa cấu hình: bỏ qua thư "%s"', subject)
        return False
    msg = EmailMessage()
    msg['From'], msg['To'], msg['Subject'] = e.get('SMTP_FROM') or e.get('SMTP_USER', ''), to, subject
    msg.set_content(body)
    host, port, mode = e['SMTP_HOST'].strip(), int(e.get('SMTP_PORT') or 587), (e.get('SMTP_SECURITY') or 'starttls').lower()
    try:
        ctx = ssl.create_default_context()
        with (smtplib.SMTP_SSL(host, port, timeout=15, context=ctx) if mode == 'ssl' else smtplib.SMTP(host, port, timeout=15)) as s:
            if mode == 'starttls':
                s.starttls(context=ctx)
            if e.get('SMTP_USER'):
                s.login(e['SMTP_USER'], e.get('SMTP_PASSWORD', ''))
            s.send_message(msg)
        return True
    except Exception:  # noqa: BLE001 - lỗi gửi thư không được làm hỏng yêu cầu của người dùng
        log.exception('gửi thư lỗi tới miền %s', to.split('@')[-1])
        return False
