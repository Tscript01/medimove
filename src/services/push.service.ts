import { http } from './api'

/** Native push-token API. Tokens are user-scoped by the server session. */
export interface RegisterPushTokenInput {
  token: string
  platform: 'ios' | 'android'
}

export interface RegisteredPushToken {
  token: string
  platform: 'ios' | 'android'
  revokedAt: string | null
}

export const pushService = {
  registerToken: (input: RegisterPushTokenInput) =>
    http.post<{ success: boolean; token: RegisteredPushToken }>(
      '/notifications/push-token/register',
      input,
    ),

  revokeToken: (token: string) =>
    http.post<{ success: boolean }>('/notifications/push-token/revoke', { token }),
}
