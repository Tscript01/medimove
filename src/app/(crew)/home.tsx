import { Ionicons } from '@expo/vector-icons'
import * as Haptics from 'expo-haptics'
import { useCallback, useEffect, useState } from 'react'
import { AppState, Pressable, RefreshControl, StyleSheet, View } from 'react-native'
import {
  AppHeader,
  AppText,
  Badge,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
  Screen,
} from '@/components/ui'
import { useAsync } from '@/hooks/useAsync'
import { useSafeNavigation } from '@/hooks/useSafeNavigation'
import { crewService } from '@/services/crew.service'
import { useAuthStore } from '@/store/authStore'
import { useAppTheme } from '@/theme'
import type { AvailabilityStatus, Booking, DispatchOffer } from '@/types'
import {
  bookingStatusMeta,
  formatDateTime,
  formatDistance,
  formatNaira,
  secondsUntil,
  titleCase,
} from '@/utils/format'

const OFFER_POLL_MS = 5000
const TRIP_POLL_MS = 15000
const PAST_STATUSES: Booking['status'][] = ['COMPLETED', 'CANCELLED', 'FAILED']

const AVAILABILITY: { value: AvailabilityStatus; label: string; icon: 'checkmark-circle-outline' | 'car-sport-outline' | 'moon-outline' | 'pause-circle-outline' }[] = [
  { value: 'AVAILABLE', label: 'Available', icon: 'checkmark-circle-outline' },
  { value: 'ON_DUTY', label: 'On duty', icon: 'car-sport-outline' },
  { value: 'OFFLINE', label: 'Offline', icon: 'moon-outline' },
  { value: 'UNAVAILABLE', label: 'Unavailable', icon: 'pause-circle-outline' },
]

function StatusBanner({
  availability,
  verified,
  status,
  ambulanceId,
}: {
  availability: AvailabilityStatus | undefined
  verified: boolean
  status: string | undefined
  ambulanceId: string | null | undefined
}) {
  const t = useAppTheme()
  const onDuty = availability === 'AVAILABLE' || availability === 'ON_DUTY'
  const ready = verified && status === 'ACTIVE' && onDuty
  const tone = ready ? t.colors.successSoft : onDuty ? t.colors.warningSoft : t.colors.surfaceAlt
  const color = ready ? t.colors.success : onDuty ? t.colors.warning : t.colors.textMuted
  const icon = ready ? 'radio-button-on-outline' : onDuty ? 'time-outline' : 'power-outline'

  return (
    <View style={[styles.banner, { backgroundColor: tone, borderColor: t.colors.border }]}>
      <Ionicons name={icon} size={26} color={color} />
      <View style={styles.bannerText}>
        <AppText variant="title" color={ready ? 'success' : onDuty ? 'warning' : 'text'}>
          {ready ? 'Ready for offers' : onDuty ? 'On duty — not verified' : 'Not on duty'}
        </AppText>
        <AppText variant="caption" color="textMuted">
          {!verified
            ? 'Verification is pending. You cannot receive offers yet.'
            : status !== 'ACTIVE'
              ? 'Your crew account is not active.'
              : onDuty
                ? 'Dispatch can send offers to you now.'
                : 'Set yourself Available to receive offers.'}
        </AppText>
        <AppText variant="micro" color="textFaint" style={styles.bannerMeta}>
          Vehicle: {ambulanceId || 'not assigned'}
        </AppText>
      </View>
    </View>
  )
}

