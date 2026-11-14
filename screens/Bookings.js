import React, { useState, useContext, useCallback } from 'react'
import {
  View,
  Text,
  ScrollView,
  ActivityIndicator,
  TouchableOpacity,
  Modal,
  TextInput,
  Platform,
  KeyboardAvoidingView,
  RefreshControl,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useNavigation, useFocusEffect } from '@react-navigation/native'
import { AuthContext } from '../context/AuthContext'
import { apiBaseUrl, REACT_APP_HOST_API_URL } from '../components/variable'
import DateTimePickerModal from 'react-native-modal-datetime-picker'
import * as FileSystem from 'expo-file-system/legacy'
import * as Sharing from 'expo-sharing'

// 🔥 HOW LONG (IN HOURS) AFTER A BOOKING IS CREATED THAT THE USER MAY STILL EDIT IT
const EDIT_WINDOW_HOURS = 2

const EDIT_WINDOW_MODE = 'before_start'
// 🔥 ASSIGNED EMPLOYEE NAME(S) FROM appointment.assigned_to
const getAssignedNames = (assignedTo) => {
  if (!Array.isArray(assignedTo) || assignedTo.length === 0) return 'Not assigned'
 
  return assignedTo
    .map((a) => {
      if (typeof a === 'string' || typeof a === 'number') return String(a)
      const fullName = [a?.first_name, a?.last_name].filter(Boolean).join(' ')
      return (
        a?.full_name ||
        a?.name ||
        a?.employee_name ||
        fullName ||
        a?.username ||
        'Employee'
      )
    })
    .join(', ')
}

// 🔥 STATUS PALETTE AS A PILL/BADGE FOR CLEANER SCANNING AT A GLANCE
const getStatusBadgeStyle = (status) => {
  switch (status?.toLowerCase()) {
    case 'completed':
    case 'succeeded':
      return { bg: 'bg-green-50', text: 'text-[#28a745]' }
    case 'cancelled':
    case 'rejected':
    case 'failed':
      return { bg: 'bg-red-50', text: 'text-[#dc3545]' }
    case 'pending':
      return { bg: 'bg-gray-100', text: 'text-[#6c757d]' }
    case 'accepted':
      return { bg: 'bg-blue-50', text: 'text-[#007bff]' }
    case 'assigned':
      return { bg: 'bg-purple-50', text: 'text-[#af51af]' }
    case 'initiated':
      return { bg: 'bg-orange-50', text: 'text-[#f39c12]' }
    default:
      return { bg: 'bg-gray-100', text: 'text-gray-500' }
  }
}

const StatusBadge = ({ status }) => {
  const { bg, text } = getStatusBadgeStyle(status)
  return (
    <View className={`self-start px-2.5 py-1 rounded-full ${bg}`}>
      <Text className={`text-xs font-semibold ${text}`}>{status || 'N/A'}</Text>
    </View>
  )
}

// 🔥 SOLID DOT COLOR FOR THE SMALL "Payment: ●  Status" INLINE INDICATOR
const getStatusDotColor = (status) => {
  switch (status?.toLowerCase()) {
    case 'completed':
    case 'succeeded':
      return '#28a745'
    case 'cancelled':
    case 'rejected':
    case 'failed':
      return '#dc3545'
    case 'pending':
      return '#6c757d'
    case 'accepted':
      return '#007bff'
    case 'assigned':
      return '#af51af'
    case 'initiated':
      return '#f39c12'
    default:
      return '#9ca3af'
  }
}

// 🔥 ONE "STAT" COLUMN (small uppercase label + bold value) USED IN THE
// DATE / TIME / BOOKED-ON ROW SO ALL CARDS SHARE THE SAME CLEAN RHYTHM
const StatCol = ({ label, value, valueNode }) => (
  <View className="flex-1">
    <Text className="text-[10px] font-semibold text-gray-400 tracking-wide mb-1">
      {label}
    </Text>
    {valueNode ? valueNode : (
      <Text className="text-sm font-semibold text-gray-800" numberOfLines={1}>
        {value}
      </Text>
    )}
  </View>
)

const StatDivider = () => <View className="w-px bg-gray-100 mx-3" />

// 🔥 SMALL LABEL/VALUE ROW USED INSIDE THE EXPANDED "DETAILS" PANEL
const DetailRow = ({ label, value }) => (
  <View className="mb-3">
    <Text className="text-[10px] font-semibold text-gray-400 tracking-wide mb-1">
      {label}
    </Text>
    <Text className="text-sm text-gray-700">{value}</Text>
  </View>
)

// 🔥 OUTLINED PILL BUTTON (Edit / Download Invoice / Update Feedback)
const PillButton = ({ label, onPress, disabled, filled }) => (
  <TouchableOpacity
    onPress={onPress}
    disabled={disabled}
    className={`px-4 py-2 rounded-xl border mr-3 ${
      filled
        ? 'bg-secondary border-secondary'
        : disabled
          ? 'border-gray-200'
          : 'border-secondary'
    }`}
  >
    <Text
      className={`text-sm font-semibold ${
        filled ? 'text-white' : disabled ? 'text-gray-300' : 'text-secondary'
      }`}
    >
      {label}
    </Text>
  </TouchableOpacity>
)

// 🔥 GENERIC DATE+TIME FORMATTER (USED FOR "Booked On", FEEDBACK TIMESTAMPS, ETC.)
const formatDateTime = (dateStr) => {
  if (!dateStr) return 'N/A'
  const d = new Date(dateStr)
  if (isNaN(d.getTime())) return 'N/A'
  return d.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })
}

