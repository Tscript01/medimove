import { Ionicons } from '@expo/vector-icons'
import * as Haptics from 'expo-haptics'
import { useLocalSearchParams } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, Linking, RefreshControl, StyleSheet, View } from 'react-native'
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
import { useCrewLocationSharing } from '@/hooks/useCrewLocationSharing'
import { crewService } from '@/services/crew.service'
import { useAppTheme } from '@/theme'
import type { Booking, BookingStatus, CrewTripStatus, Payment, TrackingView } from '@/types'
import {
  bookingStatusMeta,
  emergencyCategoryLabel,
  formatDistance,
  formatNaira,
  titleCase,
} from '@/utils/format'
import { callPhone } from '@/utils/phone'

const MILESTONES: CrewTripStatus[] = [
  'EN_ROUTE',
  'ARRIVED',
  'PATIENT_ON_BOARD',
  'AT_HOSPITAL',
  'COMPLETED',
]
const ACTIVE_STATUSES: BookingStatus[] = [
  'ACCEPTED',
  'EN_ROUTE',
  'ARRIVED',
  'PATIENT_ON_BOARD',
  'AT_HOSPITAL',
]
const TERMINAL_STATUSES: BookingStatus[] = ['COMPLETED', 'CANCELLED', 'FAILED']
const POLL_MS = 3000

function nextMilestone(status: BookingStatus | null | undefined): CrewTripStatus | null {
  if (!status) return null
  if (status === 'ACCEPTED') return 'EN_ROUTE'
  const index = MILESTONES.indexOf(status as CrewTripStatus)
  return index >= 0 && index < MILESTONES.length - 1 ? MILESTONES[index + 1] : null
}

