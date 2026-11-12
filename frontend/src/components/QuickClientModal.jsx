import { useEffect, useMemo, useState } from 'react'
import {
  Alert, App, Checkbox, Col, Divider, Form, Input, InputNumber,
  Modal, Row, Segmented, Select, Typography,
} from 'antd'
import { PhoneOutlined, UserAddOutlined, UserOutlined } from '@ant-design/icons'
import { api, toFormErrors } from '../api.js'
import {
  CAT_BREEDS, DOG_BREEDS, removeDiacritics, SEX, SPECIES_OPTIONS,
} from './PetFormModal.jsx'

const { Text } = Typography

const PHONE_REGEX = /^(0|\+84)[0-9]{9,10}$/

const CLIENT_SOURCE_OPTIONS = [
  { value: 'walk_in', label: 'Đến quầy (Khách vãng lai)' },
  { value: 'referral', label: 'Giới thiệu' },
  { value: 'online', label: 'Đăng ký web' },
  { value: 'other', label: 'Khác' },
]

const SEX_OPTIONS = Object.entries(SEX).map(([value, label]) => ({ value, label }))

/**
 * Popup thêm nhanh khách hàng (và tùy chọn thêm luôn bé cưng đầu tiên)
 * ngay trong luồng lập hóa đơn tại quầy mà không cần rời trang.
 */