// 🔥 EDIT WINDOW — USER CAN EDIT A BOOKING FOR EDIT_WINDOW_HOURS AFTER IT WAS CREATED
// (i.e. after the transaction/booking was made), THEN THE EDIT BUTTON LOCKS
// const getEditWindow = (transaction) => {
//   const createdAt = transaction?.created_at
//   if (!createdAt) return { canEdit: false, deadline: null }

//   const created = new Date(createdAt)
//   const deadline = new Date(created.getTime() + EDIT_WINDOW_HOURS * 60 * 60 * 1000)

//   return { canEdit: new Date() < deadline, deadline }
// }


const getEditWindow = (appt, fallbackTxn = null) => {
  const HOUR = 60 * 60 * 1000
  let deadline = null

  if (EDIT_WINDOW_MODE === 'before_start') {
    if (!appt?.start_from) return { canEdit: false, deadline: null }
    deadline = new Date(new Date(appt.start_from).getTime() - EDIT_WINDOW_HOURS * HOUR)
  } else {
    const createdAt = appt?.created_at || fallbackTxn?.created_at
    if (!createdAt) return { canEdit: false, deadline: null }
    deadline = new Date(new Date(createdAt).getTime() + EDIT_WINDOW_HOURS * HOUR)
  }

  if (isNaN(deadline.getTime())) return { canEdit: false, deadline: null }
  return { canEdit: new Date() < deadline, deadline }
}

// 🔥 HINT TEXT
const getEditHint = (canEdit, deadline) => {
  if (canEdit) return `Editable until ${formatDateTime(deadline)}`
  return EDIT_WINDOW_MODE === 'before_start'
    ? `Edit window closed (${EDIT_WINDOW_HOURS} hrs before session)`
    : `Edit window closed (${EDIT_WINDOW_HOURS} hrs after booking)`
}

// 🔥 GROUP APPOINTMENTS THAT SHARE A related_appointments ID (PACKAGE BOOKINGS)
const buildDisplayList = (list) => {
  const groups = {}
  const singles = []

  list.forEach((item) => {
    if (item.related_appointments) {
      const key = item.related_appointments
      if (!groups[key]) groups[key] = []
      groups[key].push(item)
    } else {
      singles.push(item)
    }
  })

  const groupedEntries = []

  Object.entries(groups).forEach(([key, items]) => {
    // 🔥 IF ONLY ONE APPOINTMENT SHARES THIS related_appointments ID,
    // TREAT IT AS A NORMAL SINGLE CARD — NOT A PACKAGE
    if (items.length === 1) {
      singles.push(items[0])
      return
    }

    const sorted = [...items].sort(
      (a, b) => new Date(a.start_from) - new Date(b.start_from)
    )
    groupedEntries.push({
      isGroup: true,
      groupId: key,
      items: sorted,
    })
  })

  const singleEntries = singles.map((item) => ({
    isGroup: false,
    item,
  }))

  // newest groups/singles first, roughly matching original ordering by first item id
  return [...groupedEntries, ...singleEntries].sort((a, b) => {
    const aId = a.isGroup ? a.items[0].id : a.item.id
    const bId = b.isGroup ? b.items[0].id : b.item.id
    return bId - aId
  })
}