function shortTime(iso: string | null | undefined): string {
  if (!iso) return 'time unknown'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'time unknown'
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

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

function CallShortcuts({ booking }: { booking: Booking }) {
  const numbers = [
    { label: 'callback', value: booking.callbackPhone },
    { label: 'patient', value: booking.patientPhone },
    { label: 'provider', value: booking.provider?.phone },
  ].filter((item) => Boolean(item.value))
  if (numbers.length === 0) return null
  return (
    <View style={styles.callRow}>
      {numbers.map((item) => (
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

export default function CrewTripScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const t = useAppTheme()

  const tripState = useAsync(() => crewService.trip(id), [id])
  const trip: Booking | null = tripState.data?.trip ?? null
  const status = trip?.status ?? null
  const next = nextMilestone(status)
  const canTrack = status != null && ACTIVE_STATUSES.includes(status)

  const [tracking, setTracking] = useState<TrackingView | null>(null)
  const [trackingError, setTrackingError] = useState<string | null>(null)
  const [trackingRefreshing, setTrackingRefreshing] = useState(false)
  const trackingActiveRef = useRef(true)

  const [milestoneBusy, setMilestoneBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [sharingConsent, setSharingConsent] = useState(false)
  const [sharePromptDismissed, setSharePromptDismissed] = useState(false)
  const [noShowReason, setNoShowReason] = useState('')
  const [noShowBusy, setNoShowBusy] = useState(false)
  const [noShowOpen, setNoShowOpen] = useState(false)
  const [cashBusy, setCashBusy] = useState(false)
  const [cashOpen, setCashOpen] = useState(false)
  const [payment, setPayment] = useState<Payment | null>(null)

  const sharing = useCrewLocationSharing(canTrack ? id : null, canTrack && sharingConsent)

  // Ask once when an active trip opens. Live movement is only useful to the
  // patient when the crew actually shares, so the prompt is part of starting
  // the trip rather than something the crew has to hunt for. It is derived
  // rather than stored so no extra render is scheduled on mount.
  const sharePromptOpen = canTrack && !sharingConsent && !sharePromptDismissed

  // Foreground-only: leaving the app stops sharing. The user must explicitly
  // start again on return; nothing is silently resumed.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active' && sharingConsent) setSharingConsent(false)
    })
    return () => subscription.remove()
  }, [sharingConsent])

  useEffect(() => {
    trackingActiveRef.current = true
    return () => {
      trackingActiveRef.current = false
    }
  }, [])

  const pollTracking = useCallback(
    async (manual = false) => {
      if (!id) return
      if (manual) setTrackingRefreshing(true)
      try {
        const result = await crewService.tracking(id)
        if (!trackingActiveRef.current) return
        setTracking(result.tracking)
        setTrackingError(null)
      } catch (err) {
        if (trackingActiveRef.current) {
          setTrackingError((err as Error).message || 'Tracking is temporarily unavailable.')
        }
      } finally {
        if (manual && trackingActiveRef.current) setTrackingRefreshing(false)
      }
    },
    [id],
  )

  useEffect(() => {
    if (!id || (status != null && TERMINAL_STATUSES.includes(status))) return
    void Promise.resolve().then(() => void pollTracking())
    const interval = setInterval(() => void pollTracking(), POLL_MS)
    return () => clearInterval(interval)
  }, [id, status, pollTracking])

  const refreshAll = useCallback(() => {
    tripState.refresh()
    void pollTracking(true)
  }, [tripState, pollTracking])

  const advance = async () => {
    if (!next || !trip || milestoneBusy) return
    setMilestoneBusy(true)
    setActionError(null)
    try {
      const result = await crewService.updateTripStatus(trip.id, next)
      tripState.setData(result)
      await pollTracking(true)
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {})
    } catch (err) {
      setActionError((err as Error).message || 'The status could not be updated.')
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {})
    } finally {
      setMilestoneBusy(false)
    }
  }

  const reportNoShow = async () => {
    if (!trip || noShowBusy || noShowReason.trim().length < 3) return
    setNoShowBusy(true)
    setActionError(null)
    try {
      const result = await crewService.reportNoShow(trip.id, noShowReason.trim())
      tripState.setData(result)
      setNoShowOpen(false)
      setSharingConsent(false)
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {})
    } catch (err) {
      setActionError((err as Error).message || 'The no-show could not be reported.')
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {})
    } finally {
      setNoShowBusy(false)
    }
  }

  const collectCash = async () => {
    if (!trip || cashBusy) return
    setCashBusy(true)
    setActionError(null)
    try {
      // Omit amountKobo so the server uses the confirmed fare — the client never
      // supplies a price of its own.
      const result = await crewService.collectCash({ bookingId: trip.id })
      setPayment(result.payment)
      setCashOpen(false)
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {})
    } catch (err) {
      setActionError((err as Error).message || 'Cash collection could not be recorded.')
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {})
    } finally {
      setCashBusy(false)
    }
  }

  const openNavigation = async () => {
    const point = tracking?.nextWaypoint
    const towardsDestination = status === 'ARRIVED' || status === 'PATIENT_ON_BOARD' || status === 'AT_HOSPITAL'
    const lat = point?.lat ?? (towardsDestination ? trip?.destLat : trip?.pickupLat)
    const lng = point?.lng ?? (towardsDestination ? trip?.destLng : trip?.pickupLng)
    if (lat == null || lng == null) return
    try {
      await Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`)
    } catch {
      setActionError('Could not open navigation. Check that a maps app is available.')
    }
  }

  const stepIndex = status === 'ACCEPTED' ? 0 : Math.max(0, MILESTONES.indexOf(status as CrewTripStatus))
  const meta = status ? bookingStatusMeta(status) : null
  const waypoint = tracking?.nextWaypoint
  const fix = tracking?.location
  const showCash = trip != null && !trip.paidAt && !['REQUESTED', 'OFFERED', 'CANCELLED', 'FAILED'].includes(trip.status)
  const showNoShow = status === 'ARRIVED'
  const milestoneTimes: Record<CrewTripStatus, string | null> = {
    EN_ROUTE: trip?.enRouteAt ?? null,
    ARRIVED: trip?.arrivedAt ?? null,
    PATIENT_ON_BOARD: trip?.patientOnBoardAt ?? null,
    AT_HOSPITAL: trip?.atHospitalAt ?? null,
    COMPLETED: trip?.completedAt ?? null,
  }

  const header = (
    <AppHeader
      title={trip?.reference ?? 'Active trip'}
      subtitle={trip ? `${formatDistance(trip.distanceKm)} · ${formatNaira(trip.estimatedFare)}` : 'Assigned trip'}
      showBack
      right={meta ? <Badge label={meta.label} tone={meta.tone} icon="navigate-outline" /> : null}
    />
  )

  return (
    <Screen
      scroll
      header={header}
      refreshControl={
        <RefreshControl
          refreshing={tripState.refreshing || trackingRefreshing}
          onRefresh={refreshAll}
          tintColor={t.colors.primary}
        />
      }
      contentStyle={styles.content}
      footer={
        trip && next ? (
          <View style={styles.footer}>
            <Button
              label={`Mark ${titleCase(next).toLowerCase()}`}
              onPress={() => void advance()}
              loading={milestoneBusy}
              disabled={milestoneBusy}
              icon="arrow-forward-circle-outline"
              size="lg"
            />
          </View>
        ) : null
      }
    >
      {tripState.loading ? <LoadingState message="Loading assigned trip…" /> : null}
      {tripState.error ? (
        <ErrorState message={tripState.error} actionLabel="Try again" onAction={tripState.reload} />
      ) : null}
      {actionError ? <Notice tone="danger" text={actionError} /> : null}

      {trip ? (
        <>
          <View
            style={[
              styles.banner,
              { backgroundColor: t.colors.primarySoft, borderColor: t.colors.border },
            ]}
          >
            <Ionicons name="navigate-outline" size={24} color={t.colors.primary} />
            <View style={styles.bannerText}>
              <AppText variant="heading" color="primary">
                {meta?.label ?? titleCase(trip.status)}
              </AppText>
              <AppText variant="caption" color="textMuted">
                {trip.emergencyCategory
                  ? emergencyCategoryLabel(trip.emergencyCategory)
                  : 'Category not provided'}
              </AppText>
              <AppText variant="micro" color="textFaint" style={styles.spaced}>
                Vehicle: {trip.assignedAmbulanceId || 'not assigned'}
              </AppText>
            </View>
          </View>

          <Card>
            <AppText variant="heading">Milestones</AppText>
            <AppText variant="caption" color="textMuted" style={styles.spaced}>
              Only the backend records each step. Tap the button at the bottom when it is done.
            </AppText>
            <View style={styles.timeline}>
              {MILESTONES.map((milestone, index) => {
                const done = index < stepIndex
                const current = index === stepIndex
                const dotColor = done ? t.colors.success : current ? t.colors.primary : t.colors.borderStrong
                const iconColor = done ? t.colors.onPrimary : current ? t.colors.onPrimary : t.colors.textFaint
                return (
                  <View key={milestone} style={styles.timelineRow}>
                    <View style={styles.timelineRail}>
                      <View style={[styles.stepDot, { backgroundColor: dotColor }]}>
                        <Ionicons
                          name={done ? 'checkmark' : current ? 'radio-button-on' : 'ellipse-outline'}
                          size={12}
                          color={iconColor}
                        />
                      </View>
                      {index < MILESTONES.length - 1 ? (
                        <View
                          style={[
                            styles.stepLine,
                            { backgroundColor: done ? t.colors.success : t.colors.border },
                          ]}
                        />
                      ) : null}
                    </View>
                    <View style={styles.timelineText}>
                      <AppText
                        variant={current ? 'bodyStrong' : 'body'}
                        color={done ? 'success' : current ? 'text' : 'textFaint'}
                      >
                        {titleCase(milestone)}
                      </AppText>
                      {milestoneTimes[milestone] ? (
                        <AppText variant="micro" color="textFaint">
                          {shortTime(milestoneTimes[milestone])}
                        </AppText>
                      ) : null}
                    </View>
                  </View>
                )
              })}
            </View>
            {!next ? (
              <Notice
                tone="info"
                text={
                  status === 'COMPLETED'
                    ? 'This trip is complete.'
                    : 'No further crew milestones are available for this trip.'
                }
              />
            ) : null}
          </Card>

          <Card>
            <AppText variant="heading">Where to go</AppText>
            {waypoint ? (
              <AppText variant="body" style={styles.spaced}>
                {waypoint.address || `${waypoint.kind === 'PICKUP' ? 'Pickup' : 'Destination'} coordinates`}
              </AppText>
            ) : (
              <AppText variant="body" style={styles.spaced}>
                {status === 'ARRIVED' || status === 'PATIENT_ON_BOARD' || status === 'AT_HOSPITAL'
                  ? trip.destAddress || 'Destination address not provided'
                  : trip.pickupAddress}
              </AppText>
            )}
            <AppText variant="micro" color="textFaint" style={styles.spaced}>
              {trip.pickupLat}, {trip.pickupLng}
              {trip.destLat != null && trip.destLng != null
                ? ` → ${trip.destLat}, ${trip.destLng}`
                : ''}
            </AppText>
            <AppText variant="caption" color="textMuted" style={styles.spaced}>
              Directions open in Google Maps. No route or travel time is estimated here.
            </AppText>
            <View style={styles.quickActions}>
              <Button
                label="Open navigation"
                icon="navigate-outline"
                variant="secondary"
                size="sm"
                fullWidth={false}
                onPress={() => void openNavigation()}
              />
              <CallShortcuts booking={trip} />
            </View>
          </Card>

          <Card>
            <View style={styles.rowBetween}>
              <AppText variant="heading">Crew location sharing</AppText>
              <Badge
                label={fix ? (fix.isLive ? 'Live' : 'Last known') : 'Not shared'}
                tone={fix ? (fix.isLive ? 'success' : 'warning') : 'neutral'}
                icon={fix?.isLive ? 'locate-outline' : 'time-outline'}
              />
            </View>
            <AppText variant="caption" color="textMuted" style={styles.spaced}>
              Sharing runs only while you keep this screen open and the watch is on. Stop it any time.
            </AppText>
            {!canTrack ? (
              <Notice tone="info" text="Location sharing is only available during an active trip." />
            ) : null}
            {sharing.error ? <Notice tone="danger" text={sharing.error} /> : null}
            <View style={styles.rowButtons}>
              <Button
                label={sharingConsent ? 'Stop sharing' : 'Start sharing'}
                variant={sharingConsent ? 'secondary' : 'primary'}
                size="lg"
                disabled={!canTrack || sharing.starting}
                loading={sharing.starting}
                onPress={() => {
                  if (sharingConsent) setSharingConsent(false)
                  else setSharePromptDismissed(false)
                }}
              />
            </View>
            {sharing.lastSharedAt ? (
              <AppText variant="micro" color="textFaint" style={styles.spaced}>
                Last fix accepted by server at {shortTime(sharing.lastSharedAt)}
              </AppText>
            ) : fix ? (
              <AppText variant="micro" color="textFaint" style={styles.spaced}>
                {fix.isLive ? 'Live fix' : 'LAST KNOWN fix'} recorded {shortTime(fix.recordedAt)} ({fix.source})
              </AppText>
            ) : (
              <AppText variant="micro" color="textFaint" style={styles.spaced}>
                Location not shared
              </AppText>
            )}
            {trackingError ? <Notice tone="warning" text={trackingError} /> : null}
            {tracking?.etaMinutes != null ? (
              <AppText variant="caption" color="textMuted" style={styles.spaced}>
                Backend ETA: {Math.max(1, Math.round(tracking.etaMinutes))} min
              </AppText>
            ) : null}
            {tracking?.isRequesterLocationLive && tracking.requesterLocation ? (
              <AppText variant="caption" color="textMuted" style={styles.spaced}>
                Requester is sharing a moving pickup location (updated {shortTime(tracking.requesterLocation.recordedAt)}).
              </AppText>
            ) : (
              <AppText variant="caption" color="textFaint" style={styles.spaced}>
                Requester moving location: not shared
              </AppText>
            )}
          </Card>

          <Card>
            <AppText variant="heading">Trip details</AppText>
            <DetailRow label="Distance" value={formatDistance(trip.distanceKm)} />
            <DetailRow label="Confirmed fare" value={formatNaira(trip.estimatedFare)} />
            <DetailRow label="Pickup" value={trip.pickupAddress} />
            <DetailRow label="Destination" value={trip.destAddress || 'Not provided'} />
            <DetailRow label="Vehicle" value={trip.assignedAmbulanceId || 'Not assigned'} />
            <DetailRow label="Callback" value={trip.callbackPhone ?? 'Not provided'} />
            <CallShortcuts booking={trip} />
          </Card>

          {payment ? (
            <Card>
              <AppText variant="heading">Cash recorded</AppText>
              <DetailRow label="Receipt" value={payment.receiptNumber || 'Issued'} />
              <DetailRow label="Amount" value={formatNaira(payment.amountKobo)} />
            </Card>
          ) : showCash ? (
            <Card>
              <AppText variant="heading">Payment on scene</AppText>
              <AppText variant="caption" color="textMuted" style={styles.spaced}>
                Record cash only after you have actually collected it. The server uses the confirmed fare.
              </AppText>
              <Button
                label="Record cash collection"
                icon="cash-outline"
                variant="secondary"
                size="lg"
                loading={cashBusy}
                disabled={cashBusy}
                onPress={() => setCashOpen(true)}
              />
            </Card>
          ) : null}

          {showNoShow ? (
            <Card>
              <AppText variant="heading">Patient not at pickup</AppText>
              <AppInput
                label="Reason (required)"
                value={noShowReason}
                onChangeText={setNoShowReason}
                placeholder="Describe what happened"
                maxLength={500}
              />
              <Button
                label="Report no-show"
                variant="danger"
                size="lg"
                loading={noShowBusy}
                disabled={noShowBusy || noShowReason.trim().length < 3}
                onPress={() => setNoShowOpen(true)}
              />
            </Card>
          ) : null}

          {status && TERMINAL_STATUSES.includes(status) ? (
            <Notice
              tone="info"
              text="This trip is closed. Location sharing has stopped and no further milestones are available."
            />
          ) : null}
        </>
      ) : null}

      <ConfirmationSheet
        visible={sharePromptOpen}
        onClose={() => setSharePromptDismissed(true)}
        title="Share your live location?"
        subtitle="Only while this screen is open"
        message="Dispatch and the requester will see your position while this trip is active. Sharing stops when you press Stop, leave this screen or send the app to the background."
        confirmLabel="Start sharing"
        cancelLabel="Not now"
        onConfirm={() => {
          setSharePromptDismissed(true)
          setSharingConsent(true)
        }}
      />

      <ConfirmationSheet
        visible={cashOpen}
        onClose={() => setCashOpen(false)}
        title="Record cash payment?"
        subtitle={trip?.reference}
        message={`Confirm that you have collected ${formatNaira(trip?.estimatedFare ?? 0)} in cash. This cannot be undone.`}
        confirmLabel="Record cash"
        cancelLabel="Not yet"
        loading={cashBusy}
        onConfirm={() => void collectCash()}
      />

      <ConfirmationSheet
        visible={noShowOpen}
        onClose={() => setNoShowOpen(false)}
        title="Report a no-show?"
        subtitle={trip?.reference}
        message={`${noShowReason.trim()}. This ends the trip as failed and cannot be undone.`}
        confirmLabel="Report no-show"
        cancelLabel="Keep waiting"
        destructive
        loading={noShowBusy}
        onConfirm={() => void reportNoShow()}
      />
    </Screen>
  )
}

const styles = StyleSheet.create({
  content: { gap: 16, paddingBottom: 8 },
  footer: { gap: 10 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  banner: { flexDirection: 'row', gap: 12, padding: 16, borderRadius: 16, borderWidth: 1 },
  bannerText: { flex: 1, gap: 3 },
  spaced: { marginTop: 8 },
  timeline: { gap: 0, marginTop: 14, marginBottom: 16 },
  timelineRow: { flexDirection: 'row', gap: 12, minHeight: 48 },
  timelineRail: { width: 24, alignItems: 'center' },
  stepDot: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  stepLine: { width: 2, flex: 1, minHeight: 20 },
  timelineText: { flex: 1, paddingBottom: 10, gap: 2 },
  quickActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 },
  rowButtons: { marginTop: 14 },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 6,
  },
  callRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
})