export default function QuickClientModal({ open, initialSearch = '', onClose, onCreated }) {
  const { message } = App.useApp()
  const [form] = Form.useForm()
  const watchedSpecies = Form.useWatch('pet_species', form) || 'dog'

  const [withPet, setWithPet] = useState(true)
  const [busy, setBusy] = useState(false)
  const [savedClient, setSavedClient] = useState(null)

  useEffect(() => {
    if (!open) {
      form.resetFields()
      setSavedClient(null)
      setWithPet(true)
      return
    }

    const trimmed = String(initialSearch || '').trim()
    const compactPhone = trimmed.replace(/[\s.-]/g, '')
    const looksLikePhone = /^(\+?\d{3,})$/.test(compactPhone)

    form.setFieldsValue({
      full_name: !looksLikePhone && trimmed ? trimmed : '',
      phone: looksLikePhone ? compactPhone : '',
      source: 'walk_in',
      note: '',
      pet_name: '',
      pet_species: 'dog',
      pet_weight_kg: 5,
      pet_breed: undefined,
      pet_sex: 'unknown',
      pet_allergy_note: 'Không',
    })
    setSavedClient(null)
    setWithPet(true)
  }, [open, initialSearch, form])

  const breedOptions = useMemo(() => {
    const list = watchedSpecies === 'cat' ? CAT_BREEDS : DOG_BREEDS
    return list.map((b) => ({
      value: b.value,
      label: b.label,
      keywords: b.keywords,
    }))
  }, [watchedSpecies])

  const handleSpeciesChange = (newSpecies) => {
    form.setFieldValue('pet_species', newSpecies)
    const currentBreed = form.getFieldValue('pet_breed')
    const otherBreeds = (newSpecies === 'cat' ? DOG_BREEDS : CAT_BREEDS).map((b) => b.value)
    if (currentBreed && otherBreeds.includes(currentBreed)) {
      form.setFieldValue('pet_breed', undefined)
    }
  }

  const filterBreedOption = (input, option) => {
    if (!input) return true
    const normInput = removeDiacritics(input)
    return (
      removeDiacritics(option?.label || '').includes(normInput) ||
      removeDiacritics(option?.value || '').includes(normInput) ||
      removeDiacritics(option?.keywords || '').includes(normInput)
    )
  }

  const handleCancel = () => {
    if (savedClient) {
      onCreated?.(savedClient, null)
    }
    onClose?.()
  }

  const handleSave = async () => {
    const values = await form.validateFields()
    setBusy(true)
    let clientObj = savedClient

    try {
      if (!clientObj) {
        clientObj = await api('/clients', {
          method: 'POST',
          body: {
            full_name: values.full_name?.trim(),
            phone: values.phone?.trim(),
            source: values.source || 'walk_in',
            allow_reminders: true,
            note: values.note?.trim() || '',
          },
        })
        setSavedClient(clientObj)
      }

      if (!withPet) {
        message.success(`Đã thêm khách hàng ${clientObj.full_name}.`)
        onCreated?.(clientObj, null)
        onClose?.()
        return
      }

      const petObj = await api('/pets', {
        method: 'POST',
        body: {
          client: clientObj.id,
          name: values.pet_name?.trim(),
          species: values.pet_species || 'dog',
          weight_kg: String(values.pet_weight_kg),
          breed: values.pet_breed?.trim() || '',
          sex: values.pet_sex || 'unknown',
          coat_type: 'short',
          allergy_note: values.pet_allergy_note?.trim() || 'Không',
        },
      })

      message.success(`Đã thêm khách hàng ${clientObj.full_name} và bé ${petObj.name}.`)
      onCreated?.(clientObj, petObj)
      onClose?.()
    } catch (e) {
      if (e?.fields && Object.keys(e.fields).length > 0) {
        if (!clientObj) {
          form.setFields(toFormErrors(e))
        } else {
          const petErrors = Object.entries(e.fields).map(([field, msgs]) => ({
            name: `pet_${field}`,
            errors: Array.isArray(msgs) ? msgs : [String(msgs)],
          }))
          form.setFields(petErrors)
        }
      }
      if (!e?.fields || Object.keys(e.fields).length === 0) {
        message.error(e?.message || 'Không thể lưu thông tin, vui lòng thử lại.')
      } else {
        message.error(e?.message || 'Vui lòng kiểm tra lại các trường đánh dấu đỏ.')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      centered
      open={open}
      width={620}
      destroyOnHidden
      onCancel={handleCancel}
      onOk={handleSave}
      confirmLoading={busy}
      okText={withPet ? 'Lưu khách hàng & Chọn bé cưng' : 'Lưu & Chọn khách hàng'}
      cancelText={savedClient ? 'Đóng & dùng khách đã tạo' : 'Hủy'}
      title={(
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <UserAddOutlined style={{ color: '#0f8b8d', fontSize: 18 }} />
          <span>Thêm khách hàng mới nhanh (Khách vãng lai)</span>
        </div>
      )}
    >
      {savedClient && (
        <Alert
          type="success"
          showIcon
          style={{ marginBottom: 14, borderRadius: 8 }}
          message={`Đã tạo hồ sơ khách hàng: ${savedClient.full_name} (${savedClient.phone})`}
          description="Khách hàng đã được lưu. Bạn có thể hoàn tất thông tin thú cưng bên dưới rồi nhấn lưu, hoặc nhấn Đóng để dùng khách hàng này ngay."
        />
      )}

      <Form form={form} layout="vertical">
        <Row gutter={12}>
          <Col span={12}>
            <Form.Item
              name="full_name"
              label="Họ và tên khách hàng"
              rules={[
                { required: true, whitespace: true, message: 'Vui lòng nhập họ tên khách hàng' },
                { min: 2, message: 'Họ tên tối thiểu 2 ký tự' },
              ]}
            >
              <Input
                prefix={<UserOutlined style={{ color: '#94a3b8' }} />}
                placeholder="ví dụ: Nguyễn Văn An"
                disabled={!!savedClient}
                autoFocus={!savedClient}
              />
            </Form.Item>
          </Col>

          <Col span={12}>
            <Form.Item
              name="phone"
              label="Số điện thoại"
              rules={[
                { required: true, message: 'Vui lòng nhập số điện thoại' },
                { pattern: PHONE_REGEX, message: 'SĐT Việt Nam hợp lệ gồm 10-11 số (0... hoặc +84...)' },
              ]}
            >
              <Input
                prefix={<PhoneOutlined style={{ color: '#94a3b8' }} />}
                placeholder="ví dụ: 0901234567"
                disabled={!!savedClient}
              />
            </Form.Item>
          </Col>
        </Row>

        <Row gutter={12}>
          <Col span={10}>
            <Form.Item name="source" label="Nguồn khách">
              <Select options={CLIENT_SOURCE_OPTIONS} disabled={!!savedClient} />
            </Form.Item>
          </Col>
          <Col span={14}>
            <Form.Item name="note" label="Ghi chú nhanh (tùy chọn)">
              <Input placeholder="Yêu cầu riêng của khách nếu có..." disabled={!!savedClient} />
            </Form.Item>
          </Col>
        </Row>

        <Divider style={{ margin: '6px 0 12px' }} />

        <div style={{ marginBottom: withPet ? 12 : 4 }}>
          <Checkbox
            checked={withPet}
            onChange={(e) => setWithPet(e.target.checked)}
          >
            <Text strong style={{ color: '#0b3d3f' }}>
              Thêm luôn bé cưng đi cùng (để lập hóa đơn ngay)
            </Text>
          </Checkbox>
        </div>

        {withPet && (
          <div
            style={{
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: 10,
              padding: '12px 14px 2px',
            }}
          >
            <Row gutter={12}>
              <Col span={12}>
                <Form.Item
                  name="pet_name"
                  label="Tên bé cưng"
                  rules={[{ required: true, whitespace: true, message: 'Vui lòng nhập tên thú cưng' }]}
                >
                  <Input placeholder="ví dụ: Mochi, Bông, Mun..." />
                </Form.Item>
              </Col>

              <Col span={12}>
                <Form.Item
                  name="pet_species"
                  label="Loài"
                  rules={[{ required: true, message: 'Chọn loài' }]}
                >
                  <Segmented
                    block
                    options={SPECIES_OPTIONS}
                    onChange={handleSpeciesChange}
                  />
                </Form.Item>
              </Col>
            </Row>

            <Row gutter={12}>
              <Col span={8}>
                <Form.Item
                  name="pet_weight_kg"
                  label="Cân nặng (kg)"
                  tooltip="Hệ thống tự phân hạng Size (S/M/L/XL) theo cân nặng để tính đúng giá gói dịch vụ."
                  rules={[
                    { required: true, message: 'Nhập cân nặng' },
                    { type: 'number', min: 0.1, message: 'Cân nặng phải > 0' },
                  ]}
                >
                  <InputNumber min={0.1} max={120} step={0.5} style={{ width: '100%' }} placeholder="5" />
                </Form.Item>
              </Col>

              <Col span={16}>
                <Form.Item name="pet_breed" label="Giống (tùy chọn)">
                  <Select
                    showSearch
                    allowClear
                    placeholder="Gõ tìm giống (Poodle, Corgi, Mèo Anh...)..."
                    filterOption={filterBreedOption}
                    options={breedOptions}
                  />
                </Form.Item>
              </Col>
            </Row>

            <Row gutter={12}>
              <Col span={8}>
                <Form.Item name="pet_sex" label="Giới tính">
                  <Select options={SEX_OPTIONS} />
                </Form.Item>
              </Col>
              <Col span={16}>
                <Form.Item
                  name="pet_allergy_note"
                  label="Dị ứng / Lưu ý sức khỏe"
                  rules={[{ required: true, message: 'Nhập "Không" nếu không có dị ứng' }]}
                >
                  <Input placeholder='Nhập "Không" nếu bình thường...' />
                </Form.Item>
              </Col>
            </Row>
          </div>
        )}
      </Form>
    </Modal>
  )
}