function OfferCard({
  offer,
  now,
  onPress,
}: {
  offer: DispatchOffer
  now: number
  onPress: () => void
}) {
  const t = useAppTheme()
  const remaining = secondsUntil(offer.expiresAt, now)
  const urgent = remaining != null && remaining <= 10

  return (
    <Card onPress={onPress} borderColor="primary" accessibilityLabel="Open dispatch offer">
      <View style={styles.rowBetween}>
        <Badge label="Offer" tone="warning" icon="flash-outline" />
        <Badge
          label={remaining == null ? 'Expiry unknown' : remaining === 0 ? 'Expired' : `${remaining}s left`}
          tone={remaining != null && remaining > 0 ? (urgent ? 'danger' : 'warning') : 'neutral'}
          icon="timer-outline"
        />
      </View>
      <AppText variant="title" style={styles.cardTitle}>
        New dispatch offer
      </AppText>
      <AppText variant="body" color="textMuted" style={styles.cardSub}>
        {offer.distanceKm == null ? 'Distance not provided' : `Pickup ${formatDistance(offer.distanceKm)} away`}
        {offer.capabilityMatch ? ' · Capability match' : ''}
      </AppText>
      <AppText variant="micro" color="textFaint" style={styles.cardFoot}>
        Round {offer.round} · offered {formatDateTime(offer.offeredAt)}
      </AppText>
      <View style={[styles.offerBar, { backgroundColor: urgent ? t.colors.emergency : t.colors.primary }]} />
      <View style={styles.cardCta}>
        <AppText variant="label" color="primary">
          Review and respond
        </AppText>
        <Ionicons name="arrow-forward-circle-outline" size={22} color={t.colors.primary} />
      </View>
    </Card>
  )
}

function TripCard({ trip, onPress }: { trip: Booking; onPress: () => void }) {
  const meta = bookingStatusMeta(trip.status)
  return (
    <Card onPress={onPress} accessibilityLabel={`Open trip ${trip.reference}`}>
      <View style={styles.rowBetween}>
        <Badge label="Assigned trip" tone="primary" icon="navigate-outline" />
        <Badge label={meta.label} tone={meta.tone} />
      </View>
      <AppText variant="title" style={styles.cardTitle}>
        {trip.reference}
      </AppText>
      <AppText variant="body" color="textMuted" numberOfLines={2} style={styles.cardSub}>
        {trip.pickupAddress}
      </AppText>
      <View style={styles.rowBetween}>
        <AppText variant="caption" color="textFaint">
          {formatDistance(trip.distanceKm)} · {formatNaira(trip.estimatedFare)}
        </AppText>
        <AppText variant="label" color="primary">
          Open
        </AppText>
      </View>
    </Card>
  )
}

