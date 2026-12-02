import * as Haptics from 'expo-haptics'
import { useLocalSearchParams } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { AppState, RefreshControl, StyleSheet, View } from 'react-native'
import {
  AppHeader,
  AppInput,
  AppText,
  Badge,
  Button,
  Card,
  ConfirmationSheet,
  ErrorState,
  LoadingState,
  Notice,
  Screen,
} from '@/components/ui'
import { useAsync } from '@/hooks/useAsync'
import { useSafeNavigation } from '@/hooks/useSafeNavigation'
import { crewService } from '@/services/crew.service'
import { useAppTheme } from '@/theme'
import type { Booking, DispatchOffer } from '@/types'
import {
  emergencyCategoryLabel,
  formatDateTime,
  formatDistance,
  formatNaira,
  secondsUntil,
  titleCase,
} from '@/utils/format'
import { callPhone } from '@/utils/phone'

const POLL_MS = 5000

function DetailRow({ label, value }: { label: string; value: string }) {
  const t = useAppTheme()
  return (
    <View style={styles.detailRow}>
      <AppText variant="caption" color="textMuted">
        {label}
      </AppText>
      <AppText variant="label" style={{ color: t.colors.text }} numberOfLines={2}>
        {value}
      </AppText>
    </View>
  )
}

function CallRow({ numbers }: { numbers: { label: string; value: string | null | undefined }[] }) {
  const available = numbers.filter((item) => Boolean(item.value))
  if (available.length === 0) return null
  return (
    <View style={styles.callRow}>
      {available.map((item) => (
        <Button
          key={item.label}
          label={`Call ${item.label}`}
          icon="call-outline"
          variant="secondary"
          size="sm"
          fullWidth={false}
          onPress={() => void callPhone(item.value)}
        />
      ))}
    </View>
  )
}

