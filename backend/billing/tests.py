import datetime
import json
from unittest import mock

from django.conf import settings
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient
from accounts.models import User, Role
from customers.models import Client, Pet
from catalog.models import Service, Package, PackageItem, ServicePrice, PackagePrice, SizeBand
from notifications.models import Notification
from scheduling.models import Booking, BookingItem, BookingStatus
from scheduling.services import complete
from spa.models import Resource, Spa, StaffProfile, WorkShift
from billing.models import Invoice, InvoiceLine, PaymentTransaction
from billing.services import create_invoice, pay, void
from billing.zalopay import _hmac_sha256

class BillingAPITestCase(TestCase):
    def setUp(self):
        self.manager = User.objects.create_user(
            username='quanly', password='Password@123', role=Role.MANAGER, full_name='Chủ Spa'
        )
        self.receptionist = User.objects.create_user(
            username='letan', password='Password@123', role=Role.RECEPTIONIST, full_name='Lễ Tân'
        )
        self.client_user = User.objects.create_user(
            username='khach', password='Password@123', role=Role.CUSTOMER, full_name='Khách Hàng A'
        )
        self.client_profile = Client.objects.create(
            user=self.client_user, full_name='Khách Hàng A', phone='0912345678'
        )
        self.pet = Pet.objects.create(
            client=self.client_profile, name='Lucky', species='dog', breed='Poodle',
            weight_kg=4.5, size_class='S'
        )
        self.service = Service.objects.create(name='Tắm sấy', duration_minutes=45)
        ServicePrice.objects.create(service=self.service, size_class='S', price=120000)

        now = timezone.now()
        self.booking = Booking.objects.create(
            client=self.client_profile, pet=self.pet,
            status=BookingStatus.COMPLETED,
            start_at=now - timezone.timedelta(hours=1),
            end_at=now,
            completed_at=now,
            total_price=120000
        )
        BookingItem.objects.create(
            booking=self.booking, service=self.service, resource_type='bath_tub',
            unit_price=120000, start_at=self.booking.start_at, end_at=self.booking.end_at
        )

        self.api = APIClient()

    def test_create_invoice_and_download_pdf(self):
        self.api.force_authenticate(user=self.receptionist)
        # Create invoice
        inv = create_invoice(self.booking)
        self.assertEqual(inv.total, 120000)
        self.assertEqual(inv.status, Invoice.Status.UNPAID)

        # Download PDF endpoint
        res = self.api.get(f'/api/v1/invoices/{inv.id}/pdf')
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res['Content-Type'], 'application/pdf')
        self.assertIn(f'Hoa_Don_{inv.invoice_no}.pdf', res['Content-Disposition'])
        self.assertTrue(len(res.content) > 1000)

    def test_pay_invoice(self):
        self.api.force_authenticate(user=self.receptionist)
        inv = create_invoice(self.booking)
        res = self.api.post(f'/api/v1/invoices/{inv.id}/pay', {'payment_method': 'cash'}, format='json')
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data['status'], 'paid')
        self.assertEqual(res.data['payment_method'], 'cash')

    def test_void_invoice_permission(self):
        inv = create_invoice(self.booking)
        self.api.force_authenticate(user=self.receptionist)
        # Receptionist cannot void
        res = self.api.post(f'/api/v1/invoices/{inv.id}/void', {'reason': 'test'}, format='json')
        self.assertEqual(res.status_code, 403)

        # Manager can void
        self.api.force_authenticate(user=self.manager)
        res = self.api.post(f'/api/v1/invoices/{inv.id}/void', {'reason': 'Sai sót kỹ thuật'}, format='json')
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data['status'], 'void')


