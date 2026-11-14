
import React, { useState, useContext } from 'react'
import {
  View,
  Text,
  TouchableOpacity,
  Image,
  ScrollView,
  Modal,
  TextInput,
  ActivityIndicator,
  Alert
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useNavigation } from '@react-navigation/native'
import { AuthContext } from '../context/AuthContext'

// Deletion happens 6 days after the request was made
const DELETION_GRACE_DAYS = 6

// Days remaining until permanent deletion, computed from the request timestamp
const getDaysRemaining = (requestedAt) => {
  if (!requestedAt) return null
  const requested = new Date(requestedAt).getTime()
  const target = requested + DELETION_GRACE_DAYS * 24 * 60 * 60 * 1000
  const now = Date.now()
  const diffMs = target - now
  if (diffMs <= 0) return 0
  return Math.ceil(diffMs / (1000 * 60 * 60 * 24))
}

export default function Profile() {
  const navigation = useNavigation()
  const { user, token, logout, deleteAccount, cancelDeleteAccount } = useContext(AuthContext)

  const [deleteModalVisible, setDeleteModalVisible] = useState(false)
  const [cancelModalVisible, setCancelModalVisible] = useState(false)
  const [password, setPassword] = useState('')
  const [processing, setProcessing] = useState(false)
  const [error, setError] = useState('')

  // Local override so the banner updates instantly, even if AuthContext's
  // `user` object doesn't get refreshed right after delete/cancel calls.
  // null = defer to whatever `user` says; true/false = force it locally.
  const [localDeletionOverride, setLocalDeletionOverride] = useState(null)
  const [localRequestedAtOverride, setLocalRequestedAtOverride] = useState(null)

  // These match the actual API response fields
  const deletionPending =
    localDeletionOverride !== null
      ? localDeletionOverride
      : user?.user?.applied_for_account_deletion === true
  const deletionRequestedAt =
    localRequestedAtOverride !== null
      ? localRequestedAtOverride
      : user?.user?.deletion_requested_at
  const daysRemaining = getDaysRemaining(deletionRequestedAt)

  const MenuItem = ({ icon, title, subtitle, onPress, danger }) => (
    <TouchableOpacity
      onPress={onPress}
      className="flex-row items-center bg-gray-50 p-4 rounded-xl mb-3 shadow-sm"
    >
      <Image source={icon} className="w-10 h-10 mr-3" />
      <View className="flex-1">
        <Text className={`text-base font-semibold ${danger ? 'text-red-500' : 'text-black'}`}>
          {title}
        </Text>
        {subtitle && (
          <Text className="text-xs text-gray-500 mt-1">{subtitle}</Text>
        )}
      </View>
      <Text className="text-lg text-gray-400">›</Text>
    </TouchableOpacity>
  )

  const closeModals = () => {
    setDeleteModalVisible(false)
    setCancelModalVisible(false)
    setPassword('')
    setError('')
  }

  const handleConfirmDelete = async () => {
    if (!password) {
      setError('Please enter your password')
      return
    }
    setProcessing(true)
    setError('')

    const result = await deleteAccount(password)

    setProcessing(false)

    if (result.success) {
      // Show the banner right away, without waiting on context/user refresh
      setLocalDeletionOverride(true)
      setLocalRequestedAtOverride(result.deletion_requested_at || new Date().toISOString())
      closeModals()
      Alert.alert(
        'Deletion Requested',
        'Your account is scheduled for deletion in 6 days. You can cancel anytime before then.'
      )
    } else if (result.alreadyScheduled) {
      setLocalDeletionOverride(true)
      closeModals()
      Alert.alert(
        'Deletion Already Pending',
        'Your account already has a deletion scheduled. You can cancel it from the banner below.'
      )
    } else {
      setError(result.error || 'Something went wrong. Please try again.')
    }
  }

  const handleConfirmCancel = async () => {
    if (!password) {
      setError('Please enter your password')
      return
    }
    setProcessing(true)
    setError('')

    const result = await cancelDeleteAccount(password)

    setProcessing(false)

    if (result.success) {
      // Hide the banner right away, without waiting on context/user refresh
      setLocalDeletionOverride(false)
      setLocalRequestedAtOverride(null)
      closeModals()
      Alert.alert('Deletion Cancelled', 'Your account deletion request has been cancelled.')
    } else {
      setError(result.error || 'Something went wrong. Please try again.')
    }
  }

  return (
    <SafeAreaView className="flex-1 bg-white px-4">
      <ScrollView showsVerticalScrollIndicator={false}>
        <Text className="text-2xl font-bold my-5 text-primary text-center">
          Profile
        </Text>

        {!token ? (
          <MenuItem
            icon={require('../assets/icons/signin.png')}
            title="Login / Register"
            subtitle="Access or create your account"
            onPress={() => navigation.navigate('Auth')}
          />
        ) : (
          <>
            <View className="flex-row items-center justify-between">
              <View className="p-4">
            
                <Text className="text-lg font-semibold text-gray-800">
                 Welcome 👋 {user?.user?.username}
                 </Text>
                <Text className="text-sm text-gray-500">
                  Manage your account & orders
                </Text>
              </View>
            </View>

            {deletionPending && (
              <View className="bg-yellow-50 border border-yellow-300 rounded-xl p-4 mb-3">
                <Text className="text-sm font-semibold text-yellow-800 mb-1">
                  Account deletion pending
                </Text>
                <Text className="text-xs text-yellow-700 mb-3">
                  {daysRemaining !== null
                    ? `You have ${daysRemaining} day${daysRemaining === 1 ? '' : 's'} left to cancel before your account is permanently deleted.`
                    : 'Your account is scheduled for deletion. You have 6 days from your request to cancel.'}
                </Text>
                <TouchableOpacity
                  onPress={() => setCancelModalVisible(true)}
                  className="bg-yellow-500 rounded-xl py-2 items-center"
                >
                  <Text className="text-white font-semibold">Cancel Deletion</Text>
                </TouchableOpacity>
              </View>
            )}

            <MenuItem
              icon={require('../assets/icons/address.png')}
              title="Address"
              subtitle="View and edit profile"
              onPress={() => navigation.navigate('Address')}
            />

            <MenuItem
              icon={require('../assets/icons/payment.png')}
              title="Payment History"
              subtitle="All Payment Transactions"
              onPress={() => navigation.navigate('PaymentTransaction')}
            />

            <MenuItem
              icon={require('../assets/icons/coin.png')}
              title="Coin History"
              subtitle="All Coin Transactions"
              onPress={() => navigation.navigate('CoinTransaction')}
            />

            <MenuItem
              icon={require('../assets/icons/logout.png')}
              title="Logout"
              danger
              onPress={logout}
            />

            {!deletionPending && (
              <MenuItem
                icon={require('../assets/icons/deleteaccount.png')}
                title="Account Delete"
                subtitle="Permanently delete your account"
                danger
                onPress={() => setDeleteModalVisible(true)}
              />
            )}
          </>
        )}
      </ScrollView>

      {/* DELETE MODAL */}
      <Modal
        visible={deleteModalVisible}
        transparent
        animationType="fade"
        onRequestClose={closeModals}
      >
        <View className="flex-1 bg-black/50 justify-center items-center px-6">
          <View className="bg-white w-full rounded-2xl p-5">
            <Text className="text-lg font-bold text-red-500 mb-2">Delete Account</Text>
            <Text className="text-sm text-gray-600 mb-4">
              This will schedule your account for permanent deletion in 6 days. Enter your password to confirm.
            </Text>
            <TextInput
              placeholder="Password"
              secureTextEntry
              value={password}
              onChangeText={(text) => { setPassword(text); setError('') }}
              className="border border-gray-300 rounded-xl px-4 py-3 mb-2"
            />
            {error ? <Text className="text-xs text-red-500 mb-2">{error}</Text> : null}
            <View className="flex-row justify-end mt-3">
              <TouchableOpacity onPress={closeModals} className="px-4 py-2 mr-2" disabled={processing}>
                <Text className="text-gray-500 font-semibold">Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleConfirmDelete}
                className="bg-red-500 px-5 py-2 rounded-xl flex-row items-center"
                disabled={processing}
              >
                {processing ? <ActivityIndicator color="#fff" size="small" /> : <Text className="text-white font-semibold">Delete</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* CANCEL DELETION MODAL */}
      <Modal
        visible={cancelModalVisible}
        transparent
        animationType="fade"
        onRequestClose={closeModals}
      >
        <View className="flex-1 bg-black/50 justify-center items-center px-6">
          <View className="bg-white w-full rounded-2xl p-5">
            <Text className="text-lg font-bold text-yellow-600 mb-2">Cancel Deletion</Text>
            <Text className="text-sm text-gray-600 mb-4">
              Enter your password to cancel your pending account deletion.
            </Text>
            <TextInput
              placeholder="Password"
              secureTextEntry
              value={password}
              onChangeText={(text) => { setPassword(text); setError('') }}
              className="border border-gray-300 rounded-xl px-4 py-3 mb-2"
            />
            {error ? <Text className="text-xs text-red-500 mb-2">{error}</Text> : null}
            <View className="flex-row justify-end mt-3">
              <TouchableOpacity onPress={closeModals} className="px-4 py-2 mr-2" disabled={processing}>
                <Text className="text-gray-500 font-semibold">Back</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleConfirmCancel}
                className="bg-yellow-500 px-5 py-2 rounded-xl flex-row items-center"
                disabled={processing}
              >
                {processing ? <ActivityIndicator color="#fff" size="small" /> : <Text className="text-white font-semibold">Confirm</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  )
}