export default function CrewHomeScreen() {
  const t = useAppTheme()
  const navigation = useSafeNavigation()
  const fullName = useAuthStore((state) => state.user?.fullName ?? 'Crew member')

  const profileState = useAsync(() => crewService.me(), [])
  const offersState = useAsync(() => crewService.offers(), [])
  const activeTripsState = useAsync(() => crewService.trips({ active: 'true' }), [])
  const pastTripsState = useAsync(() => crewService.trips({ active: 'false' }), [])
  const setOffers = offersState.setData
  const refreshActiveTrips = activeTripsState.refresh

  const [availabilityBusy, setAvailabilityBusy] = useState(false)
  const [availabilityError, setAvailabilityError] = useState<string | null>(null)
  const [tab, setTab] = useState<'active' | 'past'>('active')
  const [now, setNow] = useState(() => Date.now())

  const crew = profileState.data?.crew ?? null
  const isActive = crew?.status === 'ACTIVE'
  const isVerified = crew?.verificationStatus === 'VERIFIED'
  const canGoOnDuty = isActive && isVerified

  const liveOffers = (offersState.data?.offers ?? []).filter(
    (offer) => offer.status === 'PENDING' && offer.isLive,
  )
  const activeTrips = activeTripsState.data?.trips ?? []
  const pastTrips = (pastTripsState.data?.trips ?? []).filter((trip) =>
    PAST_STATUSES.includes(trip.status),
  )
  const visibleTrips = tab === 'active' ? activeTrips : pastTrips
  const tripsState = tab === 'active' ? activeTripsState : pastTripsState
  const refreshing =
    profileState.refreshing || offersState.refreshing || tripsState.refreshing

  // One-second tick drives the server-supplied expiry countdown. It never
  // decides whether an offer is live — `isLive` from the API does that.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])

  // Offers expire in seconds. Poll silently in the foreground and on resume so
  // a crew member does not miss one because they forgot to pull to refresh.
  const pollOffers = useCallback(async () => {
    try {
      const result = await crewService.offers()
      setOffers(result)
    } catch {
      // Keep the last known offers rather than flashing an error during polling.
    }
  }, [setOffers])

  useEffect(() => {
    let mounted = true
    const poll = () => {
      if (mounted) void pollOffers()
    }
    const interval = setInterval(poll, OFFER_POLL_MS)
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') poll()
    })
    return () => {
      mounted = false
      clearInterval(interval)
      subscription.remove()
    }
  }, [pollOffers])

  useEffect(() => {
    let mounted = true
    const poll = () => {
      if (mounted) void refreshActiveTrips()
    }
    const interval = setInterval(poll, TRIP_POLL_MS)
    return () => {
      mounted = false
      clearInterval(interval)
    }
  }, [refreshActiveTrips])

  const refreshAll = () => {
    profileState.refresh()
    offersState.refresh()
    activeTripsState.refresh()
    pastTripsState.refresh()
  }

  const changeAvailability = async (availability: AvailabilityStatus) => {
    if (availabilityBusy || crew?.availability === availability) return
    setAvailabilityBusy(true)
    setAvailabilityError(null)
    try {
      const result = await crewService.setAvailability(availability)
      profileState.setData(result)
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {})
    } catch (err) {
      setAvailabilityError((err as Error).message || 'Availability could not be updated.')
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {})
    } finally {
      setAvailabilityBusy(false)
    }
  }

  const profileError = profileState.error ?? offersState.error ?? tripsState.error

  return (
    <Screen
      scroll
      header={
        <AppHeader
          title="Crew home"
          subtitle={fullName}
          right={
            <Pressable
              onPress={() => navigation.navigate('/(crew)/profile')}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel="Open crew profile"
            >
              <Ionicons name="person-circle-outline" size={30} color={t.colors.primary} />
            </Pressable>
          }
          hideDivider
        />
      }
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refreshAll} />}
      contentStyle={styles.content}
    >
      <StatusBanner
        availability={crew?.availability}
        verified={isVerified}
        status={crew?.status}
        ambulanceId={crew?.assignedAmbulanceId}
      />
      {availabilityError ? <Notice tone="danger" text={availabilityError} /> : null}

      <Card>
        <View style={styles.rowBetween}>
          <AppText variant="heading">Set your availability</AppText>
          {crew ? (
            <Badge
              label={titleCase(crew.availability)}
              tone={crew.availability === 'AVAILABLE' || crew.availability === 'ON_DUTY' ? 'success' : 'neutral'}
            />
          ) : null}
        </View>
        <AppText variant="caption" color="textMuted" style={styles.help}>
          You control this. Offers only arrive while you are Available or On duty.
        </AppText>
        <View style={styles.availabilityGrid}>
          {AVAILABILITY.map((option) => {
            const selected = crew?.availability === option.value
            return (
              <Pressable
                key={option.value}
                onPress={() => void changeAvailability(option.value)}
                disabled={availabilityBusy || !canGoOnDuty}
                accessibilityRole="button"
                accessibilityState={{ selected, disabled: availabilityBusy || !canGoOnDuty }}
                accessibilityLabel={`Set availability to ${option.label}`}
                android_ripple={{ color: t.colors.primarySoft }}
                style={[
                  styles.availabilityChip,
                  {
                    backgroundColor: selected ? t.colors.primary : t.colors.surfaceAlt,
                    borderColor: selected ? t.colors.primary : t.colors.border,
                    borderWidth: 1,
                  },
                ]}
              >
                <Ionicons
                  name={option.icon}
                  size={20}
                  color={selected ? t.colors.onPrimary : t.colors.textMuted}
                />
                <AppText variant="label" color={selected ? 'onPrimary' : 'text'}>
                  {option.label}
                </AppText>
              </Pressable>
            )
          })}
        </View>
        {!canGoOnDuty ? (
          <Notice
            tone="warning"
            text="Availability is locked until your crew profile is Active and Verified."
          />
        ) : null}
      </Card>

      <View style={styles.section}>
        <View style={styles.sectionHead}>
          <AppText variant="title">Active offers</AppText>
          <Badge label={String(liveOffers.length)} tone={liveOffers.length > 0 ? 'warning' : 'neutral'} />
        </View>
        <AppText variant="caption" color="textMuted" style={styles.help}>
          An offer is a request, not an assigned trip. Check it before accepting.
        </AppText>
        {offersState.loading ? <LoadingState compact lines={2} message="Checking for offers…" /> : null}
        {profileError ? (
          <ErrorState compact message={profileError} actionLabel="Try again" onAction={refreshAll} />
        ) : null}
        {liveOffers.length > 0
          ? liveOffers.map((offer) => (
              <OfferCard
                key={offer.id}
                offer={offer}
                now={now}
                onPress={() =>
                  navigation.navigate({ pathname: '/(crew)/offer/[id]', params: { id: offer.id } })
                }
              />
            ))
          : !offersState.loading && !profileError
            ? (
              <EmptyState
                compact
                icon="notifications-outline"
                title="No active offers"
                message="We check automatically while this screen is open. Offers appear here when dispatch sends one."
              />
            )
          : null}
      </View>

      <View style={styles.section}>
        <View style={styles.sectionHead}>
          <AppText variant="title">Trips</AppText>
          <Badge label={String(tab === 'active' ? activeTrips.length : pastTrips.length)} tone="primary" />
        </View>
        <View style={styles.tabs}>
          {(['active', 'past'] as const).map((value) => (
            <Pressable
              key={value}
              onPress={() => setTab(value)}
              accessibilityRole="button"
              accessibilityState={{ selected: tab === value }}
              android_ripple={{ color: t.colors.primarySoft }}
              style={[
                styles.tab,
                { backgroundColor: tab === value ? t.colors.primary : t.colors.surfaceAlt },
              ]}
            >
              <AppText variant="label" color={tab === value ? 'onPrimary' : 'textMuted'}>
                {value === 'active' ? 'Active' : 'Past'}
              </AppText>
            </Pressable>
          ))}
        </View>
        {tripsState.loading ? <LoadingState compact lines={2} message="Loading trips…" /> : null}
        {visibleTrips.length > 0
          ? visibleTrips.map((trip) => (
              <TripCard
                key={trip.id}
                trip={trip}
                onPress={() =>
                  navigation.navigate({ pathname: '/(crew)/trip/[id]', params: { id: trip.id } })
                }
              />
            ))
          : !tripsState.loading
            ? (
              <EmptyState
                compact
                icon={tab === 'active' ? 'navigate-outline' : 'archive-outline'}
                title={tab === 'active' ? 'No active trips' : 'No past trips'}
                message={
                  tab === 'active'
                    ? 'Accepted trips stay here until you complete them.'
                    : 'Completed trips will be listed here.'
                }
              />
            )
          : null}
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  content: { gap: 20, paddingBottom: 32 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  banner: { flexDirection: 'row', gap: 12, padding: 16, borderRadius: 16, borderWidth: 1 },
  bannerText: { flex: 1, gap: 4 },
  bannerMeta: { marginTop: 4 },
  help: { marginTop: 6 },
  availabilityGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 16 },
  availabilityChip: {
    minHeight: 56,
    minWidth: 130,
    flexGrow: 1,
    flexBasis: '45%',
    borderRadius: 14,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  section: { gap: 10 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  cardTitle: { marginTop: 12 },
  cardSub: { marginTop: 6 },
  cardFoot: { marginTop: 8 },
  cardCta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 12 },
  offerBar: { height: 5, borderRadius: 3, marginTop: 12 },
  tabs: { flexDirection: 'row', gap: 8 },
  tab: { flex: 1, minHeight: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
})
