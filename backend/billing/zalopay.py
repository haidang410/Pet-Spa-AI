"""Tích hợp cổng thanh toán ZaloPay API v2 (Sandbox/Production) cho Booking và Invoice."""

import hashlib
import hmac
import json
import logging
import time
import urllib.error
import urllib.request

from django.conf import settings
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework.exceptions import APIException, ValidationError

from accounts.errors import Conflict
from scheduling.models import Booking, BookingStatus

from .models import Invoice, PaymentTransaction
from .services import create_invoice, pay

logger = logging.getLogger(__name__)


class ZaloPayGatewayError(APIException):
    status_code = 502
    default_detail = 'Không thể kết nối cổng thanh toán ZaloPay.'
    default_code = 'zalopay_gateway_error'


def _hmac_sha256(key: str, data: str) -> str:
    return hmac.new(key.encode('utf-8'), data.encode('utf-8'), hashlib.sha256).hexdigest()


def _build_app_trans_id(tag: str) -> str:
    """Sinh mã giao dịch chuẩn ZaloPay yymmdd_xxx (múi giờ Việt Nam GMT+7, <= 40 ký tự)."""
    local_now = timezone.localtime()
    ts_ms = int(time.time() * 1000)
    return f'{local_now:%y%m%d}_{tag}_{ts_ms}'[:40]


def _post_json(url: str, payload: dict) -> dict:
    body = json.dumps(payload, ensure_ascii=False).encode('utf-8')
    req = urllib.request.Request(
        url,
        data=body,
        headers={'Content-Type': 'application/json'},
        method='POST',
    )
    try:
        with urllib.request.urlopen(req, timeout=settings.ZALOPAY_TIMEOUT) as resp:
            return json.loads(resp.read().decode('utf-8'))
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode('utf-8', errors='ignore')
        logger.warning('ZaloPay HTTP %s at %s: %s', exc.code, url, raw)
        raise ZaloPayGatewayError(f'ZaloPay trả lỗi HTTP {exc.code}.')
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
        logger.warning('ZaloPay connection error at %s: %s', url, exc)
        raise ZaloPayGatewayError('Không thể kết nối máy chủ ZaloPay Sandbox. Vui lòng thử lại.')


def _create_order(
    *,
    tag: str,
    amount_decimal,
    user,
    description: str,
    items_payload: list,
    redirect_path: str,
    booking=None,
    invoice=None,
) -> PaymentTransaction:
    amount = int(amount_decimal or 0)
    if amount <= 0:
        raise ValidationError({'amount': 'Số tiền thanh toán ZaloPay phải lớn hơn 0đ.'})

    app_id = int(settings.ZALOPAY_APP_ID)
    app_trans_id = _build_app_trans_id(tag)
    app_time = int(time.time() * 1000)
    app_user = f'user_{user.pk}' if (user and getattr(user, 'pk', None)) else 'petspa_guest'

    redirect_base = (settings.ZALOPAY_REDIRECT_BASE or '').rstrip('/')
    embed_obj = {}
    if redirect_base:
        embed_obj['redirecturl'] = f'{redirect_base}{redirect_path}'
    if booking:
        embed_obj['booking_id'] = booking.pk
    if invoice:
        embed_obj['invoice_id'] = invoice.pk

    embed_data = json.dumps(embed_obj, separators=(',', ':'), ensure_ascii=False)
    item_json = json.dumps(items_payload, separators=(',', ':'), ensure_ascii=False)

    mac_input = f'{app_id}|{app_trans_id}|{app_user}|{amount}|{app_time}|{embed_data}|{item_json}'
    mac = _hmac_sha256(settings.ZALOPAY_KEY1, mac_input)

    payload = {
        'app_id': app_id,
        'app_user': app_user,
        'app_time': app_time,
        'amount': amount,
        'app_trans_id': app_trans_id,
        'embed_data': embed_data,
        'item': item_json,
        'description': description[:256],
        'bank_code': '',
        'expire_duration_seconds': settings.ZALOPAY_ORDER_TTL_SECONDS,
        'mac': mac,
    }
    if settings.ZALOPAY_CALLBACK_URL:
        payload['callback_url'] = settings.ZALOPAY_CALLBACK_URL

    resp = _post_json(f'{settings.ZALOPAY_ENDPOINT}/create', payload)
    rc = resp.get('return_code')

    tx = PaymentTransaction.objects.create(
        booking=booking,
        invoice=invoice,
        provider='zalopay',
        app_trans_id=app_trans_id,
        amount=amount,
        order_url=resp.get('order_url', '') or '',
        qr_code=resp.get('qr_code', '') or '',
        status=PaymentTransaction.Status.PENDING if rc == 1 else PaymentTransaction.Status.FAILED,
        created_by=user if (user and getattr(user, 'is_authenticated', False)) else None,
        raw_create_response=resp,
    )

    if rc != 1:
        detail = resp.get('sub_return_message') or resp.get('return_message') or f'ZaloPay từ chối tạo đơn (mã {rc}).'
        raise ZaloPayGatewayError(detail)

    return tx


