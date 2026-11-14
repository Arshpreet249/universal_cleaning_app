import React, { useState, useContext, useMemo, useEffect } from 'react'
import {
  View,
  Text,
  TouchableOpacity,
  ActivityIndicator,
  ScrollView,
  Alert,
  Platform,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import DateTimePickerModal from 'react-native-modal-datetime-picker'
import { Calendar } from 'react-native-calendars'
import { AuthContext } from '../context/AuthContext'
import { apiBaseUrl } from '../components/variable'
import { useNavigation, useRoute } from '@react-navigation/native'
import { ProductContext } from '../context/ProductContext'

/* ---------- date helpers (LOCAL time, no toISOString timezone bug) ---------- */
const pad = (n) => String(n).padStart(2, '0')
const toDateStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const parseDateStr = (s) => {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}
const addDays = (s, n) => {
  const d = parseDateStr(s)
  d.setDate(d.getDate() + n)
  return toDateStr(d)
}
const diffDays = (a, b) => Math.round((parseDateStr(b) - parseDateStr(a)) / 86400000)
const getRangeStrings = (a, b) => {
  const out = []
  for (let d = a; d <= b; d = addDays(d, 1)) out.push(d)
  return out
}

/* ---------- package JSON helpers (packages name these fields differently) ---------- */
const pos = (v) => (v != null && !isNaN(Number(v)) && Number(v) > 0 ? Number(v) : null)

// duration_per_session_hours | duration_hours | duration_minutes | "2 Hours per Visit" | "3-4 hrs"
const hoursOf = (o) => {
  if (!o) return null
  if (pos(o.duration_per_session_hours)) return pos(o.duration_per_session_hours)
  if (pos(o.duration_hours)) return pos(o.duration_hours)
  if (pos(o.duration_minutes)) return pos(o.duration_minutes) / 60
  if (o.duration) {
    const m = String(o.duration).match(/(\d+(?:\.\d+)?)/) // "3-4 hrs" -> 3 (first number)
    if (m) return /min/i.test(String(o.duration)) ? Number(m[1]) / 60 : Number(m[1])
  }
  return null
}

// "2 Times per Week" -> 2 per 7 days, "every 2 weeks" -> 1 per 14 days,
// "redeem anytime" / "one time" -> no per-period limit
const parseFrequency = (f, perWeek) => {
  if (pos(perWeek)) return { perPeriod: pos(perWeek), periodDays: 7 }
  const s = String(f || '').toLowerCase()
  let m = s.match(/(\d+)\s*(?:x|times?)\s*(?:per|a|\/)\s*week/)
  if (m) return { perPeriod: Number(m[1]), periodDays: 7 }
  m = s.match(/every\s*(\d+)\s*weeks?/)
  if (m) return { perPeriod: 1, periodDays: 7 * Number(m[1]) }
  if (/fortnight/.test(s)) return { perPeriod: 1, periodDays: 14 }
  if (/once.*week|1x.*week|weekly/.test(s)) return { perPeriod: 1, periodDays: 7 }
  return { perPeriod: null, periodDays: 7 }
}

const BookAppointment = () => {
  const navigation = useNavigation()
  const route = useRoute()

  const totalAmount = route?.params?.totalAmount
  const { token, basketItems } = useContext(AuthContext)
  const { products } = useContext(ProductContext)

  const [fromDate, setFromDate] = useState(new Date())
  const [date, setDate] = useState(new Date())
  const [extraDates, setExtraDates] = useState([]) // session mode: sessions after the first
  const [selectedWeekdays, setSelectedWeekdays] = useState([])
  const [startTime, setStartTime] = useState(null)
  const [endTime, setEndTime] = useState(null)

  const [pickerMode, setPickerMode] = useState(null)
  const [isPickerVisible, setPickerVisible] = useState(false)

  const [timelineData, setTimelineData] = useState(null)
  const [timelineByDate, setTimelineByDate] = useState({})
  const [timelineLoading, setTimelineLoading] = useState(false)

  const [selectedEmployeesByDate, setSelectedEmployeesByDate] = useState({})

  const [showModal, setShowModal] = useState(false)
  const [modalDate, setModalDate] = useState(null)
  const [modalData, setModalData] = useState(null)

  const [isAutoAssigned, setIsAutoAssigned] = useState(false)
  

  const todayStr = toDateStr(new Date())
  const fromStr = toDateStr(fromDate)
  const toStr = toDateStr(date)

  /* ---------- add-on detection ---------- */
  const addOnPackageIds = useMemo(() => {
    const ids = new Set()
    ;(products || []).forEach((p) => {
      try {
        const desc =
          typeof p.description === 'string' ? JSON.parse(p.description) : p.description
        if (desc?.package_name?.toUpperCase().includes('ADD ON')) ids.add(p.id)
      } catch (e) {}
    })
    return ids
  }, [products])

  /* ---------- MAIN PACKAGE (basket details + matching row from the package JSON) ---------- */
  const mainPlan = useMemo(() => {
    const main = (basketItems || []).find(
      (i) => i.details?.package_id && !addOnPackageIds.has(i.details.package_id)
    )
    if (!main) return { details: {}, row: null, desc: null }

    const details = main.details || {}
    const product = (products || []).find((p) => p.id === details.package_id)
    let desc = null
    try {
      desc =
        typeof product?.description === 'string'
          ? JSON.parse(product.description)
          : product?.description
    } catch (e) {}

    // rows live under different keys; some packages use `package_id` as the row id
    const rows = desc?.pricing || desc?.packages || desc?.sub_packages || []
    const subId = details.id
    const row =
      subId == null
        ? null
        : rows.find((r) => r.id != null && String(r.id) === String(subId)) ||
          rows.find((r) => r.id == null && String(r.package_id) === String(subId))

    return { details, row: row || null, desc }
  }, [basketItems, products, addOnPackageIds])

  /* ---------- SESSION RULES (basket details first, then the package JSON row) ---------- */
  const sessionRules = useMemo(() => {
    const { details: d, row } = mainPlan
    const pick = (k) => d?.[k] ?? row?.[k]

    const durationHours = hoursOf(d) || hoursOf(row)
    const totalSessions = pos(pick('total_sessions'))
    const validityDays =
      pos(pick('validity_days')) ||
      (pos(pick('validity_in_months')) ? pos(pick('validity_in_months')) * 30 : null)
    const { perPeriod, periodDays } = parseFrequency(
      pick('frequency'),
      pick('sessions_per_week')
    )

    return {
      frequency: pick('frequency') || null,
      durationHours,
      validityDays,
      totalSessions,
      sessionsPerPeriod: perPeriod, // null = no limit inside the validity window
      periodDays,
      // calendar mode: a multi-session package with a duration and a validity window
      isSession: !!(durationHours && validityDays && totalSessions && totalSessions > 1),
    }
  }, [mainPlan])

  const {
    isSession,
    durationHours,
    validityDays,
    sessionsPerPeriod,
    periodDays,
    totalSessions,
  } = sessionRules

  /* ---------- MULTI-WORKER FLAG + FIXED DURATION ---------- */
  const packageInfo = useMemo(
    () => ({
      hasMultipleWorkers: mainPlan.desc?.has_multiple_workers === true,
      durationHours: hoursOf(mainPlan.details) || hoursOf(mainPlan.row),
    }),
    [mainPlan]
  )

  const multiWorker = packageInfo.hasMultipleWorkers

  // session packages use their own rule; normal packages use the pricing duration
  const fixedDuration = isSession ? durationHours : packageInfo.durationHours
  const autoEnd = !!fixedDuration

  const isSingleDate = fromStr === toStr

  // session mode: first session = From Date, others come from the calendar
  const sessionDates = useMemo(
    () => [fromStr, ...extraDates].sort(),
    [fromStr, extraDates]
  )

  // every date that will be booked
  const bookingDates = isSession ? sessionDates : getRangeStrings(fromStr, toStr)

  // per-date cards are used for session mode and for multi-day ranges
  const useCards = isSession || !isSingleDate

  /* ---------- CALENDAR (session mode) ---------- */
  const minDate = fromStr
  const maxDate = isSession ? addDays(fromStr, validityDays - 1) : undefined
  const periodIndex = (d) => Math.floor(diffDays(fromStr, d) / periodDays)
  const countInPeriod = (idx) => sessionDates.filter((d) => periodIndex(d) === idx).length
  const periodLabel =
    periodDays === 7 ? 'week' : periodDays % 7 === 0 ? `${periodDays / 7} weeks` : `${periodDays} days`

  const markedDates = useMemo(() => {
    if (!isSession) return {}
    const marks = {}
    extraDates.forEach((d) => {
      marks[d] = { selected: true, selectedColor: '#2563EB' }
    })
    // first session (locked, change it with From Date)
    marks[fromStr] = { selected: true, selectedColor: '#16A34A' }

    const limitReached = sessionDates.length >= totalSessions
    for (let d = fromStr; d <= maxDate; d = addDays(d, 1)) {
      if (marks[d]) continue
      const weekFull = !!sessionsPerPeriod && countInPeriod(periodIndex(d)) >= sessionsPerPeriod
      if (limitReached || weekFull) {
        marks[d] = { disabled: true, disableTouchEvent: true }
      }
    }
    return marks
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSession, extraDates, fromStr, maxDate, totalSessions, sessionsPerPeriod, periodDays])

  const handleDayPress = (day) => {
    const dateStr = day.dateString

    if (dateStr === fromStr) {
      Alert.alert('First session', 'The first session is set by the From Date above.')
      return
    }

    if (extraDates.includes(dateStr)) {
      setExtraDates((prev) => prev.filter((d) => d !== dateStr))
      setSelectedEmployeesByDate((prev) => {
        const { [dateStr]: _, ...rest } = prev
        return rest
      })
      return
    }

    if (sessionDates.length >= totalSessions) {
      Alert.alert('Limit reached', `This package has ${totalSessions} sessions in total.`)
      return
    }

    if (sessionsPerPeriod && countInPeriod(periodIndex(dateStr)) >= sessionsPerPeriod) {
      Alert.alert(
        'Session limit',
        `You can book only ${sessionsPerPeriod} session(s) per ${periodLabel} for this package.`
      )
      return
    }

    setExtraDates((prev) => [...prev, dateStr].sort())
  }

  const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

// add every date falling on `weekday`, in date order, while respecting the limits
const addWeekdayDates = (weekday, base) => {
  const all = [fromStr, ...base]
  const added = []
  let skipped = 0

  for (let d = addDays(fromStr, 1); d <= maxDate; d = addDays(d, 1)) {
    if (parseDateStr(d).getDay() !== weekday) continue
    if (all.includes(d)) continue
    if (all.length >= totalSessions) {
      skipped++
      continue
    }
    if (
      sessionsPerPeriod &&
      all.filter((x) => periodIndex(x) === periodIndex(d)).length >= sessionsPerPeriod
    ) {
      skipped++
      continue
    }
    all.push(d)
    added.push(d)
  }

  return { added, skipped }
}

const toggleWeekday = (weekday) => {
  if (selectedWeekdays.includes(weekday)) {
    // unselect: remove every extra date on that weekday
    setSelectedWeekdays((prev) => prev.filter((w) => w !== weekday))
    const removed = extraDates.filter((d) => parseDateStr(d).getDay() === weekday)
    setExtraDates((prev) => prev.filter((d) => parseDateStr(d).getDay() !== weekday))
    setSelectedEmployeesByDate((prev) => {
      const next = { ...prev }
      removed.forEach((d) => delete next[d])
      return next
    })
    return
  }

  const { added, skipped } = addWeekdayDates(weekday, extraDates)
  if (added.length === 0) {
    Alert.alert(
      'No sessions added',
      skipped > 0
        ? 'Session limit reached for this package.'
        : 'No available dates for this weekday in the validity period.'
    )
    return
  }
  setSelectedWeekdays((prev) => [...prev, weekday])
  setExtraDates((prev) => [...prev, ...added].sort())

  if (skipped > 0) {
    Alert.alert(
      'Some dates skipped',
      `${added.length} session(s) added. ${skipped} date(s) skipped because of the package limit.`
    )
  }
}

  /* ---------- HELPERS ---------- */
  const formatTime = (time) => {
    if (!time) return ''
    const [h, m] = time.split(':')
    const hourNum = parseInt(h, 10)
    const hour = hourNum % 12 || 12
    return `${hour}:${m} ${hourNum >= 12 ? 'PM' : 'AM'}`
  }

  const formatToAPI = (dateObj) => `${pad(dateObj.getHours())}:${pad(dateObj.getMinutes())}:00`

  const isSlotValid = (slotStart, slotEnd, selStart, selEnd) =>
    slotStart <= selStart && slotEnd >= selEnd

  const filterEmployees = (data) =>
    (data?.employees || []).filter((emp) =>
      emp.free_slots?.some((slot) =>
        isSlotValid(slot.start_time, slot.end_time, startTime, endTime)
      )
    )

  // multi-worker packages: only date + start/end time needed, no employee
  const allDatesSelected = () => {
    if (multiWorker) return bookingDates.length > 0 && !!startTime && !!endTime
    return bookingDates.length > 0 && bookingDates.every((d) => selectedEmployeesByDate[d])
  }

  const getEmployees = () => {
    if (!timelineData?.employees) return []
    if (!startTime || !endTime) return []
    return filterEmployees(timelineData)
  }

  const resetUI = () => {
    setTimelineData(null)
    setTimelineByDate({})
    setSelectedEmployeesByDate({})
    setShowModal(false)
    setIsAutoAssigned(false)
  }

  /* ---------- API ---------- */
  const fetchTimeline = async (start, end, fromS, toS) => {
    try {
      setTimelineLoading(true)
      const res = await fetch(`${apiBaseUrl}employee-timeline/`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ fromDate: fromS, date: toS, startTime: start, endTime: end }),
      })
      const data = await res.json()
      setTimelineData(data?.employees ? data : null)
    } catch {
      Alert.alert('Error', 'Failed to fetch timeline')
    } finally {
      setTimelineLoading(false)
    }
  }

  const fetchTimelineForDate = async (dateStr, start, end) => {
    try {
      const res = await fetch(`${apiBaseUrl}employee-timeline/`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          fromDate: dateStr,
          date: dateStr,
          startTime: start,
          endTime: end,
        }),
      })
      const data = await res.json()
      setTimelineByDate((prev) => ({ ...prev, [dateStr]: data }))
    } catch (err) {
      console.log(err)
    }
  }

  // normal (non-session) packages: same behaviour as before
  const fetchTimelineForCurrentSelection = (start, end, fromS, toS) => {
    if (multiWorker) return // no employee timeline for multi-worker packages
    if (!start || !end) return
    const dates = getRangeStrings(fromS, toS)
    if (dates.length === 1) {
      fetchTimeline(start, end, fromS, toS)
    } else {
      setTimelineLoading(true)
      Promise.all(dates.map((d) => fetchTimelineForDate(d, start, end))).finally(() =>
        setTimelineLoading(false)
      )
    }
  }

  // session packages: load availability for any session date that has none yet
  useEffect(() => {
    if (multiWorker) return
    if (!isSession || !startTime || !endTime) return
    const missing = sessionDates.filter((d) => !timelineByDate[d])
    if (missing.length === 0) return

    setTimelineLoading(true)
    Promise.all(missing.map((d) => fetchTimelineForDate(d, startTime, endTime))).finally(() =>
      setTimelineLoading(false)
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSession, sessionDates, startTime, endTime, multiWorker])

  /* ---------- PICKER ---------- */
  const openPicker = (mode) => {
    // session packages: end date is always the same day
    if (isSession && mode === 'toDate') return
    // packages with a fixed duration: end time is automatic
    if (autoEnd && mode === 'end') return
    setPickerMode(mode)
    setPickerVisible(true)
  }

  const handleConfirm = (selected) => {
    setPickerVisible(false)

    const now = new Date()
    const minTime = new Date(now.getTime() + 2 * 60 * 60 * 1000)
    let newFromDate = fromDate
    let newToDate = date
    let newStartTime = startTime
    let newEndTime = endTime

    resetUI()

    if (pickerMode === 'fromDate') {
      if (selected < new Date().setHours(0, 0, 0, 0)) {
        Alert.alert('Invalid Date', 'You cannot select past dates')
        return
      }
      if (
        isSession &&
        toDateStr(selected) === todayStr &&
        startTime &&
        startTime < formatToAPI(minTime)
      ) {
        Alert.alert('Invalid Date', 'Start time must be at least 2 hours from now for today')
        return
      }
      newFromDate = selected
      setFromDate(selected)

      if (isSession) {
        // end date follows the start date automatically
        newToDate = selected
        setDate(selected)
        setExtraDates([]) // validity window moves with the first session
        setSelectedWeekdays([])
      }
    }

    if (pickerMode === 'toDate') {
      if (selected < fromDate && toDateStr(selected) < fromStr) {
        Alert.alert('Invalid Date', 'End date cannot be before start date')
        return
      }
      newToDate = selected
      setDate(selected)
    }

    if (pickerMode === 'start') {
      const isToday = fromStr === todayStr
      if (isToday && selected < minTime) {
        Alert.alert('Invalid Time', 'Start time must be at least 2 hours from now')
        return
      }

      newStartTime = formatToAPI(selected)
      setStartTime(newStartTime)

      if (autoEnd) {
        const endObj = new Date(selected.getTime() + fixedDuration * 60 * 60 * 1000)
        if (endObj.getDate() !== selected.getDate()) {
          Alert.alert(
            'Invalid Time',
            `A ${fixedDuration}-hour service must finish before midnight`
          )
          setStartTime(null)
          setEndTime(null)
          return
        }
        newEndTime = formatToAPI(endObj)
        setEndTime(newEndTime)
      } else {
        setEndTime(null)
        newEndTime = null
      }
    }

    if (pickerMode === 'end') {
      if (!startTime) {
        Alert.alert('Select start time first')
        return
      }
      const startDateObj = new Date()
      const [h, m] = startTime.split(':')
      startDateObj.setHours(Number(h), Number(m), 0, 0)

      if (selected < new Date(startDateObj.getTime() + 30 * 60000)) {
        Alert.alert('Invalid Time', 'End time must be at least 30 minutes after start time')
        return
      }
      newEndTime = formatToAPI(selected)
      setEndTime(newEndTime)
    }

    // non-session packages refetch here; session packages are handled by the effect
    if (!isSession && newStartTime && newEndTime) {
      fetchTimelineForCurrentSelection(
        newStartTime,
        newEndTime,
        toDateStr(newFromDate),
        toDateStr(newToDate)
      )
    }
  }

  /* ---------- AUTO ASSIGN ---------- */
  const handleAutoAssign = () => {
    if (!startTime || !endTime) {
      Alert.alert('Select Time First')
      return
    }

    const autoAssigned = {}
    bookingDates.forEach((dateStr) => {
      const sourceData = !isSession && isSingleDate ? timelineData : timelineByDate[dateStr]
      const valid = filterEmployees(sourceData)
      if (valid.length > 0) {
        autoAssigned[dateStr] = valid[Math.floor(Math.random() * valid.length)]
      }
    })

    setSelectedEmployeesByDate(autoAssigned)
    setIsAutoAssigned(true)
  }

  /* ---------- PROCEED ---------- */
  const handleProceed = () => {
    if (!allDatesSelected()) {
      Alert.alert('Incomplete', multiWorker ? 'Select a start time' : 'Assign employee for all dates')
      return
    }

    const validItems = basketItems?.filter((item) => item.details?.package_id) || []
    const packageIds = validItems.map((item) => item.details?.package_id)
    const mainItem = validItems.find((item) => !addOnPackageIds.has(item.details?.package_id))
    const subPackageId = mainItem?.details?.id ?? null
    const packageNames = basketItems?.map((item) => item.displayName)
    const bookingIds = basketItems?.map((item) => item.id)
    const assignedEmployees = bookingDates.map((d) => selectedEmployeesByDate[d]?.employee_id)

    const bookingData = bookingDates.map((dateStr) => {
      const emp = selectedEmployeesByDate[dateStr]
      return {
        start_date: dateStr,
        employee_id: multiWorker ? null : emp?.employee_id,
        assigned_to_usernames: multiWorker || !emp ? [] : [emp.employee_username],
        startTime,
        endTime,
        package_ids: packageIds,
        sub_package_id: subPackageId,
        package_names: packageNames,
        booking_ids: bookingIds,
        session_dates: isSession ? bookingDates : [],
        assigned_employes: isSession && !multiWorker ? assignedEmployees : [],
      }
    })

    const numberOfDays = bookingDates.length
    // session packages are priced for ALL sessions, so don't multiply by days
    const finalTotalAmount = isSession ? totalAmount || 0 : (totalAmount || 0) * numberOfDays

    console.log(
      'HANDLE PROCEED DATA:',
      JSON.stringify(
        {
          appointmentData: bookingData,
          totalAmount: finalTotalAmount,
          numberOfDays,
          isSession,
          multiWorker,
        },
        null,
        2
      )
    )

    navigation.navigate('Notes', {
      appointmentData: bookingData,
      totalAmount: finalTotalAmount,
      numberOfDays,
    })
  }

  /* ---------- UI helpers ---------- */
  const renderEmployeeCard = (emp, i, dateStr, bg = 'bg-blue-50') => {
    const total = Math.max(emp.timeline_summary?.total_timeline_hours || 0, 1)
    const free = (emp.total_free_time_hours / total) * 100
    const busy = (emp.total_assigned_time_hours / total) * 100
    const nextFree = emp.free_slots?.[0]
    const isSel = selectedEmployeesByDate[dateStr]?.employee_id === emp.employee_id

    return (
      <TouchableOpacity
        key={i}
        onPress={() =>
          setSelectedEmployeesByDate((prev) =>
            !isSession && isSingleDate ? { [dateStr]: emp } : { ...prev, [dateStr]: emp }
          )
        }
        className={`p-4 mb-3 rounded-xl border ${
          isSel ? `border-primary ${bg}` : 'border-gray-200 bg-white'
        }`}
      >
        <View className="flex-row justify-between items-center">
          <View>
            <Text className="font-bold">{emp.employee_name}</Text>
            <Text className="text-xs text-gray-500">@{emp.employee_username}</Text>
          </View>
          <Text className="px-2 py-1 rounded-full text-xs bg-green-100 text-green-700">
            Available
          </Text>
        </View>

        {nextFree && (
          <Text className="text-green-600 text-xs mt-1">
            Available: {formatTime(nextFree.start_time)}
          </Text>
        )}

        <View className="mt-3">
          <View className="flex-row h-2 rounded overflow-hidden">
            <View style={{ width: `${free}%` }} className="bg-green-500" />
            <View style={{ width: `${busy}%` }} className="bg-yellow-500" />
          </View>
          <Text className="text-xs text-gray-500 mt-1">
            {emp.total_free_time_hours}h free / {emp.total_assigned_time_hours}h busy
          </Text>
        </View>
      </TouchableOpacity>
    )
  }

  /* ---------- UI ---------- */
  return (
    <SafeAreaView className="flex-1 bg-blue-50 px-4">
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 100 }}>
        {/* HEADER */}
        <View className="mt-4 mb-6 p-5 rounded-2xl bg-primary shadow">
          <Text className="text-white text-center text-xl font-bold">Book Appointment</Text>
          <Text className="text-white/80 text-sm mt-1 text-center">
            Choose your preferred schedule ✨
          </Text>
        </View>

        {/* PACKAGE RULES (session packages only) */}
        {isSession && (
          <View className="bg-white p-4 rounded-xl border border-blue-200 mb-4">
            <Text className="font-semibold text-gray-900 mb-1">Your package</Text>
            <Text className="text-xs text-gray-600">Frequency: {sessionRules.frequency || 'Flexible'}</Text>
            <Text className="text-xs text-gray-600">
              {sessionsPerPeriod
                ? `${sessionsPerPeriod} session(s) per ${periodLabel}`
                : 'Book any dates within the validity period'}
            </Text>
            <Text className="text-xs text-gray-600">{durationHours} hour(s) per session</Text>
            <Text className="text-xs text-gray-600">
              Valid for {validityDays} days from your first session (until{' '}
              {parseDateStr(maxDate).toDateString()})
            </Text>
            <Text className="text-xs font-semibold text-primary mt-1">
              Selected {sessionDates.length} of {totalSessions} sessions
            </Text>
          </View>
        )}

        {/* DATE */}
        <View className="flex-row mb-4">
          <TouchableOpacity
            onPress={() => openPicker('fromDate')}
            className="flex-1 bg-white p-4 rounded-xl border border-blue-200 mx-1"
          >
            <Text className="text-secondary text-xs">
              {isSession ? 'First Session Date' : 'From Date'}
            </Text>
            <Text className="text-sm font-semibold mt-1">{fromDate.toDateString()}</Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => openPicker('toDate')}
            activeOpacity={isSession ? 1 : 0.7}
            className={`flex-1 p-4 rounded-xl border border-blue-200 mx-1 ${
              isSession ? 'bg-blue-50' : 'bg-white'
            }`}
          >
            <Text className="text-secondary text-xs">To Date{isSession ? ' (auto)' : ''}</Text>
            <Text className="text-sm font-semibold mt-1">{date.toDateString()}</Text>
          </TouchableOpacity>
        </View>

        {/* TIME */}
        <View className="flex-row mb-4">
          <TouchableOpacity
            onPress={() => openPicker('start')}
            className="flex-1 bg-white p-4 rounded-xl border border-blue-200 mx-1"
          >
            <Text className="text-secondary text-xs">Start Time</Text>
            <Text className="text-sm font-semibold mt-1">
              {startTime ? formatTime(startTime) : 'Select'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => openPicker('end')}
            activeOpacity={autoEnd ? 1 : 0.7}
            className={`flex-1 p-4 rounded-xl border border-blue-200 mx-1 ${
              autoEnd ? 'bg-blue-50' : 'bg-white'
            }`}
          >
            <Text className="text-secondary text-xs">End Time{autoEnd ? ' (auto)' : ''}</Text>
            <Text className="text-sm font-semibold mt-1">
              {endTime ? formatTime(endTime) : autoEnd ? '—' : 'Select'}
            </Text>
          </TouchableOpacity>
        </View>

        <DateTimePickerModal
          isVisible={isPickerVisible}
          mode={pickerMode === 'start' || pickerMode === 'end' ? 'time' : 'date'}
          date={
            pickerMode === 'fromDate' ? fromDate : pickerMode === 'toDate' ? date : new Date()
          }
          minimumDate={
            pickerMode === 'fromDate' || pickerMode === 'toDate' ? new Date() : undefined
          }
          onConfirm={handleConfirm}
          onCancel={() => setPickerVisible(false)}
          display={Platform.OS === 'ios' ? 'spinner' : 'default'}
          themeVariant="light"
          textColor="#000000"
        />

        {/* SESSION CALENDAR: only for packages with session rules */}
        {isSession &&
          (startTime && endTime ? (
            <View className="bg-white rounded-2xl border border-blue-100 overflow-hidden mb-4">
           <Text className="text-xs text-gray-500 px-4 pt-3">
             🟢 Green ➡️ first session.Tap dates, or pick weekdays to select all sessions on those days.
           </Text>

            <View className="flex-row justify-between px-3 pt-3 pb-1">
               {WEEKDAYS.map((label, wd) => {
                const active = selectedWeekdays.includes(wd)
                return (
                <TouchableOpacity
                 key={label}
                 onPress={() => toggleWeekday(wd)}
                 className={`px-2.5 py-2 rounded-full border ${
                 active ? 'bg-blue-600 border-blue-600' : 'bg-white border-gray-300'
                  }`}
                 >
                 <Text className={`text-xs font-semibold ${active ? 'text-white' : 'text-gray-700'}`}>
                 {label}
                 </Text>
                 </TouchableOpacity>
                       )
                     })}
                  </View> 
              <Calendar
                key={fromStr}
                current={fromStr}
                minDate={minDate}
                maxDate={maxDate}
                onDayPress={handleDayPress}
                markedDates={markedDates}
                hideExtraDays
                disableAllTouchEventsForDisabledDays
                theme={{
                  todayTextColor: '#2563EB',
                  selectedDayBackgroundColor: '#2563EB',
                  arrowColor: '#2563EB',
                }}
              />
              {extraDates.length > 0 && (
                <TouchableOpacity
                  onPress={() => {
                    setExtraDates([])
                     setSelectedWeekdays([])
                    setSelectedEmployeesByDate((prev) => {
                      const keep = {}
                      if (prev[fromStr]) keep[fromStr] = prev[fromStr]
                      return keep
                    })
                  }}
                  className="p-3 border-t border-gray-100"
                >
                  <Text className="text-center text-red-500 text-sm font-semibold">
                    Clear extra sessions
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          ) : (
            <View className="bg-white p-4 rounded-xl border border-blue-100 mb-4">
              <Text className="text-center text-gray-500 text-sm">
                Select the first session start time to open the calendar
              </Text>
            </View>
          ))}

        {timelineLoading && <ActivityIndicator size="large" className="mt-4" />}

        {/* AUTO BUTTON (hidden for multi-worker packages) */}
        {!multiWorker && (
          <TouchableOpacity
            onPress={handleAutoAssign}
            className="py-3 rounded-xl mt-4 bg-secondary"
          >
            <Text className="text-white text-center font-bold">Auto Assign</Text>
          </TouchableOpacity>
        )}

        {/* MULTI-WORKER INFO */}
        {multiWorker && (
          <View className="bg-white p-4 rounded-xl border border-blue-100 mt-4">
            <Text className="text-center text-gray-500 text-sm">
              Our team will be assigned for you. Just choose the date and start time.
            </Text>
          </View>
        )}

        {/* SINGLE DATE TIMELINE (normal packages) */}
        {!multiWorker && !useCards && timelineData && (
          <View className="mt-4">
            {getEmployees().length === 0 && (
              <Text className="text-center text-gray-400 mt-10">
                No employees available at this time
              </Text>
            )}
            {getEmployees().map((emp, i) => renderEmployeeCard(emp, i, fromStr, 'bg-blue-100'))}
          </View>
        )}

        {/* PER-DATE CARDS (multi-day range or session package) */}
        {useCards && (
          <View className="mt-4">
            {bookingDates.map((dateStr, i) => {
              const assigned = selectedEmployeesByDate[dateStr]
              return (
                <View
                  key={dateStr}
                  className="bg-white mb-5 p-4 rounded-2xl border border-blue-100 shadow-sm"
                >
                  <View className="flex-row justify-between items-center">
                    <View>
                      <Text className="text-gray-900 font-semibold text-base">
                        {parseDateStr(dateStr).toDateString()}
                      </Text>
                      <Text className="text-secondary text-xs mt-1">
                        {isSession ? `Session ${i + 1} · ` : ''}
                        {basketItems?.length || 0} Service(s)
                      </Text>
                    </View>

                    {!multiWorker && (
                      <View
                        className={`px-3 py-1 rounded-full ${
                          assigned ? 'bg-green-100' : 'bg-gray-100'
                        }`}
                      >
                        <Text
                          className={`text-xs font-semibold ${
                            assigned ? 'text-green-700' : 'text-gray-500'
                          }`}
                        >
                          {assigned ? 'Assigned' : 'Pending'}
                        </Text>
                      </View>
                    )}
                  </View>

                  {basketItems?.length > 0 && (
                    <View className="mt-3">
                      <Text className="text-gray-400 text-xs">Packages</Text>
                      {basketItems.map((item, index) => (
                        <Text key={index} className="text-gray-800 font-medium">
                          • {item.displayName}
                        </Text>
                      ))}
                    </View>
                  )}

                  {!multiWorker && (
                    <View className="mt-3">
                      <Text className="text-gray-400 text-xs">Assigned Employee</Text>
                      <Text className="text-gray-800 font-semibold">
                        {assigned?.employee_name || 'Not selected'}
                      </Text>
                    </View>
                  )}

                  <View className="flex-row justify-between mt-4">
                    <View>
                      <Text className="text-gray-400 text-xs">Start</Text>
                      <Text className="text-gray-700 text-sm font-medium">
                        {startTime ? formatTime(startTime) : '--'}
                      </Text>
                    </View>
                    <View>
                      <Text className="text-gray-400 text-xs">End</Text>
                      <Text className="text-gray-700 text-sm font-medium">
                        {endTime ? formatTime(endTime) : '--'}
                      </Text>
                    </View>
                  </View>

                  {!multiWorker && (
                    <TouchableOpacity
                      className="mt-4 bg-secondary py-3 rounded-xl"
                      onPress={() => {
                        if (!startTime || !endTime) {
                          Alert.alert('Select Time First')
                          return
                        }
                        setModalDate(dateStr)
                        setModalData(timelineByDate[dateStr])
                        setShowModal(true)
                      }}
                    >
                      <Text className="text-white text-center font-semibold">Assign Employee</Text>
                    </TouchableOpacity>
                  )}
                </View>
              )
            })}
          </View>
        )}
      </ScrollView>

      <View className="bottom-0 left-0 right-0 p-4 border-t border-gray-200">
        <TouchableOpacity
          onPress={handleProceed}
          disabled={!allDatesSelected()}
          className={`py-3 rounded-xl ${allDatesSelected() ? 'bg-primary' : 'bg-gray-300'}`}
        >
          <Text className="text-white text-center font-bold text-base">Proceed</Text>
        </TouchableOpacity>
      </View>

      {/* MODAL */}
      {showModal && !multiWorker && (
        <View className="absolute inset-0 bg-black/40 px-4 py-10 justify-center">
          <View className="bg-white p-4 rounded-2xl max-h-[80%]">
            <Text className="font-bold mb-3 text-center">
              {modalDate ? parseDateStr(modalDate).toDateString() : ''}
            </Text>

            <ScrollView>
              {filterEmployees(timelineByDate[modalDate] || modalData).map((emp, i) =>
                renderEmployeeCard(emp, i, modalDate)
              )}

              {(timelineByDate[modalDate] || modalData)?.employees &&
                filterEmployees(timelineByDate[modalDate] || modalData).length === 0 && (
                  <View className="items-center mt-10">
                    <Text className="text-gray-400">No employees available at this time</Text>
                  </View>
                )}
            </ScrollView>

            <TouchableOpacity
              onPress={() => setShowModal(false)}
              className="bg-primary mt-3 p-3 rounded"
            >
              <Text className="text-white text-center font-semibold">Confirm</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}
    </SafeAreaView>
  )
}

export default BookAppointment