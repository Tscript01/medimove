import Constants from 'expo-constants'
import { Platform } from 'react-native'
import { pushService } from './push.service'

type NotificationsModule = typeof import('expo-notifications')
type NotificationResponse = Parameters<
  Parameters<NotificationsModule['addNotificationResponseReceivedListener']>[0]
>[0]

const TOKEN_PATTERN = /^ExponentPushToken\[.+\]$/
const DISPATCH_CHANNEL_ID = 'medimove-dispatches'
const handledNotificationIds = new Set<string>()

let handlerConfigured = false
let currentToken: string | null = null
let registrationPromise: Promise<string | null> | null = null
let responseSubscription: { remove(): void } | null = null
let onDispatchOffer: ((offerId: string) => void) | null = null

function stringValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function pushPlatform(): 'ios' | 'android' | null {
  return Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : null
}

function handleResponse(response: NotificationResponse): void {
  const data = response.notification.request.content.data as Record<string, unknown>
  const notificationId = stringValue(data.notificationId)

  // A cold-start tap can reach both the listener and the initial-response read.
  if (notificationId && handledNotificationIds.has(notificationId)) return
  if (notificationId) {
    handledNotificationIds.add(notificationId)
    if (handledNotificationIds.size > 50) {
      const oldest = handledNotificationIds.values().next().value
      if (oldest) handledNotificationIds.delete(oldest)
    }
  }

  if (data.type === 'DISPATCH_OFFER') {
    const offerId = stringValue(data.offerId)
    const expiresAt = stringValue(data.expiresAt)
    // A cold start can replay an old tap. The server still owns expiry, but do
    // not navigate for a notification whose payload already expired.
    const expired = expiresAt != null && Date.parse(expiresAt) <= Date.now()
    if (offerId && !expired) onDispatchOffer?.(offerId)
  }
}

async function register(): Promise<string | null> {
  const platform = pushPlatform()
  if (!platform) return null

  const Notifications = await import('expo-notifications')

  if (!handlerConfigured) {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldPlaySound: true,
        shouldSetBadge: false,
        shouldShowBanner: true,
        shouldShowList: true,
      }),
    })
    handlerConfigured = true
  }

  if (platform === 'android') {
    await Notifications.setNotificationChannelAsync(DISPATCH_CHANNEL_ID, {
      name: 'Dispatch offers',
      description: 'Time-sensitive ambulance job offers.',
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 250, 250],
      sound: 'default',
    })
  }

  const existing = await Notifications.getPermissionsAsync()
  let status = existing.status
  if (status !== 'granted') {
    const requested = await Notifications.requestPermissionsAsync()
    status = requested.status
  }
  if (status !== 'granted') return null

  const projectId =
    Constants.expoConfig?.extra?.eas?.projectId ??
    Constants.easConfig?.projectId ??
    process.env.EXPO_PUBLIC_EAS_PROJECT_ID
  if (!projectId) {
    console.warn('Native push skipped: no Expo project ID is configured.')
    return null
  }

  const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data
  if (!TOKEN_PATTERN.test(token)) return null

  if (!responseSubscription) {
    responseSubscription = Notifications.addNotificationResponseReceivedListener(handleResponse)
  }
  const initialResponse = await Notifications.getLastNotificationResponseAsync()
  if (initialResponse) handleResponse(initialResponse)

  if (currentToken !== token) {
    await pushService.registerToken({ token, platform })
    currentToken = token
  }
  return token
}

/**
 * Requests notification permission and registers the device with the backend.
 * Safe to call on every sign-in; repeated calls with the same token are a
 * no-op on the server. Push delivery itself requires a development/production
 * build — Expo Go does not include the native module.
 */
export function registerPushTokenForCurrentUser(
  onOffer: (offerId: string) => void,
): Promise<string | null> {
  onDispatchOffer = onOffer
  if (registrationPromise) return registrationPromise

  registrationPromise = register().finally(() => {
    registrationPromise = null
  })
  return registrationPromise
}

/** Best-effort cleanup on logout so another account cannot receive this device's alerts. */
export async function revokePushToken(): Promise<void> {
  const token = currentToken
  currentToken = null
  if (!token) return
  try {
    await pushService.revokeToken(token)
  } catch {
    // Logout must still succeed when the network or server is unavailable.
  }
}
