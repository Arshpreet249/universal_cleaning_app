import React, { createContext, useState, useEffect } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { jwtDecode } from 'jwt-decode'
import {REACT_APP_HOST_API_URL} from '../components/variable'
export const AuthContext = createContext()


// ✅ CHECK TOKEN EXPIRY
const isTokenExpired = (token) => {
  try {
    const decoded = jwtDecode(token)
    return decoded.exp * 1000 < Date.now()
  } catch (error) {
    return true
  }
}

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null)
  const [token, setToken] = useState(null)
  const [loading, setLoading] = useState(true)
  const [cartCount, setCartCount] = useState(0)
  const [basketItems, setBasketItems] = useState([])
  const [selectedAddress, setSelectedAddress] = useState(null)
  const [addresses, setAddresses] = useState([])

  // 🔥 LOAD USER + CHECK TOKEN
  useEffect(() => {
    const loadUser = async () => {
      try {
        const storedUser = await AsyncStorage.getItem('user')
        const storedBasket = await AsyncStorage.getItem('basket')
        const storedAddress = await AsyncStorage.getItem('selectedAddress')

        if (storedUser) {
          const parsedUser = JSON.parse(storedUser)
          const savedToken = parsedUser?.access_token

          if (savedToken && !isTokenExpired(savedToken)) {
            setUser(parsedUser)
            setToken(savedToken)
          } else {
            await AsyncStorage.multiRemove(['user', 'basket', 'selectedAddress'])
            setUser(null)
            setToken(null)
          }
        }

        if (storedBasket) {
          const parsedBasket = JSON.parse(storedBasket)
          setBasketItems(parsedBasket)
          setCartCount(parsedBasket.length)
        }

        if (storedAddress) {
          setSelectedAddress(JSON.parse(storedAddress))
        }
      } catch (error) {
        console.log('LOAD USER ERROR:', error)
      }

      setLoading(false)
    }

    loadUser()
  }, [])

  // ✅ Persist cart
  useEffect(() => {
    AsyncStorage.setItem('basket', JSON.stringify(basketItems))
    setCartCount(basketItems.length)
  }, [basketItems])

  // ✅ Persist address
  useEffect(() => {
    if (selectedAddress) {
      AsyncStorage.setItem('selectedAddress', JSON.stringify(selectedAddress))
    }
  }, [selectedAddress])

  // 🔥 LOGOUT
  const logout = async () => {
    await AsyncStorage.multiRemove(['user', 'basket', 'selectedAddress'])
    setUser(null)
    setToken(null)
    setBasketItems([])
    setCartCount(0)
    setSelectedAddress(null)
    setAddresses([])
  }

  // 🔥 DELETE ACCOUNT
const deleteAccount = async (password) => {
  try {
    const response = await fetch(`${REACT_APP_HOST_API_URL}/auth/account/delete/`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ password }),
    })

    const data = await response.json().catch(() => ({}))
    console.log('DELETE STATUS:', response.status)
    console.log('DELETE RESPONSE:', data)

    // 👇 Handle "already scheduled" as a pending state, not a hard failure
    if (!response.ok) {
      const message = data?.detail || data?.message || 'Failed to delete account'

      if (message.toLowerCase().includes('already scheduled')) {
        const scheduledDate = data?.deletion_scheduled_at
          ? data.deletion_scheduled_at
          : (() => {
              const d = new Date()
              d.setDate(d.getDate() + 6)
              return d.toISOString()
            })()

        setUser((prev) => {
          if (!prev) return prev
          const updated = {
            ...prev,
            user: {
              ...prev.user,
              deletion_requested: true,
              deletion_scheduled_at: scheduledDate,
            },
          }
          AsyncStorage.setItem('user', JSON.stringify(updated))
          return updated
        })

        return { success: false, alreadyScheduled: true, error: message }
      }

      throw new Error(message)
    }

    // Normal success path (first-time delete request)
    const scheduledDate = data?.deletion_scheduled_at
      ? data.deletion_scheduled_at
      : (() => {
          const d = new Date()
          d.setDate(d.getDate() + 6)
          return d.toISOString()
        })()

    setUser((prev) => {
      if (!prev) return prev
      const updated = {
        ...prev,
        user: {
          ...prev.user,
          deletion_requested: true,
          deletion_scheduled_at: scheduledDate,
        },
      }
      AsyncStorage.setItem('user', JSON.stringify(updated))
      return updated
    })

    return { success: true, data }
  } catch (error) {
    console.log('DELETE ERROR:', error.message)
    return { success: false, error: error.message }
  }
}

  // 🔥 CANCEL ACCOUNT DELETION
  const cancelDeleteAccount = async (password) => {
    try {
      const response = await fetch(`${REACT_APP_HOST_API_URL}/auth/account/delete/`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          password,
          cancle_request: true, 
        }),
      })

      const data = await response.json().catch(() => ({}))
      console.log('CANCEL DELETE STATUS:', response.status)
      console.log('CANCEL DELETE RESPONSE:', data)

      if (!response.ok) {
        throw new Error(data?.detail || data?.message || 'Failed to cancel deletion')
      }

      // Clear the pending-deletion flags locally
      setUser((prev) => {
        if (!prev) return prev
        const updated = {
          ...prev,
          user: {
            ...prev.user,
            deletion_requested: false,
            deletion_scheduled_at: null,
          },
        }
        AsyncStorage.setItem('user', JSON.stringify(updated))
        return updated
      })

      return { success: true, data }
    } catch (error) {
      console.log('CANCEL DELETE ERROR:', error.message)
      return { success: false, error: error.message }
    }
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        setUser,
        setToken,
        logout,
        deleteAccount,
        cancelDeleteAccount,
        loading,
        setCartCount,
        cartCount,
        basketItems,
        setBasketItems,
        selectedAddress,
        setSelectedAddress,
        addresses,
        setAddresses,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}