def create_for_booking(booking: Booking, user) -> PaymentTransaction:
    """Khởi tạo đơn ZaloPay (QR + Gateway) từ bước đặt lịch hoặc chi tiết lịch hẹn."""
    if booking.status == BookingStatus.CANCELLED:
        raise Conflict('invalid_booking_state', 'Không thể thanh toán cho lịch hẹn đã hủy.')

    existing_invoice = getattr(booking, 'invoice', None)
    if existing_invoice:
        if existing_invoice.status == Invoice.Status.PAID:
            raise Conflict('already_paid', 'Lịch hẹn này đã được thanh toán.')
        if existing_invoice.status == Invoice.Status.VOID:
            raise Conflict('invalid_invoice_state', 'Hóa đơn của lịch hẹn này đã bị hủy.')
        return create_for_invoice(existing_invoice, user)

    items_payload = [
        {
            'itemid': str(it.service_id),
            'itemname': it.service.name,
            'itemprice': int(it.unit_price or 0),
            'itemquantity': 1,
        }
        for it in booking.items.select_related('service')
    ]
    pet_name = getattr(booking.pet, 'name', f'#{booking.pet_id}')
    desc = f'Pet Spa AI - Thanh toan lich hen #{booking.pk} ({pet_name})'
    return _create_order(
        tag=f'B{booking.pk}',
        amount_decimal=booking.total_price,
        user=user,
        description=desc,
        items_payload=items_payload,
        redirect_path=f'/app/lich-hen?zp_return=1&booking_id={booking.pk}',
        booking=booking,
        invoice=None,
    )


def create_for_invoice(invoice: Invoice, user) -> PaymentTransaction:
    """Khởi tạo đơn ZaloPay (QR + Gateway) cho hóa đơn chưa thu tiền."""
    if invoice.status != Invoice.Status.UNPAID:
        raise Conflict('invalid_invoice_state', 'Chỉ tạo thanh toán ZaloPay cho hóa đơn chưa thu.')

    items_payload = [
        {
            'itemid': str(ln.pk),
            'itemname': ln.description,
            'itemprice': int(ln.unit_price or 0),
            'itemquantity': int(ln.quantity or 1),
        }
        for ln in invoice.lines.all()
    ]
    desc = f'Pet Spa AI - Thanh toan hoa don {invoice.invoice_no}'
    return _create_order(
        tag=f'I{invoice.pk}',
        amount_decimal=invoice.total,
        user=user,
        description=desc,
        items_payload=items_payload,
        redirect_path=f'/app/hoa-don?zp_return=1&invoice_id={invoice.pk}',
        booking=invoice.booking if invoice.booking_id else None,
        invoice=invoice,
    )


@transaction.atomic
def _finalize_paid_transaction(tx: PaymentTransaction, zp_trans_id: str = '', raw_data=None) -> Invoice:
    """Chốt giao dịch thành công (idempotent): tạo hóa đơn trả trước nếu chưa có và đánh dấu PAID."""
    tx = PaymentTransaction.objects.select_for_update().get(pk=tx.pk)

    if tx.invoice_id:
        invoice = Invoice.objects.select_for_update().get(pk=tx.invoice_id)
    elif tx.booking_id:
        booking = Booking.objects.select_for_update().get(pk=tx.booking_id)
        if hasattr(booking, 'invoice'):
            invoice = Invoice.objects.select_for_update().get(pk=booking.invoice.pk)
        else:
            invoice = create_invoice(booking, mark_completed=False, notify_created=False)
    else:
        raise Conflict('missing_target', 'Giao dịch không gắn với lịch hẹn hoặc hóa đơn nào.')

    tx.invoice = invoice
    tx.status = PaymentTransaction.Status.PAID
    if zp_trans_id:
        tx.zp_trans_id = str(zp_trans_id)
    if not tx.paid_at:
        tx.paid_at = timezone.now()
    if raw_data is not None:
        tx.raw_callback_data = raw_data
    tx.save()

    if invoice.status == Invoice.Status.UNPAID:
        receiver = tx.created_by
        if not receiver and invoice.booking_id and invoice.booking.client_id:
            receiver = invoice.booking.client.user
        invoice = pay(invoice, receiver, Invoice.Method.ZALOPAY)

    sibling_filter = Q(invoice=invoice)
    if tx.booking_id:
        sibling_filter = sibling_filter | Q(booking_id=tx.booking_id)
    PaymentTransaction.objects.filter(
        sibling_filter,
        provider='zalopay',
        status=PaymentTransaction.Status.PENDING,
    ).exclude(pk=tx.pk).update(status=PaymentTransaction.Status.EXPIRED)

    return invoice


