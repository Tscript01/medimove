# Native push notifications (crew dispatch offers)

MediMove uses **Expo Push Service** (APNs for iOS, FCM for Android) for time-critical
dispatch alerts. REST polling remains the authoritative fallback while the app is
open; a push notification is only a wake-up hint that opens the offer screen, which
re-fetches the offer and obeys the server's `isLive` flag.

## What is wired

- `expo-notifications` and its config plugin are installed.
- `src/services/pushNotifications.ts` asks permission, gets the Expo push token,
  registers it with the backend, and deep-links a tapped dispatch offer.
- `src/hooks/usePushNotifications.ts` registers tokens only for `CREW` sessions.
- Backend endpoints:
  - `POST /api/notifications/push-token/register`
  - `POST /api/notifications/push-token/revoke`
- Backend push adapter sends through `https://exp.host/--/api/v2/push/send`,
  revokes dead tokens, and lets the outbox own retries. It never marks a failed
  ticket as sent.

## Deployment requirements

1. Link the app to an Expo/EAS project. The project ID is read from app config,
   `Constants.easConfig`, or `EXPO_PUBLIC_EAS_PROJECT_ID` in `.env`.
2. Configure Android FCM V1 credentials in Expo.
3. Configure iOS APNs credentials (requires a paid Apple Developer account).
4. Build a development or production build: `npx expo run:android`,
   `npx expo run:ios`, or `eas build`. **Expo Go does not include push notifications.**
5. On the backend, set `PUSH_PROVIDER=expo`. If enhanced push security is enabled
   in the Expo dashboard, also set `PUSH_API_KEY` to the Expo access token.

No token is registered until the user grants notification permission. Logout revokes
the token for that user. If a device signs in as another user, the token moves to
that user so alerts never follow the previous account.
