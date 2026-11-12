import { useEffect, useState, useCallback } from 'react'
import {
  Alert, Avatar, Badge, Button, Card, Col, DatePicker, Descriptions, Drawer, Empty,
  Form, Input, Modal, Radio, Row, Segmented, Select, Space, Spin, Table, Tag, Timeline,
  Statistic, Typography, message,
} from 'antd'
import {
  CalendarOutlined, CheckCircleOutlined, ClockCircleOutlined,
  CloseCircleOutlined, DesktopOutlined, DollarOutlined, EditOutlined, EyeOutlined, PlayCircleOutlined,
  LeftOutlined, PlusOutlined, QrcodeOutlined, ReloadOutlined, RightOutlined, RobotOutlined, TableOutlined, UserOutlined, WarningOutlined,
} from '@ant-design/icons'
import { useNavigate, useSearchParams } from 'react-router-dom'
import dayjs from 'dayjs'
import { api, money, toFormErrors, unwrap } from '../api.js'
import { useAuth } from '../auth.jsx'
import AiPackageModal from '../components/AiPackageModal.jsx'
import RowPerPageSelect from '../components/RowPerPageSelect.jsx'
import PetAvatar from '../components/PetAvatar.jsx'
import ZaloPayQrModal from '../components/ZaloPayQrModal.jsx'

const { Title, Text, Paragraph } = Typography
const WEEKDAYS = ['Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy', 'Chủ nhật']
const weekStartFor = (date) => date.startOf('day').subtract((date.day() + 6) % 7, 'day')
const WEEK_GRID_START_HOUR = 7
const WEEK_GRID_END_HOUR = 22
const WEEK_GRID_HOUR_HEIGHT = 54

export const STATUS_MAP = {
  pending: { label: 'Chờ duyệt', color: 'gold' },
  confirmed: { label: 'Đã xác nhận', color: 'blue' },
  checked_in: { label: 'Đã nhận thú', color: 'cyan' },
  in_progress: { label: 'Đang làm', color: 'processing' },
  completed: { label: 'Hoàn tất', color: 'success' },
  cancelled: { label: 'Đã hủy', color: 'default' },
}