def process_callback(payload: dict) -> dict:
    """Xác thực chữ ký MAC (key2) và xử lý IPN callback từ ZaloPay."""
    data_str = payload.get('data')
    req_mac = payload.get('mac')
    if not isinstance(data_str, str) or not isinstance(req_mac, str):
        return {'return_code': -1, 'return_message': 'invalid payload'}

    expected_mac = _hmac_sha256(settings.ZALOPAY_KEY2, data_str)
    if not hmac.compare_digest(expected_mac, req_mac):
        return {'return_code': -1, 'return_message': 'mac not equal'}

    try:
        data_json = json.loads(data_str)
    except json.JSONDecodeError:
        return {'return_code': -1, 'return_message': 'invalid json data'}

    app_trans_id = data_json.get('app_trans_id')
    tx = PaymentTransaction.objects.filter(app_trans_id=app_trans_id).first() if app_trans_id else None
    if not tx:
        return {'return_code': 2, 'return_message': 'transaction not found'}

    _finalize_paid_transaction(tx, zp_trans_id=str(data_json.get('zp_trans_id') or ''), raw_data=data_json)
    return {'return_code': 1, 'return_message': 'Success'}


def query_transaction(tx: PaymentTransaction) -> dict:
    """Chủ động gọi ZaloPay /v2/query kiểm tra trạng thái đơn hàng (dùng cho localhost/polling)."""
    if tx.status == PaymentTransaction.Status.PAID and tx.invoice_id and tx.invoice.status == Invoice.Status.PAID:
        return {
            'paid': True,
            'failed': False,
            'expired': False,
            'status': tx.status,
            'return_code': 1,
            'sub_return_code': 1,
            'return_message': 'Giao dịch đã thanh toán thành công.',
            'transaction': tx,
            'invoice': tx.invoice,
        }

    app_id = int(settings.ZALOPAY_APP_ID)
    mac_input = f'{app_id}|{tx.app_trans_id}|{settings.ZALOPAY_KEY1}'
    mac = _hmac_sha256(settings.ZALOPAY_KEY1, mac_input)
    resp = _post_json(
        f'{settings.ZALOPAY_ENDPOINT}/query',
        {'app_id': app_id, 'app_trans_id': tx.app_trans_id, 'mac': mac},
    )
    rc = resp.get('return_code')
    sub_rc = resp.get('sub_return_code')
    msg = resp.get('sub_return_message') or resp.get('return_message') or ''

    if rc == 1:
        invoice = _finalize_paid_transaction(
            tx,
            zp_trans_id=str(resp.get('zp_trans_id') or ''),
            raw_data=resp,
        )
        tx.refresh_from_db()
        return {
            'paid': True,
            'failed': False,
            'expired': False,
            'status': tx.status,
            'return_code': rc,
            'sub_return_code': sub_rc,
            'return_message': msg or 'Giao dịch thành công.',
            'transaction': tx,
            'invoice': invoice,
        }

    if rc == 3 and tx.status != PaymentTransaction.Status.PAID:
        age_seconds = (timezone.now() - tx.created_at).total_seconds()
        if age_seconds >= settings.ZALOPAY_ORDER_TTL_SECONDS:
            tx.status = PaymentTransaction.Status.EXPIRED
            tx.raw_callback_data = resp
            tx.save(update_fields=['status', 'raw_callback_data', 'updated_at'])
            return {
                'paid': False,
                'failed': False,
                'expired': True,
                'status': tx.status,
                'return_code': rc,
                'sub_return_code': sub_rc,
                'return_message': 'Mã QR ZaloPay đã hết hạn (quá 15 phút). Vui lòng tạo lại mã QR mới.',
                'transaction': tx,
                'invoice': tx.invoice,
            }

    if rc == 2 and tx.status != PaymentTransaction.Status.PAID:
        tx.status = PaymentTransaction.Status.FAILED
        tx.raw_callback_data = resp
        tx.save(update_fields=['status', 'raw_callback_data', 'updated_at'])
        if sub_rc == -217:
            msg = (
                'Thẻ/ngân hàng trên Sandbox từ chối giao dịch (mã -217). '
                'Khi quét QR bằng app ZaloPay Test, hãy đổi nguồn tiền sang «Số dư Ví ZaloPay» '
                '(nạp tiền test vào ví từ trang ZaloPay Docs, phí 0đ) thay cho thẻ Visa liên kết, '
                'hoặc bấm «Mở trang thanh toán ZaloPay» trên web. Vui lòng tạo lại mã QR mới trước khi thử lại.'
            )
        else:
            msg = msg or 'Giao dịch thất bại trên ZaloPay. Vui lòng tạo lại mã QR mới để thử lại.'
    else:
        tx.raw_callback_data = resp
        tx.save(update_fields=['raw_callback_data', 'updated_at'])

    return {
        'paid': False,
        'failed': tx.status == PaymentTransaction.Status.FAILED,
        'expired': tx.status == PaymentTransaction.Status.EXPIRED,
        'status': tx.status,
        'return_code': rc,
        'sub_return_code': sub_rc,
        'return_message': msg,
        'transaction': tx,
        'invoice': tx.invoice,
    }