class ZaloPayIntegrationTestCase(TestCase):
    def setUp(self):
        Spa.objects.create(
            name='Pet Spa Test',
            open_time=datetime.time(8, 0),
            close_time=datetime.time(20, 0),
            open_weekdays=[0, 1, 2, 3, 4, 5, 6],
        )
        SizeBand.objects.create(species='dog', size_class='S', min_kg=0, max_kg=10)
        Resource.objects.create(name='Bồn 1', resource_type='bath_tub', is_active=True)

        self.manager = User.objects.create_user(username='mgr_zp', password='Password@123', role=Role.MANAGER)
        self.receptionist = User.objects.create_user(username='rec_zp', password='Password@123', role=Role.RECEPTIONIST)
        self.tech = User.objects.create_user(username='tech_zp', password='Password@123', role=Role.TECHNICIAN)
        self.staff_profile = StaffProfile.objects.create(user=self.tech, is_active=True)
        self.cust_a = User.objects.create_user(username='cust_a', password='Password@123', role=Role.CUSTOMER, full_name='Khách A')
        self.cust_b = User.objects.create_user(username='cust_b', password='Password@123', role=Role.CUSTOMER, full_name='Khách B')

        self.client_a = Client.objects.create(user=self.cust_a, full_name='Khách A', phone='0901111111')
        self.client_b = Client.objects.create(user=self.cust_b, full_name='Khách B', phone='0902222222')
        self.pet_a = Pet.objects.create(
            client=self.client_a, name='Mochi', species='dog', breed='Poodle', weight_kg=4.5, allergy_note='Không'
        )

        self.svc1 = Service.objects.create(code='tam_zp', name='Tắm gội', duration_minutes=30, resource_type='bath_tub')
        self.svc2 = Service.objects.create(code='cat_zp', name='Cắt tỉa', duration_minutes=30, resource_type='bath_tub')
        ServicePrice.objects.create(service=self.svc1, size_class='S', price=150000)
        ServicePrice.objects.create(service=self.svc2, size_class='S', price=200000)

        local_now = timezone.localtime()
        tomorrow = (local_now + datetime.timedelta(days=1)).date()
        WorkShift.objects.create(
            staff=self.staff_profile,
            weekday=tomorrow.weekday(),
            start_time=datetime.time(8, 0),
            end_time=datetime.time(20, 0),
        )
        self.start_at = timezone.make_aware(datetime.datetime.combine(tomorrow, datetime.time(10, 0)), timezone.get_current_timezone())
        self.booking = Booking.objects.create(
            client=self.client_a,
            pet=self.pet_a,
            staff=self.staff_profile,
            status=BookingStatus.PENDING,
            start_at=self.start_at,
            end_at=self.start_at + datetime.timedelta(minutes=30),
            total_price=150000,
        )
        BookingItem.objects.create(
            booking=self.booking,
            service=self.svc1,
            position=0,
            resource_type='bath_tub',
            unit_price=150000,
            start_at=self.booking.start_at,
            end_at=self.booking.end_at,
        )
        self.api = APIClient()

    @mock.patch('billing.zalopay._post_json')
    def test_booking_prepaid_zalopay_flow_and_complete_reuse(self, mock_post):
        mock_post.return_value = {
            'return_code': 1,
            'return_message': 'Giao dịch thành công',
            'order_url': 'https://sbgateway.zalopay.vn/openinapp?order=abc',
            'qr_code': '00020101021226520010vn.zalopay',
        }

        # Khách khác không được tạo thanh toán cho booking của cust_a
        self.api.force_authenticate(user=self.cust_b)
        res_other = self.api.post(f'/api/v1/bookings/{self.booking.id}/zalopay/create', {}, format='json')
        self.assertEqual(res_other.status_code, 404)

        # KTV không có quyền thanh toán
        self.api.force_authenticate(user=self.tech)
        res_tech = self.api.post(f'/api/v1/bookings/{self.booking.id}/zalopay/create', {}, format='json')
        self.assertEqual(res_tech.status_code, 403)

        # Chính chủ cust_a tạo QR ZaloPay lúc đặt lịch
        self.api.force_authenticate(user=self.cust_a)
        res = self.api.post(f'/api/v1/bookings/{self.booking.id}/zalopay/create', {}, format='json')
        self.assertEqual(res.status_code, 201)
        self.assertEqual(res.data['amount'], 150000)
        self.assertTrue(res.data['qr_code'].startswith('000201'))
        app_trans_id = res.data['app_trans_id']

        # Kiểm tra MAC tạo đơn đúng với key1
        called_payload = mock_post.call_args[0][1]
        expected_mac_input = (
            f"{called_payload['app_id']}|{called_payload['app_trans_id']}|{called_payload['app_user']}|"
            f"{called_payload['amount']}|{called_payload['app_time']}|{called_payload['embed_data']}|{called_payload['item']}"
        )
        self.assertEqual(called_payload['mac'], _hmac_sha256(settings.ZALOPAY_KEY1, expected_mac_input))

        # Query trả thành công -> sinh Invoice PAID nhưng giữ nguyên trạng thái Booking PENDING
        mock_post.return_value = {
            'return_code': 1,
            'return_message': 'Giao dịch thành công',
            'zp_trans_id': 261112000001,
            'amount': 150000,
        }
        q_res = self.api.post(f'/api/v1/bookings/{self.booking.id}/zalopay/query', {'app_trans_id': app_trans_id}, format='json')
        self.assertEqual(q_res.status_code, 200)
        self.assertTrue(q_res.data['paid'])
        self.assertEqual(q_res.data['invoice']['status'], 'paid')
        self.assertEqual(q_res.data['invoice']['payment_method'], 'zalopay')
        self.assertEqual(q_res.data['invoice']['zp_trans_id'], '261112000001')

        self.booking.refresh_from_db()
        self.assertEqual(self.booking.status, BookingStatus.PENDING)
        prepaid_invoice_id = self.booking.invoice.id

        # Không được đổi dịch vụ sau khi đã thanh toán trước, nhưng dời giờ giữ nguyên dịch vụ thì được
        patch_bad = self.api.patch(
            f'/api/v1/bookings/{self.booking.id}',
            {
                'pet': self.pet_a.id,
                'services': [self.svc2.id],
                'start_at': self.start_at.isoformat(),
            },
            format='json',
        )
        self.assertEqual(patch_bad.status_code, 409)

        new_start = self.start_at + datetime.timedelta(hours=1)
        patch_ok = self.api.patch(
            f'/api/v1/bookings/{self.booking.id}',
            {
                'pet': self.pet_a.id,
                'services': [self.svc1.id],
                'start_at': new_start.isoformat(),
            },
            format='json',
        )
        self.assertEqual(patch_ok.status_code, 200)

        # Chuyển booking tới hoàn tất: không đẻ hóa đơn thứ 2, giữ nguyên trạng thái PAID
        self.booking.status = BookingStatus.IN_PROGRESS
        self.booking.save(update_fields=['status'])
        complete(self.booking, self.tech)
        self.booking.refresh_from_db()
        self.assertEqual(self.booking.invoice.id, prepaid_invoice_id)
        self.assertEqual(self.booking.invoice.status, Invoice.Status.PAID)

    @mock.patch('billing.zalopay._post_json')
    def test_invoice_zalopay_callback_and_analytics(self, mock_post):
        mock_post.return_value = {
            'return_code': 1,
            'order_url': 'https://sbgateway.zalopay.vn/openinapp?order=inv1',
            'qr_code': '000201010212_INVOICE',
        }
        self.booking.status = BookingStatus.COMPLETED
        self.booking.completed_at = timezone.now()
        self.booking.save(update_fields=['status', 'completed_at'])
        inv = create_invoice(self.booking)

        self.api.force_authenticate(user=self.receptionist)
        c_res = self.api.post(f'/api/v1/invoices/{inv.id}/zalopay/create', {}, format='json')
        self.assertEqual(c_res.status_code, 201)
        app_trans_id = c_res.data['app_trans_id']

        # Callback sai MAC phải bị từ chối
        anon = APIClient()
        cb_data = json.dumps({'app_id': settings.ZALOPAY_APP_ID, 'app_trans_id': app_trans_id, 'zp_trans_id': 998877, 'amount': 150000})
        bad_cb = anon.post('/api/v1/payments/zalopay/callback', {'data': cb_data, 'mac': 'wrong_mac'}, format='json')
        self.assertEqual(bad_cb.status_code, 200)
        self.assertEqual(bad_cb.data['return_code'], -1)
        inv.refresh_from_db()
        self.assertEqual(inv.status, Invoice.Status.UNPAID)

        # Callback đúng MAC -> PAID + Notification (chỉ tạo 1 notification dù gọi lặp)
        valid_mac = _hmac_sha256(settings.ZALOPAY_KEY2, cb_data)
        ok_cb = anon.post('/api/v1/payments/zalopay/callback', {'data': cb_data, 'mac': valid_mac}, format='json')
        self.assertEqual(ok_cb.status_code, 200)
        self.assertEqual(ok_cb.data['return_code'], 1)

        inv.refresh_from_db()
        self.assertEqual(inv.status, Invoice.Status.PAID)
        self.assertEqual(inv.payment_method, Invoice.Method.ZALOPAY)

        # Gọi lặp lại callback (idempotent)
        dup_cb = anon.post('/api/v1/payments/zalopay/callback', {'data': cb_data, 'mac': valid_mac}, format='json')
        self.assertEqual(dup_cb.data['return_code'], 1)
        paid_notifs = Notification.objects.filter(user=self.cust_a, kind='invoice_paid', ref_id=inv.id)
        self.assertEqual(paid_notifs.count(), 1)

        # Kiểm tra PDF, Dashboard & Analytics ghi nhận zalo pay
        pdf_res = self.api.get(f'/api/v1/invoices/{inv.id}/pdf')
        self.assertEqual(pdf_res.status_code, 200)

        dash_res = self.api.get('/api/v1/dashboard/today')
        self.assertEqual(dash_res.status_code, 200)
        self.assertEqual(dash_res.data['payment_distribution']['zalopay_count'], 1)
        self.assertEqual(dash_res.data['payment_distribution']['zalopay_total'], 150000)

        ana_res = self.api.get('/api/v1/analytics/overview')
        self.assertEqual(ana_res.status_code, 200)
        self.assertEqual(ana_res.data['financial']['payment_methods']['zalopay']['count'], 1)
        self.assertEqual(ana_res.data['financial']['payment_methods']['zalopay']['total'], 150000)

    @mock.patch('billing.zalopay._post_json')
    def test_zalopay_pending_order_expires_after_ttl(self, mock_post):
        mock_post.return_value = {
            'return_code': 1,
            'order_url': 'https://qcgateway.zalopay.vn/openinapp?order=abc',
            'order_token': 'TOKEN123',
        }
        self.api.force_authenticate(user=self.cust_a)
        res = self.api.post(f'/api/v1/bookings/{self.booking.id}/zalopay/create', {}, format='json')
        self.assertEqual(res.status_code, 201)
        app_trans_id = res.data['app_trans_id']

        # Giả lập đơn đã tạo quá 15 phút theo TTL cấu hình
        old = timezone.now() - datetime.timedelta(seconds=settings.ZALOPAY_ORDER_TTL_SECONDS + 60)
        PaymentTransaction.objects.filter(app_trans_id=app_trans_id).update(created_at=old)

        # ZaloPay vẫn trả return_code 3 (chưa thanh toán/đang xử lý)
        mock_post.return_value = {
            'return_code': 3,
            'return_message': 'Giao dịch chưa được thực hiện',
            'is_processing': True,
        }
        q_res = self.api.post(
            f'/api/v1/bookings/{self.booking.id}/zalopay/query', {'app_trans_id': app_trans_id}, format='json'
        )
        self.assertEqual(q_res.status_code, 200)
        self.assertFalse(q_res.data['paid'])
        self.assertTrue(q_res.data['expired'])
        self.assertEqual(q_res.data['status'], PaymentTransaction.Status.EXPIRED)

        tx = PaymentTransaction.objects.get(app_trans_id=app_trans_id)
        self.assertEqual(tx.status, PaymentTransaction.Status.EXPIRED)

    @mock.patch('billing.zalopay._post_json')
    def test_zalopay_reconciles_older_pending_and_expires_siblings(self, mock_post):
        self.booking.status = BookingStatus.COMPLETED
        self.booking.completed_at = timezone.now()
        self.booking.save(update_fields=['status', 'completed_at'])
        inv = create_invoice(self.booking)
        self.api.force_authenticate(user=self.receptionist)

        mock_post.side_effect = [
            {'return_code': 1, 'order_url': 'https://qcgateway.zalopay.vn/openinapp?order=t1', 'order_token': 'T1'},
            {'return_code': 1, 'order_url': 'https://qcgateway.zalopay.vn/openinapp?order=t2', 'order_token': 'T2'},
            # Query khong truyen app_trans_id: T2 chua thanh toan (rc=3), fallback check T1 -> thanh cong (rc=1)
            {'return_code': 3, 'return_message': 'Giao dịch chưa được thực hiện', 'is_processing': True},
            {'return_code': 1, 'return_message': 'Giao dịch thành công', 'zp_trans_id': 261112999, 'amount': 150000},
        ]
        r1 = self.api.post(f'/api/v1/invoices/{inv.id}/zalopay/create', {}, format='json')
        r2 = self.api.post(f'/api/v1/invoices/{inv.id}/zalopay/create', {}, format='json')
        self.assertEqual(r1.status_code, 201)
        self.assertEqual(r2.status_code, 201)

        q_res = self.api.post(f'/api/v1/invoices/{inv.id}/zalopay/query', {}, format='json')
        self.assertEqual(q_res.status_code, 200)
        self.assertTrue(q_res.data['paid'])

        inv.refresh_from_db()
        self.assertEqual(inv.status, Invoice.Status.PAID)
        tx1 = PaymentTransaction.objects.get(app_trans_id=r1.data['app_trans_id'])
        tx2 = PaymentTransaction.objects.get(app_trans_id=r2.data['app_trans_id'])
        self.assertEqual(tx1.status, PaymentTransaction.Status.PAID)
        self.assertEqual(tx2.status, PaymentTransaction.Status.EXPIRED)

    @mock.patch('billing.zalopay._post_json')
    def test_zalopay_failed_bank_error_217_returns_failed_flag(self, mock_post):
        self.booking.status = BookingStatus.COMPLETED
        self.booking.completed_at = timezone.now()
        self.booking.save(update_fields=['status', 'completed_at'])
        inv = create_invoice(self.booking)
        self.api.force_authenticate(user=self.receptionist)

        mock_post.side_effect = [
            {'return_code': 1, 'order_url': 'https://qcgateway.zalopay.vn/openinapp?order=fail1', 'order_token': 'F1'},
            {
                'return_code': 2,
                'return_message': '[UserAndSystem] Thanh toán thất bại',
                'sub_return_code': -217,
                'sub_return_message': '[UserAndSystem] Thanh toán thất bại',
                'is_processing': True,
            },
        ]
        c_res = self.api.post(f'/api/v1/invoices/{inv.id}/zalopay/create', {}, format='json')
        self.assertEqual(c_res.status_code, 201)
        app_trans_id = c_res.data['app_trans_id']

        q_res = self.api.post(
            f'/api/v1/invoices/{inv.id}/zalopay/query',
            {'app_trans_id': app_trans_id},
            format='json',
        )
        self.assertEqual(q_res.status_code, 200)
        self.assertFalse(q_res.data['paid'])
        self.assertTrue(q_res.data['failed'])
        self.assertEqual(q_res.data['status'], PaymentTransaction.Status.FAILED)
        self.assertEqual(q_res.data['sub_return_code'], -217)
        self.assertIn('Số dư Ví ZaloPay', q_res.data['return_message'])

        tx = PaymentTransaction.objects.get(app_trans_id=app_trans_id)
        self.assertEqual(tx.status, PaymentTransaction.Status.FAILED)