export default function Bookings() {
  const [searchParams, setSearchParams] = useSearchParams()
  const nav = useNavigate()
  const { user } = useAuth()
  const isCustomer = user?.role === 'customer'
  const isTech = user?.role === 'technician'
  const isFrontDesk = ['receptionist', 'manager'].includes(user?.role)

  const [bookings, setBookings] = useState([])
  const [loading, setLoading] = useState(false)
  const [spaHours, setSpaHours] = useState(null)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
  const [selectedDate, setSelectedDate] = useState(null)
  const [bookingSearchInput, setBookingSearchInput] = useState('')
  const [bookingSearch, setBookingSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [detailBooking, setDetailBooking] = useState(null)
  const [detailOpen, setDetailOpen] = useState(false)
  const [viewMode, setViewMode] = useState('table') // 'table' | 'week'
  const [calendarWeekStart, setCalendarWeekStart] = useState(() => weekStartFor(dayjs()))

  const [staffFilter, setStaffFilter] = useState('')
  const [serviceTypeFilter, setServiceTypeFilter] = useState('')

  // Dữ liệu hỗ trợ tạo lịch
  const [createModalOpen, setCreateModalOpen] = useState(false)
  const [clients, setClients] = useState([])
  const [selectedClientId, setSelectedClientId] = useState(null)
  const [myPets, setMyPets] = useState([])
  const [allPets, setAllPets] = useState([])
  const [packages, setPackages] = useState([])
  const [services, setServices] = useState([])
  const [staffList, setStaffList] = useState([])
  const [quoteData, setQuoteData] = useState(null)
  const [quoting, setQuoting] = useState(false)

  // Form sửa / dời lịch
  const [editModalOpen, setEditModalOpen] = useState(false)
  const [editTarget, setEditTarget] = useState(null)
  const [editQuoteData, setEditQuoteData] = useState(null)
  const [editQuoting, setEditQuoting] = useState(false)
  const [editForm] = Form.useForm()

  // AI Modal
  const [aiPetModalOpen, setAiPetModalOpen] = useState(false)
  const [aiPetTarget, setAiPetTarget] = useState(null)

  // AI Staff Suggestion
  const [aiStaffSuggestions, setAiStaffSuggestions] = useState([])
  const [loadingAiStaff, setLoadingAiStaff] = useState(false)

  // Form hủy lịch
  const [cancelModalOpen, setCancelModalOpen] = useState(false)
  const [cancelReason, setCancelReason] = useState('')
  const [cancelTarget, setCancelTarget] = useState(null)

  // Form gán thợ
  const [assignModalOpen, setAssignModalOpen] = useState(false)
  const [selectedStaffId, setSelectedStaffId] = useState(null)

  // Thanh toán ZaloPay QR
  const [payOnCreate, setPayOnCreate] = useState('later')
  const [zpModal, setZpModal] = useState({ open: false, targetId: null, title: '', subtitle: '', amount: 0 })

  const [form] = Form.useForm()
  const weekFocusDate = selectedDate || dayjs()

  const bookingCounts = {
    all: bookings.length,
    pending: bookings.filter((b) => b.status === 'pending').length,
    confirmed: bookings.filter((b) => b.status === 'confirmed').length,
    active: bookings.filter((b) => ['checked_in', 'in_progress'].includes(b.status)).length,
    completed: bookings.filter((b) => b.status === 'completed').length,
    cancelled: bookings.filter((b) => b.status === 'cancelled').length,
  }

  const bookingStats = [
    { key: 'total', label: 'Tổng lịch', value: bookingCounts.all, tone: 'teal' },
    { key: 'pending', label: 'Chờ duyệt', value: bookingCounts.pending, tone: 'amber' },
    { key: 'confirmed', label: 'Đã xác nhận', value: bookingCounts.confirmed, tone: 'blue' },
    { key: 'active', label: 'Đang phục vụ', value: bookingCounts.active, tone: 'cyan' },
    { key: 'completed', label: 'Hoàn tất', value: bookingCounts.completed, tone: 'green' },
    { key: 'cancelled', label: 'Đã hủy', value: bookingCounts.cancelled, tone: 'slate' },
  ]

  const statusTabOptions = [
    { label: `Tất cả (${bookingCounts.all})`, value: '' },
    { label: `Chờ duyệt (${bookingCounts.pending})`, value: 'pending' },
    { label: `Đã xác nhận (${bookingCounts.confirmed})`, value: 'confirmed' },
    { label: `Đang phục vụ (${bookingCounts.active})`, value: 'active' },
    { label: `Hoàn tất (${bookingCounts.completed})`, value: 'completed' },
    { label: `Đã hủy (${bookingCounts.cancelled})`, value: 'cancelled' },
  ]

  const filteredBookings = bookings.filter((booking) => {
    if (statusFilter) {
      if (statusFilter === 'active') {
        if (!['checked_in', 'in_progress'].includes(booking.status)) return false
      } else if (booking.status !== statusFilter) {
        return false
      }
    }
    if (staffFilter && booking.staff !== staffFilter) {
      return false
    }
    if (serviceTypeFilter === 'package' && !booking.package) {
      return false
    }
    if (serviceTypeFilter === 'services' && booking.package) {
      return false
    }
    return true
  })

  const visibleBookings = filteredBookings
  const selectedPetId = Form.useWatch('pet', form)
  const selectedEditPetId = Form.useWatch('pet', editForm)
  const availablePets = isCustomer ? myPets : allPets
  const selectedPet = availablePets.find((pet) => pet.id === selectedPetId)
  const selectedEditPet = availablePets.find((pet) => pet.id === selectedEditPetId)
  const packagesForSelectedPet = selectedPet
    ? packages.filter((pkg) => pkg.species_scope === 'both' || pkg.species_scope === selectedPet.species)
    : packages
  const packagesForEditedPet = selectedEditPet
    ? packages.filter((pkg) => pkg.species_scope === 'both' || pkg.species_scope === selectedEditPet.species)
    : packages
  const servicesForSelectedPet = selectedPet
    ? services.filter((service) => service.species_scope === 'both' || service.species_scope === selectedPet.species)
    : services
  const servicesForEditedPet = selectedEditPet
    ? services.filter((service) => service.species_scope === 'both' || service.species_scope === selectedEditPet.species)
    : services

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const nextSearch = bookingSearchInput.trim()
      if (nextSearch !== bookingSearch) {
        setBookingSearch(nextSearch)
        setPage(1)
      }
    }, 300)
    return () => window.clearTimeout(timer)
  }, [bookingSearchInput, bookingSearch])

  useEffect(() => {
    let active = true
    api('/spa')
      .then((spa) => { if (active) setSpaHours(spa) })
      .catch(() => { if (active) setSpaHours(null) })
    return () => { active = false }
  }, [])

  const weekdays = ['Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy', 'Chủ nhật']
  const openingDays = Array.isArray(spaHours?.open_weekdays)
    ? spaHours.open_weekdays.map((day) => weekdays[day]).filter(Boolean).join(', ')
    : ''
  const openingHours = spaHours?.open_time && spaHours?.close_time
    ? `${spaHours.open_time.slice(0, 5)} - ${spaHours.close_time.slice(0, 5)}`
    : ''

  useEffect(() => {
    if (!selectedPet || !packages.length) return
    const selectedPackage = packages.find((pkg) => pkg.id === form.getFieldValue('package'))
    if (selectedPackage && selectedPackage.species_scope !== 'both' && selectedPackage.species_scope !== selectedPet.species) {
      form.setFieldValue('package', undefined)
      setQuoteData(null)
    }
  }, [selectedPet, packages, form])

  useEffect(() => {
    if (!selectedEditPet || !packages.length) return
    const selectedPackage = packages.find((pkg) => pkg.id === editForm.getFieldValue('package'))
    if (selectedPackage && selectedPackage.species_scope !== 'both' && selectedPackage.species_scope !== selectedEditPet.species) {
      editForm.setFieldValue('package', undefined)
      setEditQuoteData(null)
    }
  }, [selectedEditPet, packages, editForm])

  useEffect(() => {
    if (!selectedPet || !services.length) return
    const selectedIds = form.getFieldValue('services') || []
    const allowedIds = new Set(servicesForSelectedPet.map((service) => service.id))
    const compatibleIds = selectedIds.filter((id) => allowedIds.has(id))
    if (compatibleIds.length !== selectedIds.length) {
      form.setFieldValue('services', compatibleIds)
      setQuoteData(null)
    }
  }, [selectedPet, services, servicesForSelectedPet, form])

  useEffect(() => {
    if (!selectedEditPet || !services.length) return
    const selectedIds = editForm.getFieldValue('services') || []
    const allowedIds = new Set(servicesForEditedPet.map((service) => service.id))
    const compatibleIds = selectedIds.filter((id) => allowedIds.has(id))
    if (compatibleIds.length !== selectedIds.length) {
      editForm.setFieldValue('services', compatibleIds)
      setEditQuoteData(null)
    }
  }, [selectedEditPet, services, servicesForEditedPet, editForm])

  const loadBookings = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (viewMode === 'week') {
        params.append('date_from', calendarWeekStart.format('YYYY-MM-DD'))
        params.append('date_to', calendarWeekStart.add(6, 'day').format('YYYY-MM-DD'))
      } else if (selectedDate) {
        params.append('date', selectedDate.format('YYYY-MM-DD'))
      }
      if (bookingSearch.trim() && user?.role !== 'customer') {
        params.set('q', bookingSearch.trim())
      }
      params.set('page_size', '100')
      const allBookings = []
      let currentPage = 1
      while (true) {
        params.set('page', String(currentPage))
        const response = await api(`/bookings?${params.toString()}`)
        if (Array.isArray(response)) {
          allBookings.push(...response)
          break
        }
        const pageResults = response?.results || []
        allBookings.push(...pageResults)
        if (!response?.next || pageResults.length === 0) break
        currentPage += 1
      }
      setBookings(allBookings)
    } catch (e) {
      message.error(e.message || 'Không thể tải danh sách lịch hẹn')
    } finally {
      setLoading(false)
    }
  }, [selectedDate, bookingSearch, user?.role, statusFilter, viewMode, calendarWeekStart])

  useEffect(() => {
    loadBookings()
  }, [loadBookings])

  const ensureMetaLoaded = async () => {
    if (packages.length && services.length && (!isFrontDesk || staffList.length)) {
      return { petList: isCustomer ? myPets : allPets, pkgs: packages }
    }
    try {
      const loadAllTechnicians = async () => {
        const technicians = []
        let currentPage = 1
        while (true) {
          const response = await api(`/staff?role=technician&page=${currentPage}&page_size=100`)
          if (Array.isArray(response)) {
            technicians.push(...response)
            break
          }
          const pageResults = response?.results || []
          technicians.push(...pageResults)
          if (!response?.next || pageResults.length === 0) break
          currentPage += 1
        }
        return technicians
      }

      const [pkgs, svcs, stf, pts, clts] = await Promise.all([
        api('/packages'),
        api('/services'),
        !isCustomer ? loadAllTechnicians() : Promise.resolve([]),
        api('/pets'),
        !isCustomer ? api('/clients?page_size=300') : Promise.resolve([]),
      ])
      const pList = unwrap(pts)
      const pkgList = unwrap(pkgs)
      setPackages(pkgList)
      setServices(unwrap(svcs))
      setStaffList(stf)
      if (clts) setClients(unwrap(clts))
      if (isCustomer) {
        setMyPets(pList)
      } else {
        setAllPets(pList)
      }
      return { petList: pList, pkgs: pkgList }
    } catch {
      return {}
    }
  }

  useEffect(() => {
    ensureMetaLoaded()
  }, [])

  // Load danh mục khi mở modal tạo lịch
  const openCreateModal = async () => {
    form.resetFields()
    setSelectedClientId(null)
    setQuoteData(null)
    setPayOnCreate('later')
    setCreateModalOpen(true)
    return ensureMetaLoaded()
  }

  const openBookingZaloPay = (bk) => {
    setZpModal({
      open: true,
      targetId: bk.id,
      title: `Thanh toán lịch hẹn #${bk.id}`,
      subtitle: `${bk.pet_info?.name || bk.pet_name || 'Thú cưng'} · ${dayjs(bk.start_at).format('HH:mm DD/MM/YYYY')}`,
      amount: Number(bk.total_price || 0),
    })
  }

  // Mở modal sửa / dời lịch
  const openEditModal = async (bk) => {
    setEditTarget(bk)
    setEditQuoteData(null)
    await ensureMetaLoaded()
    editForm.setFieldsValue({
      pet: bk.pet,
      booking_type: bk.package ? 'package' : 'services',
      package: bk.package || undefined,
      services: bk.items?.map((i) => i.service) || [],
      start_at: dayjs(bk.start_at),
      staff: bk.staff || undefined,
      customer_note: bk.customer_note || '',
      note: bk.note_internal || '',
    })
    setEditModalOpen(true)
  }

  const handleEditQuote = async () => {
    if (!editTarget) return
    try {
      const values = await editForm.validateFields(['pet', 'booking_type', 'package', 'services', 'start_at'])
      setEditQuoting(true)
      const payload = {
        pet: values.pet,
        start_at: values.start_at.toISOString(),
        exclude_id: editTarget.id,
      }
      if (values.booking_type === 'package') {
        payload.package = values.package
      } else {
        payload.services = values.services
      }
      if (values.staff) payload.staff = values.staff

      const q = await api('/bookings/quote', { method: 'POST', body: JSON.stringify(payload) })
      setEditQuoteData(q)
    } catch (e) {
      if (e.errorFields) return
      setEditQuoteData({ feasible: false, conflict: { detail: e.message } })
    } finally {
      setEditQuoting(false)
    }
  }

  const handleUpdateBooking = async () => {
    if (!editTarget) return
    try {
      const values = await editForm.validateFields()
      setLoading(true)
      const payload = {
        pet: values.pet,
        start_at: values.start_at.toISOString(),
        customer_note: values.customer_note || '',
        note: values.note || '',
      }
      if (values.booking_type === 'package') {
        payload.package = values.package
        payload.services = []
      } else {
        payload.services = values.services
        payload.package = null
      }
      if (values.staff) payload.staff = values.staff

      const res = await api(`/bookings/${editTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      })
      message.success('Cập nhật lịch hẹn thành công!')
      setEditModalOpen(false)
      if (detailOpen && detailBooking?.id === editTarget.id) {
        setDetailBooking(res)
      }
      loadBookings()
    } catch (e) {
      const fields = toFormErrors(e)
      if (fields.length) editForm.setFields(fields)
      message.error(e.message || 'Lỗi khi cập nhật lịch hẹn')
    } finally {
      setLoading(false)
    }
  }

  // Xem chi tiết lịch hẹn
  const openDetail = async (id) => {
    try {
      const res = await api(`/bookings/${id}`)
      setDetailBooking(res)
      setDetailOpen(true)
    } catch (e) {
      message.error(e.message || 'Không thể xem chi tiết lịch hẹn')
    }
  }

  // Tự động nhận diện query params khi chuyển từ trang khác sang
  useEffect(() => {
    const zpReturn = searchParams.get('zp_return')
    const zpBookingId = searchParams.get('booking_id')
    if (zpReturn === '1' && zpBookingId) {
      const id = Number(zpBookingId)
      const apptransid = searchParams.get('apptransid') || undefined
      setSearchParams({}, { replace: true })
      api(`/bookings/${id}/zalopay/query`, {
        method: 'POST',
        body: apptransid ? { app_trans_id: apptransid } : {},
      })
        .then((res) => {
          if (res?.paid) {
            message.success('Thanh toán ZaloPay thành công! Hóa đơn trả trước đã được ghi nhận.')
          } else {
            message.info(res?.return_message || 'Đang đồng bộ trạng thái thanh toán ZaloPay.')
          }
          loadBookings()
          openDetail(id)
        })
        .catch(() => {
          loadBookings()
          openDetail(id)
        })
      return
    }

    const bookingIdParam = searchParams.get('id') || searchParams.get('booking_id')
    if (bookingIdParam) {
      openDetail(Number(bookingIdParam))
      setSearchParams({}, { replace: true })
      return
    }

    const petParam = searchParams.get('pet')
    const pkgParam = searchParams.get('package')
    if (petParam || pkgParam) {
      openCreateModal().then((meta) => {
        const availablePetList = meta?.petList || (isCustomer ? myPets : allPets) || []
        const availablePkgs = meta?.pkgs || packages || []
        const fieldsToSet = {
          booking_type: 'package',
        }
        if (pkgParam) {
          fieldsToSet.package = Number(pkgParam)
        }
        if (petParam) {
          const pId = Number(petParam)
          const petObj = availablePetList.find((p) => p.id === pId)
          if (petObj && petObj.client) {
            setSelectedClientId(petObj.client)
            form.setFieldValue('client', petObj.client)
          }
          fieldsToSet.pet = pId
          setSelectedPetId(pId)
        } else if (isCustomer && availablePetList.length > 0) {
          if (pkgParam) {
            const chosenPkg = availablePkgs.find((p) => p.id === Number(pkgParam))
            if (chosenPkg && chosenPkg.species_scope !== 'both') {
              const matchingPet = availablePetList.find((p) => p.species === chosenPkg.species_scope)
              const chosenPetId = matchingPet ? matchingPet.id : availablePetList[0].id
              fieldsToSet.pet = chosenPetId
              setSelectedPetId(chosenPetId)
            } else {
              fieldsToSet.pet = availablePetList[0].id
              setSelectedPetId(availablePetList[0].id)
            }
          } else {
            fieldsToSet.pet = availablePetList[0].id
            setSelectedPetId(availablePetList[0].id)
          }
        }
        form.setFieldsValue(fieldsToSet)
      })
      setSearchParams({}, { replace: true })
    }
  }, [searchParams])

  // Mở AI gợi ý thợ khi phân công
  const openAssignStaffModal = async (bk) => {
    setSelectedStaffId(bk.staff)
    setAssignModalOpen(true)
    setLoadingAiStaff(true)
    try {
      const res = await api('/ai/suggest-staff', {
        method: 'POST',
        body: JSON.stringify({ booking: bk.id }),
      })
      const suggestions = Array.isArray(res) ? res : (res?.suggestions || [])
      setAiStaffSuggestions(suggestions)
      if (!bk.staff && suggestions.length > 0) {
        setSelectedStaffId(suggestions[0].staff || suggestions[0].staff_id)
      }
    } catch {
      setAiStaffSuggestions([])
    } finally {
      setLoadingAiStaff(false)
    }
  }

  // Mở AI gợi ý gói cho thú cưng đang chọn trong form
  const openAiModalForSelectedPet = () => {
    const currentPetId = form.getFieldValue('pet')
    if (!currentPetId) {
      message.warning('Vui lòng chọn bé cưng ở trên trước để AI phân tích')
      return
    }
    const all = isCustomer ? myPets : allPets
    const target = all.find((p) => p.id === currentPetId)
    if (target) {
      setAiPetTarget(target)
      setAiPetModalOpen(true)
    } else {
      message.warning('Không tìm thấy thông tin bé cưng đã chọn')
    }
  }

  // Báo giá tự động khi điền xong form
  const handleQuote = async () => {
    try {
      const values = await form.validateFields(['pet', 'booking_type', 'package', 'services', 'start_at'])
      setQuoting(true)
      const payload = {
        pet: values.pet,
        start_at: values.start_at.toISOString(),
      }
      if (values.booking_type === 'package') {
        payload.package = values.package
      } else {
        payload.services = values.services
      }
      if (values.staff) payload.staff = values.staff

      const q = await api('/bookings/quote', { method: 'POST', body: JSON.stringify(payload) })
      setQuoteData(q)
    } catch (e) {
      if (e.errorFields) return
      setQuoteData({ feasible: false, conflict: { detail: e.message } })
    } finally {
      setQuoting(false)
    }
  }

  // Gửi tạo lịch
  const handleCreateBooking = async () => {
    try {
      const values = await form.validateFields()
      setLoading(true)
      const payload = {
        pet: values.pet,
        start_at: values.start_at.toISOString(),
        customer_note: values.customer_note || '',
        note: values.note || '',
      }
      if (values.booking_type === 'package') {
        payload.package = values.package
      } else {
        payload.services = values.services
      }
      if (values.staff) payload.staff = values.staff

      const created = await api('/bookings', { method: 'POST', body: JSON.stringify(payload) })
      setCreateModalOpen(false)
      loadBookings()
      if (payOnCreate === 'zalopay' && created?.id) {
        message.success('Đã tạo lịch hẹn! Vui lòng quét mã QR ZaloPay để thanh toán.')
        openBookingZaloPay(created)
      } else {
        message.success(isCustomer ? 'Đã gửi yêu cầu đặt lịch (chờ spa duyệt)!' : 'Đã tạo lịch hẹn thành công!')
      }
    } catch (e) {
      const fields = toFormErrors(e)
      if (fields.length) form.setFields(fields)
      message.error(e.message || 'Lỗi khi đặt lịch')
    } finally {
      setLoading(false)
    }
  }

  // Thao tác vòng đời lịch hẹn
  const handleAction = async (actionPath, payload = {}) => {
    if (!detailBooking) return
    try {
      setLoading(true)
      const res = await api(`/bookings/${detailBooking.id}/${actionPath}`, {
        method: 'POST',
        body: JSON.stringify(payload),
      })
      message.success('Thao tác thành công!')
      setDetailBooking(res)
      loadBookings()
    } catch (e) {
      message.error(e.message || 'Thao tác không thành công')
    } finally {
      setLoading(false)
    }
  }

  // Hủy lịch
  const submitCancel = async () => {
    if (!cancelReason.trim()) {
      message.warning('Vui lòng nhập lý do hủy lịch')
      return
    }
    try {
      await api(`/bookings/${cancelTarget.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: cancelReason }),
      })
      message.success('Đã hủy lịch hẹn')
      setCancelModalOpen(false)
      setCancelReason('')
      if (detailOpen) setDetailOpen(false)
      loadBookings()
    } catch (e) {
      message.error(e.message || 'Không thể hủy lịch')
    }
  }

  // Giao thợ
  const submitAssign = async () => {
    if (!selectedStaffId) {
      message.warning('Vui lòng chọn kỹ thuật viên')
      return
    }
    await handleAction('assign-staff', { staff: selectedStaffId })
    setAssignModalOpen(false)
  }

  const columns = [
    {
      title: 'Giờ hẹn',
      dataIndex: 'start_at',
      width: 140,
      render: (time) => (
        <div>
          <div><Text strong>{dayjs(time).format('HH:mm')}</Text></div>
          <Text type="secondary" style={{ fontSize: 12 }}>{dayjs(time).format('DD/MM/YYYY')}</Text>
        </div>
      ),
    },
    {
      title: 'Khách hàng',
      key: 'client',
      render: (_, b) => (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Avatar
            style={{
              background: '#0f8b8d',
              color: '#fff',
              fontWeight: 600,
              flexShrink: 0,
            }}
            icon={<UserOutlined />}
          />
          <div>
            <a
              style={{ fontWeight: 600, color: '#0b3d3f', fontSize: 14, cursor: 'pointer' }}
              onClick={(e) => {
                e.stopPropagation()
                nav(`/app/khach-hang?q=${encodeURIComponent(b.client_info?.phone || b.client_info?.full_name || '')}`)
              }}
              title="Bấm để xem hồ sơ chủ nuôi"
            >
              {b.client_info?.full_name || (isCustomer ? (user?.full_name || 'Bạn') : 'Khách vãng lai')}
            </a>
            {b.pet_info?.name && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 3 }}>
                <PetAvatar species={b.pet_info?.species} size={18} />
                <span style={{ fontSize: 13, fontWeight: 600, color: '#0f766e' }}>
                  {b.pet_info?.name}
                </span>
                <span style={{ fontSize: 12, color: '#64748b' }}>
                  ({b.pet_info?.species === 'dog' ? 'Chó' : 'Mèo'}{b.pet_info?.size_class ? ` · ${b.pet_info.size_class}` : ''}{b.pet_info?.breed ? ` · ${b.pet_info.breed}` : ''})
                </span>
              </div>
            )}
          </div>
        </div>
      ),
    },
    {
      title: 'Dịch vụ / Gói',
      key: 'service',
      render: (_, b) => (
        <div>
          {b.package_name ? (
            <Tag color="cyan">Gói: {b.package_name}</Tag>
          ) : (
            <Text>{b.items?.map((i) => i.service_name).join(', ') || 'Dịch vụ lẻ'}</Text>
          )}
          <div style={{ marginTop: 2 }}>
            <Text strong style={{ color: '#0f8b8d', fontSize: 13 }}>{money(b.total_price)}</Text>
          </div>
        </div>
      ),
    },
    {
      title: 'KTV phụ trách',
      key: 'staff',
      render: (_, b) => {
        if (!b.staff_name && !b.staff) {
          return <Text type="secondary">Chưa giao</Text>
        }
        return (
          <div
            style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: b.staff ? 'pointer' : 'default' }}
            onClick={(e) => {
              if (b.staff) {
                e.stopPropagation()
                nav(`/app/nhan-su?staff_id=${b.staff}`)
              }
            }}
            title={b.staff ? 'Bấm để xem hồ sơ nhân sự' : ''}
          >
            <Avatar
              size={30}
              style={{
                background: '#0f8b8d',
                color: '#fff',
                fontWeight: 600,
                flexShrink: 0,
              }}
              icon={<UserOutlined />}
            />
            <span
              style={{
                fontWeight: 600,
                color: b.staff ? '#0f766e' : '#334155',
                fontSize: 13,
                cursor: b.staff ? 'pointer' : 'default',
              }}
            >
              {b.staff_name || 'Kỹ thuật viên'}
            </span>
          </div>
        )
      },
    },
    {
      title: 'Trạng thái',
      dataIndex: 'status',
      width: 130,
      render: (st) => {
        const s = STATUS_MAP[st] || { label: st, color: 'default' }
        return <Badge status={s.color === 'processing' ? 'processing' : undefined}><Tag color={s.color}>{s.label}</Tag></Badge>
      },
    },
    {
      title: 'Thao tác',
      key: 'act',
      width: 230,
      align: 'center',
      render: (_, b) => (
        <Space size={6} wrap={false} onClick={(e) => e.stopPropagation()}>
          <Button
            size="small"
            icon={<EyeOutlined />}
            onClick={(e) => { e.stopPropagation(); openDetail(b.id) }}
            className="booking-row-action booking-row-action-view"
          >
            Chi tiết
          </Button>
          {['pending', 'confirmed'].includes(b.status) && !isTech && (
            <Button
              type="text"
              size="small"
              icon={<EditOutlined />}
              onClick={(e) => { e.stopPropagation(); openEditModal(b) }}
              className="booking-row-action booking-row-action-edit"
            >
              Sửa
            </Button>
          )}
          {b.invoice && (
            <Button
              size="small"
              icon={<DollarOutlined />}
              onClick={(e) => { e.stopPropagation(); nav(`/app/hoa-don?id=${b.invoice.id}`) }}
              className="booking-row-action booking-row-action-invoice"
            >
              {b.invoice.status === 'paid' ? 'HĐ (Đã TT)' : 'Xem HĐ'}
            </Button>
          )}
          {(!b.invoice || b.invoice.status === 'unpaid') && !['cancelled', 'completed'].includes(b.status) && (isCustomer || isFrontDesk) && (
            <Button
              size="small"
              icon={<QrcodeOutlined />}
              onClick={(e) => { e.stopPropagation(); openBookingZaloPay(b) }}
              className="booking-row-action"
              style={{ color: '#0068ff', borderColor: '#91caff' }}
            >
              ZaloPay
            </Button>
          )}
          {b.status === 'completed' && !b.invoice && isFrontDesk && (
            <Button
              type="primary"
              size="small"
              icon={<DollarOutlined />}
              onClick={(e) => { e.stopPropagation(); nav(`/app/hoa-don?booking_id=${b.id}`) }}
              className="booking-row-action booking-row-action-invoice"
            >
              Lập HĐ
            </Button>
          )}
        </Space>
      ),
    },
  ]

  return (
    <div>
      <div style={{ marginBottom: 16 }}>
        <Title level={3} style={{ margin: 0, color: '#0b3d3f' }}>
          {isCustomer ? 'Lịch Hẹn Của Tôi' : isTech ? 'Lịch Hẹn Được Phân Công' : 'Quản Lý Lịch Hẹn Spa'}
        </Title>
        <Paragraph type="secondary" style={{ margin: 0 }}>
          Theo dõi tiến trình tiếp nhận, chăm sóc và thanh toán theo thời gian thực (Bấm vào dòng để xem chi tiết)
        </Paragraph>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 12 }}>
        <Segmented
          value={viewMode}
          onChange={(val) => {
            setViewMode(val)
            setPage(1)
          }}
          options={[
            { label: 'Danh sách', value: 'table', icon: <TableOutlined /> },
            { label: 'Lịch tuần', value: 'week', icon: <CalendarOutlined /> },
          ]}
        />

        <Space wrap size={10}>
          <Button icon={<ReloadOutlined />} onClick={loadBookings}>Làm mới</Button>
          {isFrontDesk && (
            <Button
              type="primary"
              ghost
              icon={<DesktopOutlined />}
              onClick={() => nav('/app/bang-le-tan')}
            >
              Bảng Lễ Tân Điều Phối
            </Button>
          )}
          {!isTech && (
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={openCreateModal}
              style={{ background: '#0f8b8d', borderColor: '#0f8b8d', fontWeight: 600, height: 38 }}
            >
              {isCustomer ? 'Đặt lịch ngay' : 'Tạo lịch mới'}
            </Button>
          )}
        </Space>
      </div>

      <div className="booking-overview-heading">
        <Text strong className="booking-overview-title">Tổng quan lịch hẹn</Text>
        <Text className="booking-overview-period">
          {viewMode === 'week'
            ? `${calendarWeekStart.format('DD/MM')} – ${calendarWeekStart.add(6, 'day').format('DD/MM/YYYY')}`
            : selectedDate
              ? selectedDate.format('DD/MM/YYYY')
              : 'Tất cả ngày'}
        </Text>
      </div>
      <div className="booking-overview" aria-label="Thống kê lịch hẹn">
        {bookingStats.map((stat) => (
          <Card key={stat.key} size="small" loading={loading} className={`booking-overview-card booking-overview-${stat.tone}`}>
            <Statistic title={stat.label} value={stat.value} />
          </Card>
        ))}
      </div>

      {viewMode === 'table' && (
        <div
          style={{
            background: '#fff',
            padding: '12px 16px',
            borderRadius: 10,
            border: '1px solid #e8f0f0',
            marginBottom: 12,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <Space wrap size={10} style={{ flex: 1 }}>
            {user?.role !== 'customer' && (
              <Input.Search
                placeholder="Tìm thú cưng, khách hàng, số điện thoại..."
                allowClear
                value={bookingSearchInput}
                onChange={(e) => {
                  setBookingSearchInput(e.target.value)
                  if (!e.target.value && bookingSearch) {
                    setPage(1)
                    setBookingSearch('')
                  }
                }}
                onSearch={(v) => {
                  setPage(1)
                  setBookingSearch(v ? v.trim() : '')
                }}
                style={{ width: 280 }}
              />
            )}

            <DatePicker
              value={selectedDate}
              onChange={(date) => {
                setSelectedDate(date)
                setPage(1)
              }}
              allowClear
              format="DD/MM/YYYY"
              placeholder="Chọn ngày hẹn"
              style={{ width: 145 }}
            />

            {!isCustomer && staffList.length > 0 && (
              <Select
                placeholder="KTV phụ trách"
                allowClear
                value={staffFilter || undefined}
                onChange={(val) => {
                  setStaffFilter(val || '')
                  setPage(1)
                }}
                style={{ width: 165 }}
                options={staffList.map((st) => ({
                  value: st.id,
                  label: st.full_name || st.username,
                }))}
              />
            )}

            <Select
              placeholder="Hình thức dịch vụ"
              allowClear
              value={serviceTypeFilter || undefined}
              onChange={(val) => {
                setServiceTypeFilter(val || '')
                setPage(1)
              }}
              style={{ width: 155 }}
              options={[
                { value: 'package', label: '📦 Gói combo' },
                { value: 'services', label: '✂️ Dịch vụ lẻ' },
              ]}
            />

            <Segmented
              value={statusFilter}
              onChange={(val) => {
                setStatusFilter(val)
                setPage(1)
              }}
              options={statusTabOptions}
            />
          </Space>

          <div>
            <RowPerPageSelect value={pageSize} onChange={(ps) => { setPageSize(ps); setPage(1); }} />
          </div>
        </div>
      )}

      {viewMode === 'week' ? (
        <Card className="booking-week-card">
          <div className="booking-week-header">
            <div>
              <Text strong className="booking-week-title">Lịch tuần</Text>
              <div className="booking-week-range">
                <CalendarOutlined />
                <span>
                  {calendarWeekStart.format('DD/MM/YYYY')} — {calendarWeekStart.add(6, 'day').format('DD/MM/YYYY')}
                </span>
              </div>
            </div>
            <Space>
              <Button aria-label="Tuần trước" icon={<LeftOutlined />} onClick={() => setCalendarWeekStart((week) => week.subtract(7, 'day'))} />
              <Button onClick={() => {
                const currentWeek = weekStartFor(dayjs())
                setCalendarWeekStart(currentWeek)
                setSelectedDate(dayjs())
              }}>Tuần này</Button>
              <Button aria-label="Tuần sau" icon={<RightOutlined />} onClick={() => setCalendarWeekStart((week) => week.add(7, 'day'))} />
            </Space>
          </div>
          <div className="booking-calendar-scroll">
            <div className="booking-calendar-week booking-calendar-week-timed">
              <div className="booking-calendar-time-heading">Giờ</div>
              {WEEKDAYS.map((weekday, index) => {
                const date = calendarWeekStart.add(index, 'day')
                const isToday = date.isSame(dayjs(), 'day')
                const isSelected = date.isSame(weekFocusDate, 'day')
                const count = visibleBookings.filter((booking) => dayjs(booking.start_at).isSame(date, 'day')).length
                return (
                  <button
                    type="button"
                    key={weekday}
                    className={`booking-calendar-day-heading${isToday ? ' is-today' : ''}${isSelected ? ' is-selected' : ''}`}
                    onClick={() => setSelectedDate(date)}
                  >
                    <div className="booking-calendar-heading-main">
                      <span>{weekday}</span>
                      <div className="booking-calendar-date-line">
                        <strong>{date.format('DD/MM')}</strong>
                        {isToday && <em>Hôm nay</em>}
                      </div>
                    </div>
                    <small>{count} lịch hẹn</small>
                  </button>
                )
              })}

              <div className="booking-calendar-time-axis">
                {Array.from({ length: WEEK_GRID_END_HOUR - WEEK_GRID_START_HOUR }, (_, hourIndex) => (
                  <span key={hourIndex} style={{ top: hourIndex * WEEK_GRID_HOUR_HEIGHT - 8 }}>
                    {String(WEEK_GRID_START_HOUR + hourIndex).padStart(2, '0')}:00
                  </span>
                ))}
              </div>

              {WEEKDAYS.map((weekday, index) => {
                const date = calendarWeekStart.add(index, 'day')
                const dayKey = date.format('YYYY-MM-DD')
                const dayBookings = visibleBookings
                  .filter((booking) => dayjs(booking.start_at).format('YYYY-MM-DD') === dayKey)
                  .sort((a, b) => dayjs(a.start_at).valueOf() - dayjs(b.start_at).valueOf())
                return (
                  <div className="booking-calendar-day-column" key={dayKey} onClick={() => setSelectedDate(date)}>
                    {Array.from({ length: WEEK_GRID_END_HOUR - WEEK_GRID_START_HOUR }, (_, hourIndex) => (
                      <div className="booking-calendar-hour-line" key={hourIndex} style={{ top: hourIndex * WEEK_GRID_HOUR_HEIGHT }} />
                    ))}
                    {dayBookings.map((booking) => {
                      const start = dayjs(booking.start_at)
                      const end = dayjs(booking.end_at)
                      const offsetMinutes = start.hour() * 60 + start.minute() - WEEK_GRID_START_HOUR * 60
                      const durationMinutes = Math.max(15, end.diff(start, 'minute'))
                      const top = Math.max(0, offsetMinutes / 60 * WEEK_GRID_HOUR_HEIGHT)
                      const bottom = Math.min(
                        (WEEK_GRID_END_HOUR - WEEK_GRID_START_HOUR) * WEEK_GRID_HOUR_HEIGHT,
                        (offsetMinutes + durationMinutes) / 60 * WEEK_GRID_HOUR_HEIGHT,
                      )
                      if (bottom <= top) return null
                      return (
                        <button
                          type="button"
                          key={booking.id}
                          className={`booking-calendar-timed-event booking-week-event-${booking.status}`}
                          style={{ top, height: Math.max(30, bottom - top) }}
                          title={`${dayjs(booking.start_at).format('HH:mm')} · ${booking.pet_info?.name || 'Thú cưng'} · ${STATUS_MAP[booking.status]?.label || booking.status}`}
                          onClick={(event) => {
                            event.stopPropagation()
                            openDetail(booking.id)
                          }}
                        >
                          <strong>{start.format('HH:mm')} · {booking.pet_info?.name || 'Thú cưng'}</strong>
                          <span>
                            {booking.package_name || booking.items?.map((item) => item.service_name).join(', ') || 'Dịch vụ spa'}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )
              })}
            </div>
          </div>
          <div className="booking-week-footer">
            <Text type="secondary">Bấm một lịch hẹn để xem chi tiết. Chọn ngày để đặt lịch cho ngày đó.</Text>
            {!isTech && (
              <Button type="primary" icon={<PlusOutlined />} onClick={() => {
                openCreateModal().then(() => form.setFieldsValue({ start_at: weekFocusDate.hour(9).minute(0) }))
              }}>
                Đặt lịch ngày {weekFocusDate.format('DD/MM')}
              </Button>
            )}
          </div>
        </Card>
      ) : (
        <Card bodyStyle={{ padding: 0 }} style={{ borderRadius: 16, overflow: 'hidden' }}>
          <Table
            dataSource={visibleBookings}
            columns={columns}
            rowKey="id"
            loading={loading}
            scroll={{ x: 'max-content' }}
            rowClassName={() => 'clickable-row'}
            onRow={(record) => ({
              onClick: () => openDetail(record.id),
              style: { cursor: 'pointer' },
            })}
            pagination={{
              position: ['bottomRight'],
              current: page,
              pageSize: pageSize,
              showSizeChanger: false,
              showTotal: (total, range) => `${range[0]}-${range[1]} / ${total} lịch hẹn`,
              onChange: (p) => setPage(p),
            }}
            locale={{ emptyText: <Empty description={statusFilter ? 'Không có lịch nào khớp trạng thái đã chọn.' : 'Không có lịch hẹn nào trong khoảng thời gian đã chọn.'} /> }}
          />
        </Card>
      )}

      {/* ===== DRAWER CHI TIẾT LỊCH HẸN ===== */}
      <Drawer
        title={detailBooking ? `Chi tiết lịch hẹn #${detailBooking.id}` : ''}
        placement="right"
        width={580}
        onClose={() => setDetailOpen(false)}
        open={detailOpen}
        extra={
          detailBooking && (
            <Tag color={STATUS_MAP[detailBooking.status]?.color}>
              {STATUS_MAP[detailBooking.status]?.label}
            </Tag>
          )
        }
      >
        {detailBooking && (
          <Space direction="vertical" style={{ width: '100%' }} size="large">
            {/* Cảnh báo an toàn cho KTV / Lễ tân */}
            {detailBooking.pet_info?.safety_note && (
              <Alert
                type="warning"
                showIcon
                icon={<WarningOutlined />}
                message={<Text strong style={{ color: '#d97706' }}>Cảnh báo an toàn kỹ thuật viên</Text>}
                description={detailBooking.pet_info.safety_note}
              />
            )}

            {detailBooking.pet_info?.allergy_note && detailBooking.pet_info.allergy_note !== 'Không' && (
              <Alert
                type="error"
                showIcon
                message="Lưu ý dị ứng của thú cưng"
                description={detailBooking.pet_info.allergy_note}
              />
            )}

            {/* Thông tin chính */}
            <Descriptions bordered column={1} size="small">
              <Descriptions.Item label="Bé cưng">
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <PetAvatar species={detailBooking.pet_info?.species} size={40} />
                  <div>
                    <a
                      style={{ fontWeight: 700, color: '#0f8b8d', cursor: 'pointer', fontSize: 15 }}
                      onClick={() => { setDetailOpen(false); nav(`/app/thu-cung?q=${detailBooking.pet_info?.name}`) }}
                      title="Xem hồ sơ chi tiết bé cưng này"
                    >
                      {detailBooking.pet_info?.name}
                    </a> ({detailBooking.pet_info?.species === 'dog' ? 'Chó' : 'Mèo'} - {detailBooking.pet_info?.breed || 'Chưa rõ giống'})
                    <div><Tag color="cyan">Size: {detailBooking.pet_info?.size_class}</Tag></div>
                  </div>
                </div>
              </Descriptions.Item>
              <Descriptions.Item label="Tiêm phòng">
                {detailBooking.pet_info?.vaccinations?.length ? (
                  <Tag color="green">Đã tiêm phòng</Tag>
                ) : (
                  <Tag color="gold">Chưa tiêm phòng</Tag>
                )}
              </Descriptions.Item>
              <Descriptions.Item label="Chủ thú">
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Avatar style={{ background: '#0f8b8d', flexShrink: 0 }} icon={<UserOutlined />} size={32} />
                  <div>
                    <a
                      style={{ fontWeight: 600, color: '#0b3d3f', cursor: 'pointer' }}
                      onClick={() => {
                        setDetailOpen(false)
                        nav(`/app/khach-hang?q=${encodeURIComponent(detailBooking.client_info?.phone || detailBooking.client_info?.full_name || '')}`)
                      }}
                      title="Xem hồ sơ chủ nuôi"
                    >
                      {detailBooking.client_info?.full_name || 'Khách vãng lai'}
                    </a>
                    {detailBooking.client_info?.phone && (
                      <div>
                        <Text type="secondary" style={{ fontSize: 12 }}>📞 {detailBooking.client_info?.phone}</Text>
                      </div>
                    )}
                  </div>
                </div></Descriptions.Item>
              <Descriptions.Item label="Khung giờ">
                {dayjs(detailBooking.start_at).format('HH:mm DD/MM/YYYY')} - {dayjs(detailBooking.end_at).format('HH:mm')}
              </Descriptions.Item>
              <Descriptions.Item label="Kỹ thuật viên phụ trách">
                {detailBooking.staff_name || 'Chưa phân công'}
                {isFrontDesk && detailBooking.status in { pending: 1, confirmed: 1, checked_in: 1 } && (
                  <Button type="link" size="small" icon={<RobotOutlined />} onClick={() => openAssignStaffModal(detailBooking)}>
                    Đổi KTV (Gợi ý AI)
                  </Button>
                )}
              </Descriptions.Item>
              <Descriptions.Item label="Tổng tiền">{money(detailBooking.total_price)}</Descriptions.Item>
              <Descriptions.Item label="Ghi chú của khách">
                {detailBooking.customer_note?.trim() || <Text type="secondary">Không có ghi chú</Text>}
              </Descriptions.Item>
              {detailBooking.note_internal && (
                <Descriptions.Item label="Ghi chú nội bộ">{detailBooking.note_internal}</Descriptions.Item>
              )}
            </Descriptions>

            {/* Các bước dịch vụ trong lịch */}
            <Card size="small" title="Quy trình dịch vụ thực hiện">
              {detailBooking.items?.map((it) => (
                <div key={it.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid #f0f0f0' }}>
                  <div>
                    <Text strong>{it.service_name}</Text>
                    {it.resource_name && <div><Tag color="purple">Tại: {it.resource_name}</Tag></div>}
                  </div>
                  <div>
                    <Text type="secondary">{dayjs(it.start_at).format('HH:mm')} - {dayjs(it.end_at).format('HH:mm')}</Text>
                    <div style={{ textAlign: 'right', fontWeight: 600 }}>{money(it.unit_price)}</div>
                  </div>
                </div>
              ))}
            </Card>

            {/* Hóa đơn đính kèm / Thanh toán trực tuyến */}
            {detailBooking.invoice ? (
              <Card size="small" title="Thông tin Hóa đơn thanh toán" style={{ background: '#f0fdfa', borderColor: '#99f6e4' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <Text strong style={{ fontSize: 15 }}>HĐ: {detailBooking.invoice.invoice_no}</Text>
                    <div>
                      Tổng tiền: <Text strong style={{ color: '#0f8b8d', fontSize: 16 }}>{money(detailBooking.invoice.total)}</Text>
                      {detailBooking.invoice.payment_method === 'zalopay' && (
                        <Tag color="blue" style={{ marginLeft: 8 }}>ZaloPay</Tag>
                      )}
                    </div>
                  </div>
                  <Space>
                    <Tag color={detailBooking.invoice.status === 'paid' ? 'success' : 'gold'}>
                      {detailBooking.invoice.status === 'paid' ? 'Đã thu tiền' : 'Chưa thu tiền'}
                    </Tag>
                    {detailBooking.invoice.status === 'unpaid' && (isCustomer || isFrontDesk) && (
                      <Button
                        type="primary"
                        size="small"
                        icon={<QrcodeOutlined />}
                        onClick={() => openBookingZaloPay(detailBooking)}
                        style={{ background: '#0068ff', borderColor: '#0068ff' }}
                      >
                        Thanh toán QR ZaloPay
                      </Button>
                    )}
                    <Button
                      type="primary"
                      size="small"
                      icon={<DollarOutlined />}
                      onClick={() => { setDetailOpen(false); nav(`/app/hoa-don?id=${detailBooking.invoice.id}`) }}
                      style={{ background: '#0f8b8d', borderColor: '#0f8b8d' }}
                    >
                      Xem hóa đơn & In
                    </Button>
                  </Space>
                </div>
              </Card>
            ) : detailBooking.status === 'completed' && isFrontDesk ? (
              <Card size="small" style={{ background: '#fffbeb', borderColor: '#fde68a' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <Text strong style={{ color: '#b45309' }}>Lịch hẹn hoàn tất — Chưa có hóa đơn</Text>
                    <div style={{ fontSize: 12, color: '#78350f' }}>Lập phiếu hóa đơn để ghi nhận thu ngân</div>
                  </div>
                  <Button
                    type="primary"
                    icon={<DollarOutlined />}
                    onClick={() => { setDetailOpen(false); nav(`/app/hoa-don?booking_id=${detailBooking.id}`) }}
                    style={{ background: '#d97706', borderColor: '#d97706', fontWeight: 600 }}
                  >
                    Lập hóa đơn & Thu tiền
                  </Button>
                </div>
              </Card>
            ) : !['cancelled', 'completed'].includes(detailBooking.status) && (isCustomer || isFrontDesk) ? (
              <Card size="small" style={{ background: '#eff6ff', borderColor: '#bfdbfe' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <Text strong style={{ color: '#1d4ed8' }}>Thanh toán trước qua ZaloPay</Text>
                    <div style={{ fontSize: 12, color: '#1e40af' }}>
                      Quét mã QR ZaloPay để thanh toán ngay {money(detailBooking.total_price)} cho lịch hẹn này
                    </div>
                  </div>
                  <Button
                    type="primary"
                    icon={<QrcodeOutlined />}
                    onClick={() => openBookingZaloPay(detailBooking)}
                    style={{ background: '#0068ff', borderColor: '#0068ff', fontWeight: 600 }}
                  >
                    Thanh toán QR ZaloPay
                  </Button>
                </div>
              </Card>
            ) : null}

            {/* CÁC NÚT ĐIỀU HƯỚNG VÒNG ĐỜI TRẠNG THÁI */}
            <Card size="small" title="Thao tác chuyển trạng thái">
              <Space wrap>
                {/* Lễ tân duyệt lịch */}
                {isFrontDesk && detailBooking.status === 'pending' && (
                  <Button type="primary" icon={<CheckCircleOutlined />} onClick={() => handleAction('confirm')}>
                    Duyệt lịch hẹn
                  </Button>
                )}

                {/* Lễ tân Check-in nhận thú */}
                {isFrontDesk && detailBooking.status === 'confirmed' && (
                  <Button type="primary" style={{ background: '#0f8b8d' }} icon={<CheckCircleOutlined />} onClick={() => handleAction('check-in')}>
                    Check-in nhận thú
                  </Button>
                )}

                {/* KTV hoặc Quản lý bắt đầu làm */}
                {(isTech || user?.role === 'manager') && detailBooking.status === 'checked_in' && (
                  <Button type="primary" icon={<PlayCircleOutlined />} onClick={() => handleAction('start')}>
                    Bắt đầu thực hiện
                  </Button>
                )}

                {/* KTV hoặc Quản lý hoàn tất */}
                {(isTech || user?.role === 'manager') && detailBooking.status === 'in_progress' && (
                  <Button type="primary" style={{ background: '#10b981' }} icon={<CheckCircleOutlined />} onClick={() => handleAction('complete')}>
                    Hoàn tất dịch vụ
                  </Button>
                )}

                {/* Lễ tân trả thú */}
                {isFrontDesk && detailBooking.status === 'completed' && !detailBooking.checked_out_at && (
                  <Button type="primary" icon={<ClockCircleOutlined />} onClick={() => handleAction('check-out')}>
                    Bàn giao trả thú
                  </Button>
                )}

                {/* Nút sửa / dời lịch */}
                {['pending', 'confirmed'].includes(detailBooking.status) && !isTech && (
                  <Button icon={<EditOutlined />} onClick={() => openEditModal(detailBooking)}>
                    Sửa / Dời lịch
                  </Button>
                )}

                {/* Nút hủy lịch */}
                {['pending', 'confirmed'].includes(detailBooking.status) && (
                  <Button danger icon={<CloseCircleOutlined />} onClick={() => { setCancelTarget(detailBooking); setCancelModalOpen(true) }}>
                    Hủy lịch
                  </Button>
                )}
              </Space>
            </Card>

            {/* Lịch sử trạng thái */}
            {detailBooking.logs?.length > 0 && (
              <Card size="small" title="Nhật ký chuyển trạng thái">
                <Timeline
                  items={detailBooking.logs.map((l) => ({
                    children: (
                      <div>
                        <Text strong>{STATUS_MAP[l.to_status]?.label || l.to_status}</Text>
                        <Text type="secondary" style={{ fontSize: 12, marginLeft: 8 }}>
                          {dayjs(l.changed_at).format('HH:mm DD/MM')} {l.changed_by ? `bởi ${l.changed_by}` : ''}
                        </Text>
                        {l.reason && <div><Text type="secondary">Lý do: {l.reason}</Text></div>}
                      </div>
                    ),
                  }))}
                />
              </Card>
            )}
          </Space>
        )}
      </Drawer>

      {/* ===== MODAL ĐẶT LỊCH HẸN ===== */}
      <Modal
        centered
        title={isCustomer ? 'Đặt Lịch Chăm Sóc Cho Bé' : 'Tạo Lịch Hẹn Mới Tại Quầy'}
        open={createModalOpen}
        onCancel={() => setCreateModalOpen(false)}
        width={700}
        footer={[
          <Button key="back" onClick={() => setCreateModalOpen(false)}>Hủy</Button>,
          <Button key="quote" loading={quoting} onClick={handleQuote}>Kiểm tra chỗ & Báo giá</Button>,
          <Button key="submit" type="primary" loading={loading} onClick={handleCreateBooking}>
            {payOnCreate === 'zalopay' ? 'Đặt lịch & Tạo QR ZaloPay' : 'Xác nhận đặt'}
          </Button>,
        ]}
      >
        <Form form={form} layout="vertical" initialValues={{ booking_type: 'package' }}>
          {!isCustomer ? (
            <>
              <Row gutter={12}>
                <Col span={12}>
                  <Form.Item
                    name="client"
                    label="Chọn khách hàng"
                    rules={[{ required: true, message: 'Vui lòng chọn khách hàng' }]}
                  >
                    <Select
                      showSearch
                      placeholder="Tìm theo tên hoặc SĐT khách..."
                      optionFilterProp="searchStr"
                      filterOption={(input, opt) => (opt?.searchStr ?? '').toLowerCase().includes(input.toLowerCase())}
                      value={selectedClientId}
                      onChange={(val) => {
                        setSelectedClientId(val)
                        form.setFieldValue('client', val)
                        form.setFieldValue('pet', undefined)
                        setQuoteData(null)
                        const cPets = allPets.filter((p) => p.client === val && p.is_active !== false)
                        if (cPets.length === 1) {
                          form.setFieldValue('pet', cPets[0].id)
                        }
                      }}
                      options={clients.map((c) => ({
                        value: c.id,
                        searchStr: `${c.full_name} ${c.phone || ''}`,
                        label: (
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span>
                              <Avatar style={{ background: '#0f8b8d', marginRight: 6 }} icon={<UserOutlined />} size={18} />
                              <strong>{c.full_name}</strong> {c.phone ? `(${c.phone})` : ''}
                            </span>
                            <Tag color="cyan" style={{ margin: 0, fontSize: 11 }}>
                              {allPets.filter((p) => p.client === c.id && p.is_active !== false).length} bé
                            </Tag>
                          </div>
                        ),
                      }))}
                    />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item
                    name="pet"
                    label={
                      <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center' }}>
                        <span>Chọn bé cưng</span>
                        <Button
                          type="link"
                          size="small"
                          icon={<RobotOutlined />}
                          onClick={openAiModalForSelectedPet}
                          disabled={!selectedPetId}
                          style={{ padding: 0, height: 'auto', color: '#0f8b8d', fontWeight: 600 }}
                        >
                          AI Gợi ý gói
                        </Button>
                      </div>
                    }
                    rules={[{ required: true, message: 'Vui lòng chọn thú cưng' }]}
                  >
                    <Select
                      placeholder={selectedClientId ? 'Chọn bé cưng của khách...' : 'Chọn khách hàng trước...'}
                      disabled={!selectedClientId}
                      onChange={() => setQuoteData(null)}
                      options={(allPets.filter((p) => p.client === selectedClientId && p.is_active !== false)).map((p) => ({
                        value: p.id,
                        label: (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <PetAvatar species={p.species} size={20} />
                            <span>
                              <strong>{p.name}</strong> ({p.species === 'dog' ? 'Chó' : 'Mèo'} - {p.breed || 'chưa rõ'}) [Size: {p.size_class || '—'}]
                            </span>
                          </div>
                        ),
                      }))}
                    />
                  </Form.Item>
                </Col>
              </Row>
              {selectedClientId && allPets.filter((p) => p.client === selectedClientId && p.is_active !== false).length === 0 && (
                <Alert
                  type="warning"
                  showIcon
                  style={{ marginBottom: 16, borderRadius: 8 }}
                  message="Khách hàng này chưa có thú cưng đăng ký"
                  description="Vui lòng thêm thú cưng trong mục Quản lý Khách hàng trước khi đặt lịch tại quầy."
                />
              )}
            </>
          ) : (
            <Form.Item
              name="pet"
              label={
                <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center' }}>
                  <span>Chọn bé cưng</span>
                  <Button
                    type="link"
                    size="small"
                    icon={<RobotOutlined />}
                    onClick={openAiModalForSelectedPet}
                    disabled={!selectedPetId}
                    style={{ padding: 0, height: 'auto', color: '#0f8b8d', fontWeight: 600 }}
                  >
                    AI Gợi ý gói cho bé này
                  </Button>
                </div>
              }
              rules={[{ required: true, message: 'Vui lòng chọn thú cưng' }]}
            >
              <Select
                placeholder="Chọn thú cưng của bạn"
                onChange={() => setQuoteData(null)}
                options={myPets.map((p) => ({
                  value: p.id,
                  label: (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <PetAvatar species={p.species} size={20} />
                      <span>
                        <strong>{p.name}</strong> ({p.species === 'dog' ? 'Chó' : 'Mèo'} - {p.breed || 'chưa rõ'}) [Size: {p.size_class || '—'}]
                      </span>
                    </div>
                  ),
                }))}
              />
            </Form.Item>
          )}

          <Form.Item name="booking_type" label="Hình thức dịch vụ">
            <Radio.Group onChange={() => { form.setFieldsValue({ package: undefined, services: undefined }); setQuoteData(null) }}>
              <Radio.Button value="package">Đặt theo Gói combo</Radio.Button>
              <Radio.Button value="services">Chọn Dịch vụ lẻ</Radio.Button>
            </Radio.Group>
          </Form.Item>

          <Form.Item
            noStyle
            shouldUpdate={(prev, cur) => prev.booking_type !== cur.booking_type}
          >
            {({ getFieldValue }) =>
              getFieldValue('booking_type') === 'package' ? (
                <Form.Item name="package" label="Chọn gói chăm sóc" rules={[{ required: true, message: 'Chọn gói' }]}>
                  <Select
                    placeholder="Chọn gói chăm sóc"
                    disabled={!selectedPet}
                    notFoundContent={selectedPet ? 'Không có gói phù hợp với loài thú cưng này' : 'Vui lòng chọn thú cưng trước'}
                    options={packagesForSelectedPet.map((pkg) => ({
                      value: pkg.id,
                      label: `${pkg.name} — ${pkg.items.map((i) => i.service_name).join(' + ')}`,
                    }))}
                  />
                </Form.Item>
              ) : (
                <Form.Item name="services" label="Chọn một hoặc nhiều dịch vụ" rules={[{ required: true, message: 'Chọn dịch vụ' }]}>
                  <Select
                    mode="multiple"
                    placeholder="Chọn các dịch vụ"
                    disabled={!selectedPet}
                    notFoundContent={selectedPet ? 'Không có dịch vụ phù hợp với loài thú cưng này' : 'Vui lòng chọn thú cưng trước'}
                    options={servicesForSelectedPet.map((s) => ({
                      value: s.id,
                      label: `${s.name} (~${s.duration_minutes} phút)`,
                    }))}
                  />
                </Form.Item>
              )
            }
          </Form.Item>

          <Row gutter={16}>
            <Col span={14}>
              <Form.Item
                name="start_at"
                label="Ngày và giờ hẹn"
                rules={[{ required: true, message: 'Chọn thời gian bắt đầu' }]}
              >
                <DatePicker
                  showTime={{ format: 'HH:mm' }}
                  format="YYYY-MM-DD HH:mm"
                  style={{ width: '100%' }}
                  placeholder="Chọn ngày và giờ"
                  disabledDate={(d) => d && d < dayjs().startOf('day')}
                />
              </Form.Item>
            </Col>
            {!isCustomer && (
              <Col span={10}>
                <Form.Item name="staff" label="KTV phụ trách (tùy chọn)">
                  <Select
                    allowClear
                    placeholder="Tự động hoặc chọn thợ"
                    options={staffList.map((st) => ({
                      value: st.id,
                      label: st.full_name || st.username,
                    }))}
                  />
                </Form.Item>
              </Col>
            )}
          </Row>

          <div className="booking-duration-note">
            <ClockCircleOutlined />
            <span>
              Giờ làm việc của spa: <strong>{openingHours || 'Chưa có thông tin'}</strong>
              {openingDays && <span> · {openingDays}</span>}
            </span>
          </div>

          <Form.Item name="customer_note" label="Ghi chú đặc biệt cho spa (nếu có)">
            <Input.TextArea rows={2} placeholder="Ví dụ: Bé sợ tiếng sấy mạnh, bé đang hơi nhát người lạ..." />
          </Form.Item>

          {(isCustomer || isFrontDesk) && (
            <Form.Item label="Hình thức thanh toán" style={{ marginBottom: 8 }}>
              <Radio.Group value={payOnCreate} onChange={(e) => setPayOnCreate(e.target.value)}>
                <Space direction="vertical" size={6}>
                  <Radio value="later">Thanh toán sau tại quầy khi hoàn tất</Radio>
                  <Radio value="zalopay">📱 Thanh toán online ngay bằng QR Code ZaloPay (Sandbox)</Radio>
                </Space>
              </Radio.Group>
            </Form.Item>
          )}

          {/* KẾT QUẢ BÁO GIÁ VÀ KIỂM TRA CHỖ */}
          {quoteData && (
            <div style={{ marginTop: 12 }}>
              {quoteData.feasible ? (
                <Alert
                  type="success"
                  showIcon
                  message={
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span>Khung giờ khả dụng!</span>
                      <Text strong style={{ fontSize: 16, color: '#0f8b8d' }}>
                        Tổng giá: {money(quoteData.total_price)}
                      </Text>
                    </div>
                  }
                  description={
                    <div>
                      <div>Thời gian dự kiến: {dayjs(quoteData.start_at).format('HH:mm')} - {dayjs(quoteData.end_at).format('HH:mm')}</div>
                      {quoteData.warnings?.length > 0 && (
                        <div style={{ marginTop: 6 }}>
                          {quoteData.warnings.map((w, idx) => (
                            <Tag key={idx} color="warning" icon={<WarningOutlined />}>{w.detail}</Tag>
                          ))}
                        </div>
                      )}
                    </div>
                  }
                />
              ) : (
                <Alert
                  type="error"
                  showIcon
                  message="Khung giờ này không khả dụng"
                  description={quoteData.conflict?.detail || 'Đã hết chỗ hoặc lịch bị trùng. Vui lòng chọn giờ khác.'}
                />
              )}
            </div>
          )}
        </Form>
      </Modal>

      {/* ===== MODAL HỦY LỊCH ===== */}
      <Modal
        centered
        title="Xác nhận hủy lịch hẹn"
        open={cancelModalOpen}
        onCancel={() => setCancelModalOpen(false)}
        onOk={submitCancel}
        okText="Xác nhận hủy"
        okButtonProps={{ danger: true }}
      >
        <Paragraph>Bạn có chắc chắn muốn hủy lịch hẹn cho bé <Text strong>{cancelTarget?.pet_info?.name}</Text>?</Paragraph>
        <Input.TextArea
          rows={3}
          value={cancelReason}
          onChange={(e) => setCancelReason(e.target.value)}
          placeholder="Nhập lý do hủy lịch hẹn (bắt buộc)..."
        />
      </Modal>

      {/* ===== MODAL GIAO THỢ ===== */}
      <Modal
        centered
        title={
          <Space>
            <RobotOutlined style={{ color: '#0f8b8d' }} />
            <span>Phân công Kỹ thuật viên (Gợi ý AI)</span>
          </Space>
        }
        open={assignModalOpen}
        onCancel={() => setAssignModalOpen(false)}
        onOk={submitAssign}
        okText="Xác nhận giao"
        cancelText="Đóng"
        width={560}
      >
        {loadingAiStaff ? (
          <div style={{ textAlign: 'center', padding: '24px 0' }}>
            <Spin tip="AI đang phân tích ca làm việc, chuyên môn và lịch sử phục vụ thú cưng..." />
          </div>
        ) : (
          <div>
            {aiStaffSuggestions && aiStaffSuggestions.length > 0 && (
              <div style={{ marginBottom: 16 }}>
                <Text strong style={{ color: '#0f8b8d', fontSize: 13 }}>
                  ⭐ Đề xuất KTV phù hợp nhất cho lịch này:
                </Text>
                <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {aiStaffSuggestions.map((sug, idx) => {
                    const stId = sug.staff || sug.staff_id
                    const isSelected = selectedStaffId === stId
                    return (
                      <Card
                        key={sug.id || stId}
                        size="small"
                        onClick={() => setSelectedStaffId(stId)}
                        style={{
                          cursor: 'pointer',
                          borderRadius: 8,
                          border: isSelected ? '2px solid #0f8b8d' : '1px solid #e2e8f0',
                          background: isSelected ? '#f0fdfa' : '#fff',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <div>
                            <Space>
                              <Text strong>{sug.staff_name || `KTV #${stId}`}</Text>
                              {idx === 0 && (
                                <Tag color="green">AI Khuyên chọn</Tag>
                              )}
                              {sug.score !== undefined && <Tag color="cyan">Điểm: {sug.score}</Tag>}
                            </Space>
                            <div style={{ fontSize: 12, color: '#64748b', marginTop: 4 }}>
                              {sug.reason_text || (Array.isArray(sug.reasons) ? sug.reasons.join(' · ') : '')}
                            </div>
                          </div>
                          <Radio checked={isSelected} />
                        </div>
                      </Card>
                    )
                  })}
                </div>
              </div>
            )}

            <div style={{ marginTop: 12 }}>
              <Text type="secondary" style={{ fontSize: 12 }}>
                Hoặc chọn thủ công kỹ thuật viên khác:
              </Text>
              <Select
                style={{ width: '100%', marginTop: 6 }}
                placeholder="Chọn kỹ thuật viên"
                value={selectedStaffId}
                onChange={setSelectedStaffId}
                options={staffList.map((st) => ({
                  value: st.id,
                  label: st.full_name || st.username,
                }))}
              />
            </div>
          </div>
        )}
      </Modal>

      {/* ===== MODAL SỬA / DỜI LỊCH HẸN ===== */}
      <Modal
        centered
        title={`✏️ Sửa / Dời Lịch Hẹn #${editTarget?.id}`}
        open={editModalOpen}
        zIndex={1100}
        onCancel={() => setEditModalOpen(false)}
        width={680}
        footer={[
          <Button key="back" onClick={() => setEditModalOpen(false)}>Hủy</Button>,
          <Button key="quote" loading={editQuoting} onClick={handleEditQuote}>Kiểm tra chỗ & Báo giá lại</Button>,
          <Button key="submit" type="primary" loading={loading} onClick={handleUpdateBooking}>Lưu thay đổi</Button>,
        ]}
      >
        <Form form={editForm} layout="vertical">
          <Form.Item name="pet" label="Bé cưng" rules={[{ required: true, message: 'Chọn bé cưng' }]}>
            <Select
              placeholder="Chọn bé cưng"
              disabled={isCustomer}
              onChange={() => setEditQuoteData(null)}
              options={(isCustomer ? myPets : allPets).map((p) => ({
                value: p.id,
                label: (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <PetAvatar species={p.species} size={18} />
                    <span>{p.name} ({p.species === 'dog' ? 'Chó' : 'Mèo'} - {p.breed || 'Không rõ'}) [Size: {p.size_class || '—'}]</span>
                  </div>
                ),
              }))}
            /></Form.Item>

          <Form.Item name="booking_type" label="Hình thức dịch vụ">
            <Radio.Group onChange={() => setEditQuoteData(null)}>
              <Radio.Button value="package">Gói combo</Radio.Button>
              <Radio.Button value="services">Dịch vụ lẻ</Radio.Button>
            </Radio.Group>
          </Form.Item>

          <Form.Item
            noStyle
            shouldUpdate={(prev, curr) => prev.booking_type !== curr.booking_type}
          >
            {({ getFieldValue }) =>
              getFieldValue('booking_type') === 'package' ? (
                <Form.Item name="package" label="Chọn gói dịch vụ" rules={[{ required: true, message: 'Vui lòng chọn gói' }]}>
                  <Select
                    placeholder="Chọn gói chăm sóc"
                    disabled={!selectedEditPet}
                    onChange={() => setEditQuoteData(null)}
                    notFoundContent={selectedEditPet ? 'Không có gói phù hợp với loài thú cưng này' : 'Vui lòng chọn thú cưng trước'}
                    options={packagesForEditedPet.map((pkg) => ({
                      value: pkg.id,
                      label: `${pkg.name} (${pkg.species_scope === 'cat' ? 'Dành cho mèo' : pkg.species_scope === 'dog' ? 'Dành cho chó' : 'Chó & Mèo'})`,
                    }))}
                  />
                </Form.Item>
              ) : (
                <Form.Item name="services" label="Chọn một hoặc nhiều dịch vụ lẻ" rules={[{ required: true, message: 'Vui lòng chọn dịch vụ' }]}>
                  <Select
                    mode="multiple"
                    placeholder="Chọn các dịch vụ"
                    disabled={!selectedEditPet}
                    onChange={() => setEditQuoteData(null)}
                    notFoundContent={selectedEditPet ? 'Không có dịch vụ phù hợp với loài thú cưng này' : 'Vui lòng chọn thú cưng trước'}
                    options={servicesForEditedPet.map((s) => ({
                      value: s.id,
                      label: `${s.name} (${s.duration_minutes} phút)`,
                    }))}
                  />
                </Form.Item>
              )
            }
          </Form.Item>

          <Row gutter={16}>
            <Col span={14}>
              <Form.Item
                name="start_at"
                label="Ngày và giờ hẹn mới"
                rules={[{ required: true, message: 'Chọn thời gian bắt đầu mới' }]}
              >
                <DatePicker
                  showTime={{ format: 'HH:mm' }}
                  format="YYYY-MM-DD HH:mm"
                  style={{ width: '100%' }}
                  placeholder="Chọn ngày và giờ mới"
                  disabledDate={(d) => d && d < dayjs().startOf('day')}
                  onChange={() => setEditQuoteData(null)}
                />
              </Form.Item>
            </Col>

            {isFrontDesk && (
              <Col span={10}>
                <Form.Item name="staff" label="Kỹ thuật viên phụ trách">
                  <Select
                    allowClear
                    placeholder="Để trống để gợi ý/chọn sau"
                    options={staffList.map((st) => ({
                      value: st.id,
                      label: st.full_name || st.username,
                    }))}
                  />
                </Form.Item>
              </Col>
            )}
          </Row>

          <div className="booking-duration-note">
            <ClockCircleOutlined />
            <span>
              Giờ làm việc của spa: <strong>{openingHours || 'Chưa có thông tin'}</strong>
              {openingDays && <span> · {openingDays}</span>}
            </span>
          </div>

          <Form.Item name="customer_note" label="Ghi chú yêu cầu của khách">
            <Input.TextArea rows={2} placeholder="Yêu cầu riêng (ví dụ: cắt ngắn lông đuôi, dùng sữa tắm dịu nhẹ...)" />
          </Form.Item>

          {isFrontDesk && (
            <Form.Item name="note" label="Ghi chú nội bộ spa">
              <Input.TextArea rows={2} placeholder="Lưu ý nội bộ cho kỹ thuật viên..." />
            </Form.Item>
          )}

          {editQuoteData && (
            <div style={{ marginTop: 12, marginBottom: 16 }}>
              {editQuoteData.feasible ? (
                <Alert
                  type="success"
                  showIcon
                  message={
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span>Khung giờ khả dụng!</span>
                      <Text strong style={{ fontSize: 16, color: '#0f8b8d' }}>
                        Tổng giá: {money(editQuoteData.total_price)}
                      </Text>
                    </div>
                  }
                  description={
                    <div>
                      <div>Thời gian dự kiến: {dayjs(editQuoteData.start_at).format('HH:mm')} - {dayjs(editQuoteData.end_at).format('HH:mm')}</div>
                      {editQuoteData.warnings?.length > 0 && (
                        <div style={{ marginTop: 6 }}>
                          {editQuoteData.warnings.map((w, idx) => (
                            <Tag key={idx} color="warning" icon={<WarningOutlined />}>{w.detail}</Tag>
                          ))}
                        </div>
                      )}
                    </div>
                  }
                />
              ) : (
                <Alert
                  type="error"
                  showIcon
                  message="Khung giờ này không khả dụng"
                  description={editQuoteData.conflict?.detail || 'Trùng lịch hoặc hết bàn/chuồng trong khung giờ này. Vui lòng chọn giờ khác.'}
                />
              )}
            </div>
          )}
        </Form>
      </Modal>

      {/* ===== AI PACKAGE MODAL ===== */}
      <AiPackageModal
        open={aiPetModalOpen}
        pet={aiPetTarget}
        onClose={() => setAiPetModalOpen(false)}
        onSelectPackage={(pkg) => {
          form.setFieldsValue({
            booking_type: 'package',
            package: pkg.id,
          })
          setQuoteData(null)
          // nếu đã có start_at thì tự động tính giá
          if (form.getFieldValue('start_at')) {
            handleQuote()
          }
        }}
      />

      <ZaloPayQrModal
        open={zpModal.open}
        targetType="booking"
        targetId={zpModal.targetId}
        title={zpModal.title}
        subtitle={zpModal.subtitle}
        amount={zpModal.amount}
        onPaid={() => {
          loadBookings()
          if (detailOpen && detailBooking?.id === zpModal.targetId) {
            openDetail(zpModal.targetId)
          }
        }}
        onClose={() => setZpModal((prev) => ({ ...prev, open: false }))}
      />
    </div>
  )
}
