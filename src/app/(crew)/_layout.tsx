import { Redirect, Stack } from 'expo-router'
import { RoleGate } from '@/components/RoleGate'
import { useAuthStore } from '@/store/authStore'
import { useAppTheme } from '@/theme'

/**
 * Crew has its own navigator. It deliberately does not reuse the requester tabs:
 * Wallet, Vault and Track My Journey are patient-only concepts.
 *
 * Headers are drawn inside each screen with `AppHeader` so every crew screen
 * gets the same safe-area treatment, subtitle and trailing controls.
 */
export default function CrewLayout() {
  const t = useAppTheme()
  const status = useAuthStore((state) => state.status)

  if (status === 'unauthenticated') return <Redirect href="/(auth)/login" />

  return (
    <RoleGate allow={['CREW']}>
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: t.colors.bg },
        }}
      >
        <Stack.Screen name="home" />
        <Stack.Screen name="offer/[id]" />
        <Stack.Screen name="trip/[id]" />
        <Stack.Screen name="profile" />
      </Stack>
    </RoleGate>
  )
}
