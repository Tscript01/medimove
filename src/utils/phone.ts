import { Alert, Linking } from 'react-native'

/** Strip formatting characters but keep the leading `+` for international numbers. */
export function normalizePhone(phone: string): string {
  const trimmed = phone.trim()
  const plus = trimmed.startsWith('+') ? '+' : ''
  return `${plus}${trimmed.replace(/[^\d]/g, '')}`
}

/** Open the device dialer with a real number. Never fabricates a contact. */
export async function callPhone(phone: string | null | undefined): Promise<void> {
  const number = normalizePhone(phone ?? '')
  if (!number) return
  const url = `tel:${number}`
  try {
    const supported = await Linking.canOpenURL(url)
    if (!supported) {
      Alert.alert('Cannot call', 'This device cannot open the phone app.')
      return
    }
    await Linking.openURL(url)
  } catch {
    Alert.alert('Cannot call', 'The phone app could not be opened.')
  }
}
