import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Alert, Button, Divider, Modal, QRCode, Result, Segmented, Space, Spin, Tag, Typography, message,
} from 'antd'
import {
  CheckCircleOutlined, CloseCircleOutlined, ExportOutlined, QrcodeOutlined,
  ReloadOutlined, SyncOutlined,
} from '@ant-design/icons'
import { api, money } from '../api.js'

const { Text } = Typography

const toDesktopGatewayUrl = (orderUrl) => {
  if (!orderUrl) return ''
  // qcgateway /openinapp -> 302 /pay/v2 -> 301 http://qcgateway.zalopay.vn/pay/v2/ (bị hạ cấp HTTP).
  // Mở thẳng /pay/v2/?order=... trên HTTPS giúp trình duyệt máy tính vào trang thanh toán trực tiếp.
  if (orderUrl.startsWith('https://qcgateway.zalopay.vn/openinapp?')) {
    return orderUrl.replace('https://qcgateway.zalopay.vn/openinapp?', 'https://qcgateway.zalopay.vn/pay/v2/?')
  }
  return orderUrl
}

export default function ZaloPayQrModal({
  open,
  targetType = 'invoice', // 'booking' | 'invoice'
  targetId,
  title,
  subtitle,
  amount,
  initialTx = null,
  onPaid,
  onClose,
}) {
  const [creating, setCreating] = useState(false)
  const [checking, setChecking] = useState(false)
  const [tx, setTx] = useState(null)
  const [paidResult, setPaidResult] = useState(null)
  const [errorMsg, setErrorMsg] = useState('')
  const [failedMsg, setFailedMsg] = useState('')
  const [lastStatusNote, setLastStatusNote] = useState('')
  const [expired, setExpired] = useState(false)
  const [qrMode, setQrMode] = useState('web_camera') // 'web_camera' | 'app'
  const inFlightRef = useRef(false)
  const createInFlightRef = useRef(false)
  const createSeqRef = useRef(0)
  const paidHandledRef = useRef(false)
  const onPaidRef = useRef(onPaid)
  onPaidRef.current = onPaid

  const basePath = targetType === 'booking' ? `/bookings/${targetId}/zalopay` : `/invoices/${targetId}/zalopay`

  const createOrder = useCallback(async () => {
    if (!targetId || createInFlightRef.current) return
    createInFlightRef.current = true
    const mySeq = ++createSeqRef.current
    setCreating(true)
    setErrorMsg('')
    setFailedMsg('')
    setPaidResult(null)
    setLastStatusNote('')
    setExpired(false)
    paidHandledRef.current = false
    try {
      const res = await api(`${basePath}/create`, { method: 'POST', body: {} })
      if (mySeq === createSeqRef.current) setTx(res)
    } catch (e) {
      if (mySeq !== createSeqRef.current) return
      if (e?.status === 409) {
        try {
          const qRes = await api(`${basePath}/query`, { method: 'POST', body: {} })
          if (mySeq === createSeqRef.current && qRes?.paid) {
            paidHandledRef.current = true
            setPaidResult(qRes)
            onPaidRef.current?.(qRes)
            return
          }
        } catch {
          // rơi xuống hiển thị thông báo gốc
        }
      }
      setErrorMsg(e.message || 'Không thể tạo mã QR ZaloPay.')
    } finally {
      createInFlightRef.current = false
      if (mySeq === createSeqRef.current) setCreating(false)
    }
  }, [basePath, targetId])

  useEffect(() => {
    if (!open || !targetId) {
      createSeqRef.current += 1
      createInFlightRef.current = false
      setTx(null)
      setPaidResult(null)
      setErrorMsg('')
      setFailedMsg('')
      setLastStatusNote('')
      setExpired(false)
      setQrMode('web_camera')
      paidHandledRef.current = false
      inFlightRef.current = false
      return
    }
    if (initialTx) {
      setTx(initialTx)
      setPaidResult(null)
      setErrorMsg('')
      setFailedMsg('')
      setExpired(false)
      paidHandledRef.current = false
    } else {
      createOrder()
    }
  }, [open, targetId, initialTx, createOrder])

  const checkStatus = useCallback(async (manual = false) => {
    if (!open || !targetId || !tx?.app_trans_id || paidHandledRef.current || inFlightRef.current || expired || failedMsg) return
    inFlightRef.current = true
    if (manual) setChecking(true)
    try {
      const res = await api(`${basePath}/query`, {
        method: 'POST',
        body: { app_trans_id: tx.app_trans_id },
      })
      if (res?.paid) {
        paidHandledRef.current = true
        setPaidResult(res)
        message.success('Thanh toán ZaloPay thành công!')
        onPaidRef.current?.(res)
      } else if (res?.failed || res?.status === 'failed' || res?.return_code === 2) {
        const failText = res?.return_message || 'Giao dịch ZaloPay thất bại. Vui lòng tạo lại mã QR mới để thử lại.'
        setFailedMsg(failText)
        setLastStatusNote('')
        if (manual) message.error(failText)
      } else {
        const note = res?.return_message || 'Giao dịch đang chờ thanh toán trên ZaloPay.'
        setLastStatusNote(note)
        if (res?.expired) setExpired(true)
        if (manual) message.info(note)
      }
    } catch (e) {
      if (manual) message.error(e.message || 'Chưa kiểm tra được trạng thái ZaloPay.')
    } finally {
      inFlightRef.current = false
      if (manual) setChecking(false)
    }
  }, [open, targetId, tx?.app_trans_id, basePath, expired, failedMsg])

  useEffect(() => {
    if (!open || !tx?.app_trans_id || paidResult || expired || failedMsg) return undefined
    const timer = setInterval(() => {
      checkStatus(false)
    }, 4000)
    return () => clearInterval(timer)
  }, [open, tx?.app_trans_id, paidResult, expired, failedMsg, checkStatus])

  const appQrValue = tx?.qr_code || tx?.order_url || ''
  const gatewayWebUrl = toDesktopGatewayUrl(tx?.order_url)
  const qrValue = qrMode === 'web_camera' && gatewayWebUrl ? gatewayWebUrl : appQrValue
  const displayAmount = tx?.amount ?? amount ?? 0

  return (
    <Modal
      centered
      open={open}
      onCancel={onClose}
      width={500}
      title={
        <Space>
          <QrcodeOutlined style={{ color: '#0068ff', fontSize: 18 }} />
          <span>{title || 'Thanh toán QR Code ZaloPay'}</span>
          <Tag color="blue">Sandbox Test</Tag>
        </Space>
      }
      footer={
        paidResult ? (
          <Button type="primary" onClick={onClose} style={{ background: '#0f8b8d', borderColor: '#0f8b8d' }}>
            Hoàn tất
          </Button>
        ) : (
          <Space>
            <Button onClick={onClose}>Để sau / Đóng</Button>
            {tx && (
              <Button
                type={expired || failedMsg ? 'primary' : 'default'}
                icon={<ReloadOutlined />}
                onClick={createOrder}
                disabled={creating}
                style={expired || failedMsg ? { background: '#0068ff', borderColor: '#0068ff' } : undefined}
              >
                Tạo lại mã QR
              </Button>
            )}
            {tx && !expired && !failedMsg && (
              <Button
                type="primary"
                icon={<CheckCircleOutlined />}
                loading={checking}
                onClick={() => checkStatus(true)}
                style={{ background: '#0068ff', borderColor: '#0068ff' }}
              >
                Kiểm tra ngay
              </Button>
            )}
          </Space>
        )
      }
    >
      {creating ? (
        <div style={{ textAlign: 'center', padding: '40px 16px' }}>
          <Spin size="large" />
          <div style={{ marginTop: 12, color: '#64748b' }}>Đang kết nối ZaloPay Sandbox để tạo mã QR...</div>
        </div>
      ) : errorMsg ? (
        <Alert
          type="error"
          showIcon
          message="Không tạo được giao dịch ZaloPay"
          description={errorMsg}
          action={
            <Button size="small" type="primary" onClick={createOrder}>
              Thử lại
            </Button>
          }
        />
      ) : paidResult ? (
        <Result
          status="success"
          title="Thanh toán ZaloPay thành công!"
          subTitle={
            <div>
              {paidResult.invoice?.invoice_no && (
                <div>Hóa đơn: <strong>{paidResult.invoice.invoice_no}</strong></div>
              )}
              <div>Số tiền: <strong style={{ color: '#0f8b8d' }}>{money(displayAmount)}</strong></div>
              {paidResult.transaction?.zp_trans_id && (
                <div>Mã GD ZaloPay: <Text code>{paidResult.transaction.zp_trans_id}</Text></div>
              )}
            </div>
          }
        />
      ) : tx ? (
        <div>
          <div style={{ background: '#f8fafc', padding: '12px 14px', borderRadius: 10, border: '1px solid #e2e8f0', marginBottom: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <div>
                {subtitle && <div style={{ fontWeight: 600, color: '#0f172a' }}>{subtitle}</div>}
                <div style={{ fontSize: 12, color: '#64748b' }}>
                  Mã GD: <Text code style={{ fontSize: 11 }}>{tx.app_trans_id}</Text>
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 11, color: '#64748b' }}>Số tiền thanh toán</div>
                <Text strong style={{ fontSize: 20, color: '#0068ff' }}>{money(displayAmount)}</Text>
              </div>
            </div>
          </div>

          {!failedMsg && !expired && gatewayWebUrl && (
            <div style={{ marginBottom: 10 }}>
              <Segmented
                block
                size="small"
                value={qrMode}
                onChange={setQrMode}
                options={[
                  { label: 'QR Camera ĐT (Thẻ test, ví 0đ)', value: 'web_camera' },
                  { label: 'QR App ZaloPay Test (Ví có tiền)', value: 'app' },
                ]}
              />
            </div>
          )}

          <div style={{ textAlign: 'center', padding: '10px 0' }}>
            {!failedMsg && !expired && (
              <>
                <div style={{ display: 'inline-block', padding: 14, background: '#fff', borderRadius: 12, border: '1px solid #dbeafe', boxShadow: '0 4px 12px rgba(0,104,255,0.08)' }}>
                  <QRCode value={qrValue} size={210} bordered={false} />
                </div>
                <div style={{ marginTop: 8, fontSize: 12, color: '#475569' }}>
                  {qrMode === 'web_camera'
                    ? 'Quét bằng Camera điện thoại để mở cổng ZaloPay trên trình duyệt ĐT (dùng thẻ ATM/Visa test, không cần nạp ví).'
                    : 'Mở app ZaloPay Sandbox → chọn «Quét mã QR» trong app (cần số dư Ví ZaloPay hoặc liên kết ngân hàng SBI).'}
                </div>
              </>
            )}
            <div style={{ marginTop: failedMsg || expired ? 0 : 10 }}>
              {expired ? (
                <Tag color="error">Mã QR đã hết hạn</Tag>
              ) : failedMsg ? (
                <Tag icon={<CloseCircleOutlined />} color="error">Giao dịch thất bại</Tag>
              ) : (
                <Tag icon={<SyncOutlined spin />} color="processing">
                  Đang chờ xác nhận thanh toán từ ZaloPay...
                </Tag>
              )}
            </div>
            {lastStatusNote && !expired && !failedMsg && (
              <div style={{ marginTop: 6, fontSize: 12, color: '#64748b' }}>{lastStatusNote}</div>
            )}
          </div>

          {failedMsg && (
            <Alert
              type="error"
              showIcon
              style={{ marginBottom: 12 }}
              message="Giao dịch ZaloPay thất bại"
              description={failedMsg}
              action={
                <Button size="small" type="primary" onClick={createOrder} disabled={creating}>
                  Tạo lại mã QR
                </Button>
              }
            />
          )}

          {expired && (
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 12 }}
              message="Đơn ZaloPay đã hết hạn"
              description="Mỗi đơn ZaloPay chỉ có giá trị trong 15 phút. Anh/chị bấm «Tạo lại mã QR» để tạo đơn mới rồi quét lại."
              action={
                <Button size="small" type="primary" onClick={createOrder} disabled={creating}>
                  Tạo lại mã QR
                </Button>
              }
            />
          )}

          {gatewayWebUrl && (
            <div style={{ textAlign: 'center', marginBottom: 12 }}>
              <Space direction="vertical" size={4}>
                <Button
                  type="default"
                  icon={<ExportOutlined />}
                  onClick={() => window.open(gatewayWebUrl, '_blank', 'noopener,noreferrer')}
                  style={{ borderColor: '#0068ff', color: '#0068ff', fontWeight: 600 }}
                >
                  Mở trang thanh toán ZaloPay (Test trên trình duyệt)
                </Button>
                <Text copyable={{ text: gatewayWebUrl }} style={{ fontSize: 12, color: '#64748b' }}>
                  Copy link cổng thanh toán (nếu tab mới trắng trang hãy mở bằng InPrivate / tắt chặn script)
                </Text>
              </Space>
            </div>
          )}

          <Divider style={{ margin: '10px 0' }} />
          <div style={{ fontSize: 12, color: '#64748b', lineHeight: 1.6 }}>
            <div>
              <strong>Hướng dẫn test Sandbox:</strong>
            </div>
            <div>
              • <strong>Khi ví ZaloPay Test = 0đ / không nạp được tiền ví:</strong> chọn tab <strong>«QR Camera ĐT (Thẻ test, ví 0đ)»</strong> rồi quét bằng <strong>Camera điện thoại</strong> (hoặc bấm nút «Mở trang thanh toán ZaloPay» trên máy tính) để thanh toán bằng thẻ ATM test <code>9704540000000062</code> (Tên: <code>NGUYEN VAN A</code>, Ngày PH: <code>10/18</code>, OTP: <code>123456</code>) hoặc Visa test <code>4111111111111111</code> (Tên: <code>NGUYEN VAN A</code>, Hạn: <code>12/28</code>, CVV: <code>123</code>).
            </div>
            <div>
              • <strong>Khi quét bằng app ZaloPay Sandbox:</strong> chọn tab <strong>«QR App ZaloPay Test»</strong> và dùng tính năng «Quét mã QR» trong app với nguồn tiền <strong>Số dư Ví ZaloPay</strong> (thử nạp tiền trong app qua ngân hàng <strong>SBI</strong> thẻ <code>9704540000000062</code> / ngày PH <code>1018</code> hoặc trên <code>docs.zalopay.vn</code>; tránh chọn thẻ Visa liên kết trong app vì Sandbox hay báo lỗi <code>-217</code>).
            </div>
            <div>
              • Mã QR có hiệu lực <strong>15 phút</strong>. Nếu trình duyệt Edge mở link bị trắng trang, hãy tắt AdBlock / đặt Tracking Prevention về Balanced hoặc mở link trên cửa sổ InPrivate / Chrome / Safari.
            </div>
          </div>
        </div>
      ) : null}
    </Modal>
  )
}
