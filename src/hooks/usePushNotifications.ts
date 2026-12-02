import { useRouter } from 'expo-router'
import { useEffect } from 'react'
import {
  registerPushTokenForCurrentUser,
  revokePushToken,
} from '../services/pushNotifications'
import { useAuthStore } from '../store/authStore'

/**
 * Crew emergency notifications.
 *
 * Only CREW registers because dispatch offers are the time-critical native
 * event today. The tapped notification deep-links to the offer screen, which
 * re-fetches the offer and trusts the server's `isLive` flag — never the push
 * payload — before showing accept/reject actions.
 */
export function usePushNotifications(): void {
  const router = useRouter()
  const status = useAuthStore((state) => state.status)
  const role = useAuthStore((state) => state.user?.role)

  useEffect(() => {
    if (status !== 'authenticated') {
      void revokePushToken()
      return
    }
    if (role !== 'CREW') {
      void revokePushToken()
      return
    }

    void registerPushTokenForCurrentUser((offerId) => {
      router.navigate({ pathname: '/(crew)/offer/[id]', params: { id: offerId } })
    }).catch(() => {
      // Permission denial, missing credentials, or network failure must never
      // block the app. The in-app offer poll remains the fallback.
    })
  }, [status, role, router])
}