const Bookings = () => {
  const { token, user } = useContext(AuthContext)
  const navigation = useNavigation()

  const [bookings, setBookings] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [expandedId, setExpandedId] = useState(null)

  const [modalVisible, setModalVisible] = useState(false)
  const [selectedAppointment, setSelectedAppointment] = useState(null)
  const [rating, setRating] = useState(5)
  const [feedbackText, setFeedbackText] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [feedbackMap, setFeedbackMap] = useState({})
  const [editModalVisible, setEditModalVisible] = useState(false)
  const [editData, setEditData] = useState({
    appointment_id: null,
    start_date: '',
    end_date: '',
    startTime: '',
    endTime: '',
    description: '',
  })
  const [updating, setUpdating] = useState(false)
  // 🔥 PACKAGE DATE RANGE — WHEN EDITING A GROUPED (PACKAGE) APPOINTMENT,
  // THE NEW DATE MUST STAY BETWEEN THE PACKAGE'S START AND END DATE
  const [editDateRange, setEditDateRange] = useState({ min: null, max: null })
  // 🔥 PICKER
  const [pickerMode, setPickerMode] = useState(null)
  const [isPickerVisible, setPickerVisible] = useState(false)
  const [downloadingId, setDownloadingId] = useState(null)
  // 🔥 PER-SESSION EXPAND/COLLAPSE (inside a package/group card)
  const [expandedSessionId, setExpandedSessionId] = useState(null)

  useFocusEffect(
    useCallback(() => {
      fetchAppointments()
    }, [])
  )


  const fetchAppointments = async (isRefresh = false) => {
    try {
      if (isRefresh) {
        setRefreshing(true)
      } else {
        setLoading(true)
      }

      const response = await fetch(`${apiBaseUrl}all-appointments/`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          user_id: user?.id,
        }),
      })

      const data = await response.json()
      console.log('Appointments data:', data)
  console.log('ASSIGNED_TO:', data.appointments?.map((appt) => appt.assigned_to))

      // 🔥 TRANSACTION MAP
      const transactionsMap = {}
      if (Array.isArray(data?.transactions)) {
        data.transactions.forEach((txn) => {
          transactionsMap[txn.id] = txn
        })
      }

      // 🔥 MERGE BOOKINGS + TRANSACTIONS
      const updatedBookings = (data?.appointments || []).map((appt) => ({
        ...appt,
        transaction: transactionsMap[appt.transaction_id] || null,
      }))

      setBookings(updatedBookings)

      // 🔥 FEEDBACK MAP
      const map = {}
      if (Array.isArray(data?.feedback)) {
        data.feedback.forEach((fb) => {
          map[fb.appointment] = fb
        })
      }

      // console.log("feedbackmap", map);

      setFeedbackMap(map)
    } catch (error) {
      // console.log('Error fetching appointments:', error)
      setBookings([])
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }


  // 🔥 OPEN EDIT
  // packageRange (optional): { min: package_start_date, max: package_end_date }
  // Passed in for grouped/package appointments so the new date stays within the package window
  const openEditModal = (item, packageRange = null) => {
    const start = new Date(item.start_from)
    const end = item.end_at ? new Date(item.end_at) : new Date()

    setEditData({
      appointment_id: item.id,
      start_date: start.toISOString().split('T')[0],
      end_date: end.toISOString().split('T')[0],
      startTime: start.toTimeString().split(' ')[0],
      endTime: end.toTimeString().split(' ')[0],
      description: item.description || '',
    })

    setEditDateRange(
      packageRange
        ? { min: packageRange.min, max: packageRange.max }
        : { min: null, max: null }
    )

    setEditModalVisible(true)
  }

  // 🔥 PICKER
  const openEditPicker = (mode) => {
    setPickerMode(mode)
    setPickerVisible(true)
  }


  const handleEditConfirm = (selected) => {
    setPickerVisible(false)

    let updated = { ...editData }

    const now = new Date()

    // ---------------- DATE ----------------
    if (pickerMode === 'startDate') {
      const today = new Date()
      today.setHours(0, 0, 0, 0)

      if (selected < today) {
        alert('You cannot select past date')
        return
      }

      // 🔥 PACKAGE DATE RANGE CHECK (GROUPED APPOINTMENTS ONLY)
      if (editDateRange.min) {
        const packageMin = new Date(editDateRange.min)
        packageMin.setHours(0, 0, 0, 0)

        if (selected < packageMin) {
          alert('Date must be within the package start and end date')
          return
        }
      }

      if (editDateRange.max) {
        const packageMax = new Date(editDateRange.max)
        packageMax.setHours(0, 0, 0, 0)

        if (selected > packageMax) {
          alert('Date must be within the package start and end date')
          return
        }
      }

      updated.start_date = selected.toISOString().split('T')[0]
    }

    if (pickerMode === 'endDate') {
      const startDate = new Date(editData.start_date)

      if (selected < startDate) {
        alert('End date cannot be before start date')
        return
      }

      // 🔥 PACKAGE DATE RANGE CHECK (GROUPED APPOINTMENTS ONLY)
      if (editDateRange.max) {
        const packageMax = new Date(editDateRange.max)
        packageMax.setHours(0, 0, 0, 0)

        if (selected > packageMax) {
          alert('Date must be within the package start and end date')
          return
        }
      }

      updated.end_date = selected.toISOString().split('T')[0]
    }

    // ---------------- TIME ----------------
    if (pickerMode === 'startTime') {
      const selectedDate = new Date(editData.start_date)

      const isToday =
        selectedDate.toDateString() === now.toDateString()

      // BLOCK PAST TIME (TODAY ONLY)
      if (isToday) {
        if (selected < now) {
          alert('Cannot select past time')
          return
        }
      }

      const h = String(selected.getHours()).padStart(2, '0')
      const m = String(selected.getMinutes()).padStart(2, '0')

      updated.startTime = `${h}:${m}:00`
      updated.endTime = '' // reset end time
    }

    if (pickerMode === 'endTime') {
      if (!editData.startTime) {
        alert('Select start time first')
        return
      }

      const [h, m] = editData.startTime.split(':')
      const start = new Date()
      start.setHours(h, m)

      const minEnd = new Date(start.getTime() + 30 * 60000)

      if (selected < minEnd) {
        alert('End time must be at least 30 minutes after start time')
        return
      }

      const hh = String(selected.getHours()).padStart(2, '0')
      const mm = String(selected.getMinutes()).padStart(2, '0')

      updated.endTime = `${hh}:${mm}:00`
    }

    setEditData(updated)
  }

  const updateAppointment = async () => {
    try {
      setUpdating(true)

      if (
        !editData.start_date ||
        !editData.end_date ||
        !editData.startTime ||
        !editData.endTime
      ) {
        alert("Please select complete date & time")
        return
      }

      //  CONVERT TO ISO FORMAT (REQUIRED BY BACKEND)
      const start_from = `${editData.start_date}T${editData.startTime}`
      const end_at = `${editData.end_date}T${editData.endTime}`

      const payload = {
        appointment_id: editData.appointment_id,
        start_from,
        end_at,
        description: editData.description,
      }

      // console.log(" SENDING:", payload)

      const response = await fetch(`${apiBaseUrl}appointment-edit/`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      })

      const data = await response.json()
      // console.log('Update response:', data)


      //  BACKEND ERROR HANDLING
      if (data?.error) {
        alert(data.error)
        return
      }

      if (response.ok) {
        alert('Appointment updated successfully')
        setEditModalVisible(false)
        fetchAppointments()
      } else {
        alert(data?.message || 'Update failed')
      }
    } catch (error) {
      console.log('Update error:', error)
      alert('Something went wrong')
    } finally {
      setUpdating(false)
    }
  }
  const toggleExpand = (id) => {
    setExpandedId(expandedId === id ? null : id)
  }

  const openFeedbackModal = (item) => {
    const existing = feedbackMap[item.id]

    setSelectedAppointment(item)

    if (existing) {
      setRating(existing.rating)
      setFeedbackText(existing.content)
    } else {
      setRating(5)
      setFeedbackText('')
    }

    setModalVisible(true)
  }

  const submitFeedback = async () => {
    try {
      setSubmitting(true)

      const existingFeedback = feedbackMap[selectedAppointment.id]

      let url = `${apiBaseUrl}employee-feedback/`
      let method = 'POST'
      let body = {
        appointment: selectedAppointment.id,
        rating: rating,
        content: feedbackText || 'Excellent service by all employees',
      }

      if (existingFeedback) {
        url = `${apiBaseUrl}employee-feedback/${existingFeedback.id}/`
        method = 'PATCH'
        body = {
          rating: rating,
          content: feedbackText || 'Updated feedback',
        }
      }

      const response = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      })

      const data = await response.json()
      // console.log('Feedback response:', data)

      await fetchAppointments()
      setModalVisible(false)
    } catch (error) {
      // console.log('Feedback error:', error)
      alert('Failed to submit feedback')
    } finally {
      setSubmitting(false)
    }
  }



  const canUpdateFeedback = (feedback) => {
    if (!feedback?.created_at) return false;

    const createdAt = new Date(feedback.created_at);
    const now = new Date();

    const diffMs = now.getTime() - createdAt.getTime();
    const diffHours = diffMs / (1000 * 60 * 60);



    return diffHours < 24;
  };

  const blobToBase64 = (blob) => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()

      reader.onloadend = () => {
        const result = reader.result

        if (!result) {
          reject(new Error('Failed to convert PDF to Base64'))
          return
        }

        const base64 = result.split(',')[1]
        resolve(base64)
      }

      reader.onerror = reject
      reader.readAsDataURL(blob)
    })
  }

  const downloadInvoice = async (item) => {
    try {
      setDownloadingId(item.id)

      const invoiceUrl =
        `${REACT_APP_HOST_API_URL}/admin-user/download-invoice/`

      const response = await fetch(invoiceUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          user_id: user?.id,
          appointment_id: item.id,
        }),
      })

      // console.log('invoice response', response.status)
      // console.log('invoice content-type', response.headers.get('content-type'))

      if (!response.ok) {
        const errorText = await response.text()
        // console.log('Invoice error:', errorText)
        alert('Invoice not available')
        return
      }

      const contentType = response.headers.get('content-type')

      if (!contentType || !contentType.includes('application/pdf')) {
        alert('Backend did not return PDF')
        return
      }

      const blob = await response.blob()
      const base64data = await blobToBase64(blob)

      const fileUri =
        FileSystem.documentDirectory + `invoice_${item.id}.pdf`

      await FileSystem.writeAsStringAsync(fileUri, base64data, {
        encoding: FileSystem.EncodingType.Base64,
      })

      // console.log('Invoice saved at:', fileUri)

      const canShare = await Sharing.isAvailableAsync()

      if (canShare) {
        await Sharing.shareAsync(fileUri, {
          mimeType: 'application/pdf',
          dialogTitle: 'Save Invoice',
          UTI: 'com.adobe.pdf',
        })
      } else {
        alert('Invoice saved successfully')
      }
    } catch (error) {
      // console.log('Save invoice error:', error)
      alert('Failed to save invoice')
    } finally {
      setDownloadingId(null)
    }
  }

  const formatDate = (dateStr) => {
    if (!dateStr) return 'Select'
    const d = new Date(dateStr)
    return d.toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    })
  }
  const formatFeedbackDate = (createdAt, updatedAt) => {
    return formatDateTime(updatedAt || createdAt)
  }

  const formatTime = (timeStr) => {
    if (!timeStr) return 'Select'
    const [h, m] = timeStr.split(':')
    const hour = parseInt(h)
    const ampm = hour >= 12 ? 'PM' : 'AM'
    const finalHour = hour % 12 || 12
    return `${finalHour}:${m} ${ampm}`
  }

  if (loading) {
    return (
      <View className="flex-1 justify-center items-center bg-gray-100">
        <ActivityIndicator size="large" color="#000" />
      </View>
    )
  }

  if (!loading && bookings.length === 0) {
    return (
      <SafeAreaView className="flex-1 bg-gray-100 px-6">
        <ScrollView
          contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', alignItems: 'center' }}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => fetchAppointments(true)}
              colors={['#0564BF']}
              tintColor="#0564BF"
            />
          }
        >
          <Text className="text-xl font-semibold text-gray-700 mb-2">
            No Bookings Yet
          </Text>

          <Text className="text-gray-500 text-center mb-6">
            You haven't booked any service yet.
          </Text>
        </ScrollView>
      </SafeAreaView>
    )
  }

  // 🔥 GROUPED (PACKAGE) + SINGLE ENTRIES, COMBINED IN ONE LIST
  const displayList = buildDisplayList(bookings)

  return (
    <SafeAreaView className="flex-1 px-4 ">

      <Text className="text-2xl font-bold text-center mt-4 mb-4 text-primary">
        My Bookings
      </Text>

      <ScrollView className="flex-1" contentContainerStyle={{ paddingBottom: 46 }}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => fetchAppointments(true)}
            colors={['#0564BF']}
            tintColor="#0564BF"
          />
        }
      >
        {displayList.map((entry) => {

          // ======================================================
          // 🔥 PACKAGE / GROUPED CARD

          // ======================================================
          if (entry.isGroup) {
            const items = entry.items
            const firstItem = items[0]
            const txn = firstItem.transaction
            const groupPaymentStatus = txn?.status || 'N/A'
            const totalSessions = firstItem.sessions || items.length
            const groupKey = `group-${entry.groupId}`
            const isGroupExpanded = expandedId === groupKey

            // ✅ FINAL AMOUNT (SAME LOGIC AS SINGLE CARD)
            const hasValidTransaction =
              txn &&
              txn.final_amount &&
              txn.final_amount !== "0.00000" &&
              txn.final_amount !== "0.0000"

            const rawAmount = txn?.final_amount || firstItem.amount

            const shouldShowAmount =
              hasValidTransaction || (firstItem.amount && firstItem.amount !== "0.0000")

            const formattedAmount =
              rawAmount && !isNaN(rawAmount) ? Number(rawAmount).toFixed(2) : null

            // 🔥 SHARED DATA — SAME ACROSS THE PACKAGE, SHOWN ONCE
            const packageNotes = firstItem.description
              ?.split('Notes:')[1]
              ?.split('Package:')[0]
              ?.trim() || 'No notes'

            const packageStartDate = firstItem.package_start_date
              ? new Date(firstItem.package_start_date).toLocaleDateString('en-IN', {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
              })
              : new Date(firstItem.start_from).toLocaleDateString('en-IN', {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
              })

            const packageCreatedDisplay = formatDateTime(txn?.created_at)

            return (
              <View
                key={groupKey}
                className="bg-white mb-5 p-4 rounded-2xl shadow shadow-slate-200"
              >
                {/* HEADER — title, a "Package" subtitle so it reads differently from a single booking, and overall payment status */}
                <View className="flex-row justify-between items-start">
                  <View className="flex-1 pr-3">
                    <Text
                      className="text-gray-900 font-bold text-base"
                      numberOfLines={1}
                    >
                      {firstItem.title}
                    </Text>
                    <Text className="text-gray-400 text-xs mt-0.5">
                      Package • {totalSessions} sessions
                    </Text>
                  </View>
                  <StatusBadge status={groupPaymentStatus} />
                </View>

                {/* PRICE */}
                <View className="mt-4 pb-4 border-b border-gray-100">
                  {shouldShowAmount && formattedAmount && (
                    <Text className="text-2xl font-bold text-gray-900">
                      ${formattedAmount}
                    </Text>
                  )}
                </View>

                {/* AT-A-GLANCE STATS FOR THE WHOLE PACKAGE */}
                <View className="flex-row mt-4">
                  <StatCol label="START DATE" value={packageStartDate} />
                  <StatDivider />
                  <StatCol label="SESSIONS" value={String(totalSessions)} />
                  <StatDivider />
                  <StatCol label="BOOKED ON" value={packageCreatedDisplay} />
                </View>

                {/* EXPANDED — boxed the same way as the single card's details panel:
                    each session is its own small white card inside the gray wrapper,
                    then the shared package info (address / reference / notes) at the end */}
                {isGroupExpanded && (
                  <View className="mt-4 bg-gray-50 rounded-xl p-3">
                    {items.map((session, idx) => {
                      const sessionStart = new Date(session.start_from)
                      const sessionEnd = session.end_at ? new Date(session.end_at) : null
                      const sessionPaymentStatus =
                        session.transaction?.status || groupPaymentStatus
                      const paymentSucceeded =
                        sessionPaymentStatus?.toLowerCase() === 'succeeded'
                      // const { canEdit: withinEditWindow, deadline: sessionEditDeadline } =
                      //   getEditWindow(session.transaction || txn)
                      // const canEditSession = withinEditWindow && paymentSucceeded

                      const { canEdit: withinEditWindow, deadline: sessionEditDeadline } =
                       getEditWindow(session, session.transaction || txn)
                         const canEditSession = withinEditWindow && paymentSucceeded
                      const sessionStatus =
                        session.process || (session.status ? 'Completed' : 'In Progress')
                      const sessionIsCompleted = sessionStatus?.toLowerCase() === 'completed'
                      const sessionFeedback = feedbackMap[session.id]

                      const sDate = sessionStart.toLocaleDateString('en-IN', {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                      })
                      const sTime = sessionStart.toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                      const eTime = sessionEnd
                        ? sessionEnd.toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                        : 'N/A'

                      const isSessionExpanded = expandedSessionId === session.id
                      // const sessionEditHint = canEditSession
                      //   ? `Editable until ${formatDateTime(sessionEditDeadline)}`
                      //   : `Edit window closed (${EDIT_WINDOW_HOURS} hrs after booking)`
                      const sessionEditHint = getEditHint(canEditSession, sessionEditDeadline)
                      return (
                        <View
                          key={`detail-${session.id}`}
                          className="bg-white rounded-xl border border-gray-100 p-3 mb-2"
                        >
                          <View className="flex-row items-center">
                            <StatCol label={`SESSION ${idx + 1}`} value={sDate} />
                            <StatDivider />
                            <StatCol label="TIME" value={`${sTime} - ${eTime}`} />
                            <View className="pl-3">
                              <StatusBadge status={sessionStatus} />
                            </View>
                          </View>

                              {/* 🔥 ASSIGNED EMPLOYEE FOR THIS SESSION */}
                          <View className="mt-3">
                            <StatCol
                              label="ASSIGNED TO"
                              value={getAssignedNames(session.assigned_to)}
                            />
                          </View>
                          {/* FULL SESSION DETAIL — ONLY WHEN THIS SESSION IS EXPANDED */}
                          {isSessionExpanded && (
                            <View className="mt-3 pt-3 border-t border-gray-100">
                              <Text className="text-[10px] font-semibold text-gray-400 tracking-wide mb-1">
                                FEEDBACK
                              </Text>
                              {sessionFeedback ? (
                                <View className="mb-3">
                                  <Text className="text-gray-700 text-sm mb-1">
                                    {sessionFeedback.content}
                                  </Text>
                                  <Text className="text-gray-400 text-xs">
                                    {sessionFeedback.updated_at &&
                                      sessionFeedback.updated_at !== sessionFeedback.created_at
                                      ? `Updated: ${formatFeedbackDate(
                                        sessionFeedback.created_at,
                                        sessionFeedback.updated_at
                                      )}`
                                      : `Created: ${formatFeedbackDate(
                                        sessionFeedback.created_at,
                                        sessionFeedback.updated_at
                                      )}`}
                                  </Text>
                                </View>
                              ) : (
                                <Text className="text-gray-400 text-sm mb-3">
                                  No feedback yet
                                </Text>
                              )}

                              <View className="flex-row items-center">
                                {sessionIsCompleted ? (
                                  sessionFeedback ? (
                                    <PillButton
                                      label="Update Feedback"
                                      onPress={() => openFeedbackModal(session)}
                                      disabled={!canUpdateFeedback(sessionFeedback)}
                                    />
                                  ) : (
                                    <PillButton
                                      label="Give Feedback"
                                      onPress={() => openFeedbackModal(session)}
                                      filled
                                    />
                                  )
                                ) : (
                                  <PillButton
                                    label="Edit"
                                    onPress={() =>
                                      openEditModal(session, {
                                        min: firstItem.package_start_date,
                                        max: firstItem.package_end_date,
                                      })
                                    }
                                    disabled={!canEditSession}
                                  />
                                )}
                              </View>

                              {/* 🔥 2-HOUR EDIT WINDOW HINT */}
                              {!sessionIsCompleted && (
                                <Text className="text-[11px] text-gray-400 mt-2">
                                  {sessionEditHint}
                                </Text>
                              )}
                            </View>
                          )}

                          <TouchableOpacity
                            onPress={() =>
                              setExpandedSessionId(isSessionExpanded ? null : session.id)
                            }
                            className="mt-3 pt-2 border-t border-gray-50 items-center"
                          >
                            <Text className="text-secondary font-semibold text-xs">
                              {isSessionExpanded ? 'Show less ▲' : 'Show more ▼'}
                            </Text>
                          </TouchableOpacity>
                        </View>
                      )
                    })}

                    <View className="bg-white rounded-xl border border-gray-100 p-3">
                      <DetailRow label="ADDRESS" value={firstItem.address || 'N/A'} />

                      {txn?.reference_number && (
                        <DetailRow label="REFERENCE NO" value={txn.reference_number} />
                      )}

                      <Text className="text-[10px] font-semibold text-gray-400 tracking-wide mb-1">
                        NOTES
                      </Text>
                      <Text className="text-sm text-gray-700">{packageNotes}</Text>
                    </View>
                  </View>
                )}

                {/* ACTIONS */}
                <View className="mt-4">
                  <View className="flex-row items-center">
                    {groupPaymentStatus?.toLowerCase() === 'succeeded' && (
                      <PillButton
                        label={downloadingId === firstItem.id ? 'Downloading...' : 'Invoice'}
                        onPress={() => downloadInvoice(firstItem)}
                        disabled={downloadingId === firstItem.id}
                      />
                    )}
                  </View>

                  <TouchableOpacity
                    onPress={() => toggleExpand(groupKey)}
                    className="mt-4 pt-3 border-t border-gray-100 items-center"
                  >
                    <Text className="text-secondary font-semibold text-sm">
                      {isGroupExpanded ? 'Show less ▲' : 'Show more ▼'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            )
          }

          // ======================================================
          // 🔥 SINGLE (NON-GROUPED) BOOKING CARD
          // ======================================================
          const item = entry.item
          const txn = item.transaction

          const startDate = new Date(item.start_from)
          const endDate = item.end_at ? new Date(item.end_at) : null

          // ✅ PAYMENT STATUS FROM API (RAW)
          const paymentStatus = txn?.status || 'N/A'
          const paymentSucceeded = paymentStatus?.toLowerCase() === 'succeeded'

          // 🔥 2-HOUR EDIT WINDOW, COUNTED FROM WHEN THE BOOKING WAS CREATED
          // const { canEdit: withinEditWindow, deadline: editDeadline } = getEditWindow(txn)
          const { canEdit: withinEditWindow, deadline: editDeadline } = getEditWindow(item, txn)
          const canEditAppointment = withinEditWindow && paymentSucceeded

          const createdAtDisplay = formatDateTime(txn?.created_at)

          const formattedDate = startDate.toLocaleDateString('en-IN', {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
          })

          const formattedStartTime = startDate.toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          })

          const formattedEndTime = endDate
            ? endDate.toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            })
            : 'N/A'

          // ✅ BOOKING STATUS
          let bookingStatus =
            item.process || (item.status ? 'Completed' : 'In Progress')
          const bookingIsCompleted = bookingStatus?.toLowerCase() === 'completed'

          // ✅ FINAL AMOUNT
          const hasValidTransaction =
            txn &&
            txn.final_amount &&
            txn.final_amount !== "0.00000" &&
            txn.final_amount !== "0.0000"

          const rawAmount = txn?.final_amount || item.amount

          const shouldShowAmount = hasValidTransaction || (item.amount && item.amount !== "0.0000")

          const formattedAmount =
            rawAmount && !isNaN(rawAmount) ? Number(rawAmount).toFixed(2) : null

          const isSingleExpanded = expandedId === item.id
          const singleNotes = item.description
            ?.split('Notes:')[1]
            ?.split('Package:')[0]
            ?.trim() || 'No notes'
          const singleFeedback = feedbackMap[item.id]

          // const editHintText = canEditAppointment
          //   ? `Editable until ${formatDateTime(editDeadline)}`
          //   : `Edit window closed (${EDIT_WINDOW_HOURS} hrs after booking)`

          const editHintText = getEditHint(canEditAppointment, editDeadline)

          return (
            <View
              key={item.id}
              className="bg-white mb-5 p-4 rounded-2xl shadow shadow-slate-200"
            >

              {/* HEADER — just the title and its overall status, nothing else competing for attention */}
              <View className="flex-row justify-between items-start">
                <View className="flex-1 pr-3">
                  <Text
                    className="text-gray-900 font-bold text-base"
                    numberOfLines={1}
                  >
                    {item.title}
                  </Text>

                  {singleFeedback && (
                    <Text className="text-yellow-500 text-sm mt-1">
                      {'★'.repeat(singleFeedback.rating)}
                      {'☆'.repeat(5 - singleFeedback.rating)}
                    </Text>
                  )}
                </View>

                <StatusBadge status={bookingStatus} />
              </View>

              {/* PRICE (left) + PAYMENT (right), separated by a divider from the stats below */}
              <View className="flex-row justify-between items-center mt-4 pb-4 border-b border-gray-100">
                <View>
                  {shouldShowAmount && formattedAmount && (
                    <Text className="text-2xl font-bold text-gray-900">
                      ${formattedAmount}
                    </Text>
                  )}
                </View>

                <View className="flex-row items-center">
                  <View
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: 3,
                      backgroundColor: getStatusDotColor(paymentStatus),
                    }}
                    className="mr-1.5"
                  />
                  <Text className="text-xs text-gray-500">
                    Payment: <Text className="font-semibold text-gray-700">{paymentStatus}</Text>
                  </Text>
                </View>
              </View>

              {/* AT-A-GLANCE STATS — one row, three columns, always visible */}
              <View className="flex-row mt-4">
                <StatCol label="DATE" value={formattedDate} />
                <StatDivider />
                <StatCol label="TIME" value={`${formattedStartTime} - ${formattedEndTime}`} />
                <StatDivider />
                <StatCol label="BOOKED ON" value={createdAtDisplay} />
              </View>

              <View className="mt-4">
                <StatCol label="ASSIGNED TO" value={getAssignedNames(item.assigned_to)} />
              </View>
              
              {/* EXPANDED DETAILS — boxed separately so it reads as "extra info", not more of the same */}
              {isSingleExpanded && (
                <View className="mt-4 bg-gray-50 rounded-xl p-4">
                  <DetailRow label="ADDRESS" value={item.address || 'N/A'} />

                  {txn?.reference_number && (
                    <DetailRow label="REFERENCE NO" value={txn.reference_number} />
                  )}

                  <DetailRow label="NOTES" value={singleNotes} />

                  <Text className="text-[10px] font-semibold text-gray-400 tracking-wide mb-1">
                    FEEDBACK
                  </Text>
                  {singleFeedback ? (
                    <View className="bg-white rounded-lg p-3 border border-gray-100">
                      <Text className="text-gray-700 text-sm">
                        {singleFeedback.content}
                      </Text>
                      <Text className="text-gray-400 text-xs mt-2">
                        {singleFeedback.updated_at &&
                          singleFeedback.updated_at !== singleFeedback.created_at
                          ? `Updated: ${formatFeedbackDate(
                            singleFeedback.created_at,
                            singleFeedback.updated_at
                          )}`
                          : `Created: ${formatFeedbackDate(
                            singleFeedback.created_at,
                            singleFeedback.updated_at
                          )}`}
                      </Text>
                    </View>
                  ) : (
                    <Text className="text-gray-400 text-sm">No feedback yet</Text>
                  )}

                  <Text className="text-[11px] text-gray-400 mt-3">
                    Booking ID #{item.id}
                  </Text>
                </View>
              )}

              {/* ACTIONS */}
              <View className="mt-4">
                <View className="flex-row items-center">
                  {bookingIsCompleted ? (
                    singleFeedback ? (
                      <PillButton
                        label="Update Feedback"
                        onPress={() => openFeedbackModal(item)}
                        disabled={!canUpdateFeedback(singleFeedback)}
                      />
                    ) : (
                      <PillButton
                        label="Give Feedback"
                        onPress={() => openFeedbackModal(item)}
                        filled
                      />
                    )
                  ) : (
                    <PillButton
                      label="Edit"
                      onPress={() => openEditModal(item)}
                      disabled={!canEditAppointment}
                    />
                  )}

                  {paymentStatus?.toLowerCase() === 'succeeded' && (
                    <PillButton
                      label={downloadingId === item.id ? 'Downloading...' : 'Invoice'}
                      onPress={() => downloadInvoice(item)}
                      disabled={downloadingId === item.id}
                    />
                  )}
                </View>

                {/* 🔥 2-HOUR EDIT WINDOW HINT */}
                {!bookingIsCompleted && (
                  <Text className="text-[11px] text-gray-400 mt-2">
                    {editHintText}
                  </Text>
                )}

                <TouchableOpacity
                  onPress={() => toggleExpand(item.id)}
                  className="mt-4 pt-3 border-t border-gray-100 items-center"
                >
                  <Text className="text-secondary font-semibold text-sm">
                    {isSingleExpanded ? 'Show less ▲' : 'Show more ▼'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          )
        })}
      </ScrollView>

      <Modal visible={modalVisible} transparent animationType="slide">
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          className="flex-1"
        >
          <View className="flex-1 justify-end bg-black/50">
            <View className="bg-white p-5 rounded-t-2xl max-h-[80%]">
              <ScrollView
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
              >

                <Text className="text-lg font-bold mb-3">
                  Give Feedback
                </Text>

                <View className="flex-row mb-4">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <TouchableOpacity key={star} onPress={() => setRating(star)}>
                      <Text className={`text-2xl ${star <= rating ? 'text-yellow-400' : 'text-gray-300'}`}>
                        ★
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                <TextInput
                  placeholder="Write your feedback..."
                  value={feedbackText}
                  onChangeText={setFeedbackText}
                  multiline
                  textAlignVertical="top"
                  className="border border-gray-300 rounded-xl p-3 mb-4 min-h-[120px] text-gray-900"
                />

                <View className="flex-row justify-between mb-2">

                  <TouchableOpacity
                    onPress={() => setModalVisible(false)}
                    className="bg-gray-200 px-5 py-3 rounded-xl"
                  >
                    <Text className="font-semibold text-gray-800">Cancel</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={submitFeedback}
                    disabled={submitting}
                    className={`px-5 py-3 rounded-xl ${submitting ? 'bg-gray-400' : 'bg-secondary'}`}
                  >
                    <Text className="text-white font-semibold">
                      {submitting ? 'Submitting...' : 'Submit'}
                    </Text>
                  </TouchableOpacity>

                </View>

              </ScrollView>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>


      {/* EDIT MODAL */}
      <Modal visible={editModalVisible} transparent animationType="fade">
        <View className="flex-1 justify-center items-center bg-black/40">

          <View className="bg-white w-[90%] p-5 rounded-3xl">

            <Text className="text-xl font-bold text-primary mb-4">
              Edit Booking
            </Text>

            {/* START DATE */}
            <Text className="text-secondary px-2 py-1 text-base">Start Date</Text>
            <TouchableOpacity
              onPress={() => openEditPicker('startDate')}
              className="bg-gray-100 p-4 rounded-xl mb-3"
            >

              <Text className="font-semibold mt-1 text-gray-800">
                {formatDate(editData.start_date)}
              </Text>
            </TouchableOpacity>

            {/* END DATE */}
            <Text className="text-secondary px-2 py-1 text-base">End Date</Text>
            <TouchableOpacity
              onPress={() => openEditPicker('endDate')}
              className="bg-gray-100 p-4 rounded-xl mb-3"
            >

              <Text className="font-semibold mt-1 text-gray-800">
                {formatDate(editData.end_date)}
              </Text>
            </TouchableOpacity>

            {/* START TIME */}
            <Text className="text-secondary px-2 py-1 text-base">Start Time</Text>
            <TouchableOpacity
              onPress={() => openEditPicker('startTime')}
              className="bg-gray-100 p-4 rounded-xl mb-3"
            >

              <Text className="font-semibold mt-1 text-gray-800">
                {formatTime(editData.startTime)}
              </Text>
            </TouchableOpacity>

            {/* END TIME */}
            <Text className="text-secondary px-2 py-1 text-base">End Time</Text>
            <TouchableOpacity
              onPress={() => openEditPicker('endTime')}
              className="bg-gray-100 p-4 rounded-xl mb-3"
            >

              <Text className="font-semibold mt-1 text-gray-800">
                {formatTime(editData.endTime)}
              </Text>
            </TouchableOpacity>

            <View className="flex-row mt-4">

              <TouchableOpacity
                onPress={() => setEditModalVisible(false)}
                className="flex-1 border border-secondary p-3 rounded-xl mr-2"
              >
                <Text className="text-center">Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={updateAppointment}
                className="flex-1 bg-secondary p-3 rounded-xl ml-2"
              >
                <Text className="text-white text-center">
                  {updating ? 'Updating...' : 'Update'}
                </Text>
              </TouchableOpacity>

            </View>

          </View>

        </View>

        {/* PICKER */}
        <DateTimePickerModal
          isVisible={isPickerVisible}
          mode={
            pickerMode === 'startTime' || pickerMode === 'endTime'
              ? 'time'
              : 'date'
          }
          onConfirm={handleEditConfirm}
          onCancel={() => setPickerVisible(false)}
          display={Platform.OS === 'ios' ? 'spinner' : 'default'}
          themeVariant="light"
          textColor="#000000"

        />

      </Modal>

    </SafeAreaView>
  )
}

export default Bookings