def _query_queryset_transactions(qs, app_trans_id: str | None, empty_msg: str) -> dict:
    """Truy vấn theo app_trans_id cụ thể, hoặc kiểm tra giao dịch mới nhất / các đơn pending gần nhất."""
    if app_trans_id:
        tx = qs.filter(app_trans_id=app_trans_id).first()
        if not tx:
            raise ValidationError({'app_trans_id': empty_msg})
        return query_transaction(tx)

    tx = qs.order_by('-created_at', '-id').first()
    if not tx:
        raise ValidationError({'app_trans_id': empty_msg})

    res = query_transaction(tx)
    if res.get('paid'):
        return res

    # Nếu người dùng mở nhiều QR/tab trước khi thanh toán tab cũ, thử đối soát thêm tối đa 2 đơn pending gần nhất.
    for older_tx in qs.filter(status=PaymentTransaction.Status.PENDING).exclude(pk=tx.pk).order_by('-created_at', '-id')[:2]:
        older_res = query_transaction(older_tx)
        if older_res.get('paid'):
            return older_res
    return res


def query_for_booking(booking: Booking, app_trans_id: str | None = None) -> dict:
    """Kiểm tra trạng thái thanh toán ZaloPay mới nhất của một Booking."""
    existing_invoice = getattr(booking, 'invoice', None)
    if existing_invoice and existing_invoice.status == Invoice.Status.PAID:
        tx = PaymentTransaction.objects.filter(
            Q(booking=booking) | Q(invoice=existing_invoice),
            provider='zalopay',
            status=PaymentTransaction.Status.PAID,
        ).order_by('-paid_at', '-id').first()
        return {
            'paid': True,
            'failed': False,
            'expired': False,
            'status': PaymentTransaction.Status.PAID,
            'return_code': 1,
            'sub_return_code': 1,
            'return_message': 'Lịch hẹn đã thanh toán thành công.',
            'transaction': tx,
            'invoice': existing_invoice,
        }

    qs = PaymentTransaction.objects.filter(
        Q(booking=booking) | Q(invoice__booking=booking),
        provider='zalopay',
    )
    return _query_queryset_transactions(qs, app_trans_id, 'Chưa có giao dịch ZaloPay nào cho lịch hẹn này.')


def query_for_invoice(invoice: Invoice, app_trans_id: str | None = None) -> dict:
    """Kiểm tra trạng thái thanh toán ZaloPay mới nhất của một Invoice."""
    if invoice.status == Invoice.Status.PAID:
        tx = PaymentTransaction.objects.filter(
            invoice=invoice,
            provider='zalopay',
            status=PaymentTransaction.Status.PAID,
        ).order_by('-paid_at', '-id').first()
        return {
            'paid': True,
            'failed': False,
            'expired': False,
            'status': PaymentTransaction.Status.PAID,
            'return_code': 1,
            'sub_return_code': 1,
            'return_message': 'Hóa đơn đã thanh toán thành công.',
            'transaction': tx,
            'invoice': invoice,
        }

    if invoice.booking_id:
        qs = PaymentTransaction.objects.filter(
            Q(invoice=invoice) | Q(booking_id=invoice.booking_id),
            provider='zalopay',
        )
    else:
        qs = PaymentTransaction.objects.filter(invoice=invoice, provider='zalopay')
    return _query_queryset_transactions(qs, app_trans_id, 'Chưa có giao dịch ZaloPay nào cho hóa đơn này.')


def serialize_transaction(tx: PaymentTransaction) -> dict:
    return {
        'id': tx.pk,
        'provider': tx.provider,
        'app_trans_id': tx.app_trans_id,
        'zp_trans_id': tx.zp_trans_id,
        'amount': int(tx.amount or 0),
        'order_url': tx.order_url,
        'qr_code': tx.qr_code,
        'status': tx.status,
        'booking_id': tx.booking_id,
        'invoice_id': tx.invoice_id,
        'paid_at': tx.paid_at,
        'created_at': tx.created_at,
    }