export default function CrewOfferScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const navigation = useSafeNavigation()
  const t = useAppTheme()

  const [reason, setReason] = useState('')
  const [accepting, setAccepting] = useState(false)
  const [rejecting, setRejecting] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [acceptOpen, setAcceptOpen] = useState(false)
  const [rejectOpen, setRejectOpen] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const busyRef = useRef(false)
  const mountedRef = useRef(true)

  const state = useAsync(async () => {
    const [bookingResult, offersResult] = await Promise.all([
      crewService.booking(id),
      crewService.offers(),
    ])
    const offer = offersResult.offers.find((item) => item.id === id) ?? null
    return { booking: bookingResult.booking, offer }
  }, [id])
  const refreshOffer = state.refresh

  const booking: Booking | null = state.data?.booking ?? null
  const offer: DispatchOffer | null = state.data?.offer ?? null
  // The server owns expiry. A stale offer that was live on load must be
  // re-read before acting; both accept and reject re-check it server-side.
  const actionable = offer?.status === 'PENDING' && offer.isLive === true
  const remaining = secondsUntil(offer?.expiresAt, now)
  const busy = accepting || rejecting

  useEffect(() => {
    mountedRef.current = true
    const tick = setInterval(() => setNow(Date.now()), 1000)
    return () => {
      mountedRef.current = false
      clearInterval(tick)
    }
  }, [])

  // Offers are short-lived. Poll quietly in the foreground and on resume; the
  // API's `isLive` flag, not this timer, controls whether actions are enabled.
  useEffect(() => {
    const poll = () => {
      if (mountedRef.current && !busyRef.current) refreshOffer()
    }
    const interval = setInterval(poll, POLL_MS)
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') poll()
    })
    return () => {
      clearInterval(interval)
      subscription.remove()
    }
  }, [refreshOffer])

  const accept = async () => {
    if (!actionable || !booking || busyRef.current) return
    busyRef.current = true
    setAcceptOpen(false)
    setAccepting(true)
    setActionError(null)
    try {
      const result = await crewService.acceptOffer(id)
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {})
      navigation.replace({ pathname: '/(crew)/trip/[id]', params: { id: result.booking.id } })
    } catch (err) {
      setActionError((err as Error).message || 'The offer could not be accepted.')
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {})
      state.refresh()
    } finally {
      busyRef.current = false
      setAccepting(false)
    }
  }

  const reject = async () => {
    if (!actionable || busyRef.current) return
    busyRef.current = true
    setRejectOpen(false)
    setRejecting(true)
    setActionError(null)
    try {
      await crewService.rejectOffer(id, reason.trim() || undefined)
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {})
      navigation.back()
    } catch (err) {
      setActionError((err as Error).message || 'The offer could not be rejected.')
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {})
      state.refresh()
    } finally {
      busyRef.current = false
      setRejecting(false)
    }
  }

  const header = (
    <AppHeader
      title="Dispatch offer"
      subtitle={booking?.reference ?? 'Review and respond'}
      showBack
      right={
        offer ? (
          <Badge
            label={remaining == null ? 'Expiry unknown' : remaining === 0 ? 'Expired' : `${remaining}s left`}
            tone={remaining != null && remaining > 0 ? (remaining <= 10 ? 'danger' : 'warning') : 'neutral'}
            icon="timer-outline"
          />
        ) : null
      }
    />
  )

  return (
    <Screen
      scroll
      avoidKeyboard
      header={header}
      refreshControl={
        <RefreshControl
          refreshing={state.refreshing}
          onRefresh={() => state.refresh()}
          tintColor={t.colors.primary}
        />
      }
      contentStyle={styles.content}
      footer={
        booking ? (
          <View style={styles.footer}>
            <Button
              label={accepting ? 'Accepting…' : 'Accept offer'}
              onPress={() => setAcceptOpen(true)}
              loading={accepting}
              disabled={!actionable || busy}
              icon="checkmark-circle-outline"
              size="lg"
            />
            <Button
              label={rejecting ? 'Rejecting…' : 'Reject offer'}
              onPress={() => setRejectOpen(true)}
              loading={rejecting}
              disabled={!actionable || busy}
              variant="secondary"
              icon="close-circle-outline"
              size="lg"
            />
          </View>
        ) : null
      }
    >
      {state.loading ? <LoadingState message="Loading dispatch offer…" /> : null}
      {state.error ? (
        <ErrorState message={state.error} actionLabel="Try again" onAction={state.reload} />
      ) : null}

      {!state.loading && !state.error && !offer ? (
        <Notice tone="warning" text="This offer is no longer available in your offer list." />
      ) : null}

      {!actionable && offer ? (
        <Notice
          tone="warning"
          text={`This offer is ${titleCase(offer.status)}. Only a live, pending offer can be accepted or rejected.`}
        />
      ) : null}
      {actionError ? <Notice tone="danger" text={actionError} /> : null}

      {booking ? (
        <>
          <Card borderColor={actionable ? 'primary' : 'border'}>
            <View style={styles.rowBetween}>
              <Badge label="Offer" tone="warning" icon="flash-outline" />
              {offer ? (
                <Badge
                  label={offer.isLive ? 'Live' : 'Not live'}
                  tone={offer.isLive ? 'success' : 'neutral'}
                  icon={offer.isLive ? 'radio-button-on-outline' : 'time-outline'}
                />
              ) : null}
            </View>
            <AppText variant="display" style={styles.title}>
              {booking.reference}
            </AppText>
            <AppText variant="caption" color="textMuted">
              {booking.emergencyCategory
                ? emergencyCategoryLabel(booking.emergencyCategory)
                : 'Category not provided'}
            </AppText>
            <View style={styles.factRow}>
              <View style={styles.fact}>
                <AppText variant="micro" color="textFaint">
                  Distance
                </AppText>
                <AppText variant="subheading">{formatDistance(booking.distanceKm)}</AppText>
              </View>
              <View style={styles.fact}>
                <AppText variant="micro" color="textFaint">
                  Confirmed fare
                </AppText>
                <AppText variant="subheading">{formatNaira(booking.estimatedFare)}</AppText>
              </View>
            </View>
            <View
              style={[
                styles.countdownBar,
                {
                  backgroundColor:
                    remaining != null && remaining <= 10 ? t.colors.emergency : t.colors.primary,
                },
              ]}
            />
          </Card>

          <Card>
            <AppText variant="heading">Pickup</AppText>
            <AppText variant="body" style={styles.spaced}>
              {booking.pickupAddress}
            </AppText>
            {booking.landmark ? (
              <AppText variant="caption" color="textMuted" style={styles.spaced}>
                Landmark: {booking.landmark}
              </AppText>
            ) : null}
            <AppText variant="micro" color="textFaint" style={styles.spaced}>
              {booking.pickupLat}, {booking.pickupLng}
            </AppText>
          </Card>

          <Card>
            <AppText variant="heading">Destination</AppText>
            <AppText variant="body" style={styles.spaced}>
              {booking.destAddress || 'Destination address not provided'}
            </AppText>
            {booking.destLat != null && booking.destLng != null ? (
              <AppText variant="micro" color="textFaint" style={styles.spaced}>
                {booking.destLat}, {booking.destLng}
              </AppText>
            ) : null}
          </Card>

          <Card>
            <AppText variant="heading">Contact</AppText>
            <DetailRow
              label="Patient"
              value={booking.patientName || (booking.isForSelf ? 'Requester' : 'Not provided')}
            />
            <DetailRow label="Callback" value={booking.callbackPhone ?? 'Not provided'} />
            {booking.provider?.phone ? (
              <DetailRow label="Provider" value={booking.provider.phone} />
            ) : null}
            <CallRow
              numbers={[
                { label: 'callback', value: booking.callbackPhone },
                { label: 'patient', value: booking.patientPhone },
                { label: 'provider', value: booking.provider?.phone },
              ]}
            />
          </Card>

          <Card>
            <AppText variant="heading">Trip details</AppText>
            <DetailRow label="Distance" value={formatDistance(booking.distanceKm)} />
            <DetailRow label="Confirmed fare" value={formatNaira(booking.estimatedFare)} />
            <DetailRow label="Offered at" value={formatDateTime(offer?.offeredAt)} />
            <DetailRow label="Expires at" value={formatDateTime(offer?.expiresAt)} />
            {offer?.round ? <DetailRow label="Offer round" value={String(offer.round)} /> : null}
            {booking.assignedAmbulanceId ? (
              <DetailRow label="Vehicle" value={booking.assignedAmbulanceId} />
            ) : null}
          </Card>

          <Notice
            tone="info"
            text="Accepting assigns this trip to you. Do not accept until you are ready to respond."
          />

          <Card>
            <AppText variant="heading">Reject reason</AppText>
            <AppText variant="caption" color="textMuted">
              Optional. The booking returns to dispatch for another attempt.
            </AppText>
            <AppInput
              label="Reason (optional)"
              value={reason}
              onChangeText={setReason}
              placeholder="e.g. vehicle unavailable"
              maxLength={500}
            />
          </Card>
        </>
      ) : null}

      <ConfirmationSheet
        visible={acceptOpen}
        onClose={() => setAcceptOpen(false)}
        title="Accept this offer?"
        subtitle={booking?.reference}
        message="The trip will be assigned to you only after the backend confirms acceptance."
        confirmLabel="Accept offer"
        cancelLabel="Not yet"
        loading={accepting}
        onConfirm={() => void accept()}
      />

      <ConfirmationSheet
        visible={rejectOpen}
        onClose={() => setRejectOpen(false)}
        title="Reject this offer?"
        subtitle={booking?.reference}
        message={reason.trim() ? `${reason.trim()}. Dispatch can offer it to another crew.` : 'Dispatch can offer it to another crew.'}
        confirmLabel="Reject offer"
        cancelLabel="Keep it"
        loading={rejecting}
        onConfirm={() => void reject()}
      />
    </Screen>
  )
}

const styles = StyleSheet.create({
  content: { gap: 16, paddingBottom: 8 },
  footer: { gap: 10 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { marginTop: 12 },
  factRow: { flexDirection: 'row', gap: 12, marginTop: 16 },
  fact: { flex: 1, gap: 3 },
  countdownBar: { height: 5, borderRadius: 3, marginTop: 14 },
  spaced: { marginTop: 8 },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 6,
  },
  callRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
})
