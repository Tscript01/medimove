import { Ionicons } from '@expo/vector-icons'
import * as Haptics from 'expo-haptics'
import { Stack, useLocalSearchParams } from 'expo-router'
import type { ComponentProps } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  BackHandler,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native'
import { RoleGate } from '@/components/RoleGate'
import type { MapMarker } from '@/components/MapCanvas'
import { MapPanel } from '@/components/MapPanel'
import {
  AppHeader,
  AppInput,
  AppText,
  BottomSheet,
  Card,
  EmergencyButton,
  Notice,
  PrimaryButton,
  ProgressBar,
  Screen,
  SecondaryButton,
} from '@/components/ui'
import { useAsync } from '@/hooks/useAsync'
import { useSafeNavigation } from '@/hooks/useSafeNavigation'
import { bookingService, type CreateBookingInput } from '@/services/booking.service'
import { fleetService } from '@/services/fleet.service'
import { useAuthStore } from '@/store/authStore'
import { useLocationStore } from '@/store/locationStore'
import { useAppTheme } from '@/theme'
import type { EmergencyCategory, FleetProvider, RankedHospital } from '@/types'
import {
  EMERGENCY_CATEGORIES,
  emergencyCategoryLabel,
  formatNaira,
} from '@/utils/format'
import { makeIdempotencyKey } from '@/utils/id'

type TransportMode = 'emergency' | 'urgent' | 'routine'
type YesNoUnknown = 'unknown' | 'yes' | 'no'
type UrgencyGuidance = 'Critical' | 'High' | 'Moderate'
type IconName = ComponentProps<typeof Ionicons>['name']

const MODE_COPY: Record<TransportMode, { title: string; button: string }> = {
  emergency: {
    title: 'Emergency ambulance',
    button: 'Send ambulance request',
  },
  urgent: {
    title: 'Urgent ambulance',
    button: 'Send request',
  },
  routine: {
    title: 'Checkup or appointment',
    button: 'Send request',
  },
}

const EMERGENCY_STEPS = {
  titles: ['Where are you?', 'What is happening?', 'Check and send'],
  subtitles: [
    'We will meet you at this place.',
    'This helps the crew bring the right help.',
    'Look it over. You can change anything.',
  ],
}

const BOOKING_STEPS = {
  titles: ['Where are you?', 'Where should we go?', 'Who is going?', 'Check and send'],
  subtitles: [
    'We will pick you up at this place.',
    'Nearest first. You can change it.',
    'Tell us who the ambulance is coming for.',
    'Look it over. You can change anything.',
  ],
}

const CATEGORY_ICONS: Record<EmergencyCategory, IconName> = {
  MEDICAL: 'medkit-outline',
  TRAUMA: 'bandage-outline',
  CARDIAC: 'heart-outline',
  RESPIRATORY: 'pulse-outline',
  OBSTETRIC: 'female-outline',
  PEDIATRIC: 'happy-outline',
  PSYCHIATRIC: 'chatbubble-ellipses-outline',
  ACCIDENT: 'car-outline',
  OTHER: 'ellipsis-horizontal-circle-outline',
}

const URGENCY_OPTIONS: { value: UrgencyGuidance; label: string }[] = [
  { value: 'Critical', label: 'Very serious' },
  { value: 'High', label: 'Serious' },
  { value: 'Moderate', label: 'Stable' },
]

const CONSCIOUS_OPTIONS: { value: YesNoUnknown; label: string }[] = [
  { value: 'yes', label: 'Awake' },
  { value: 'no', label: 'Not awake' },
  { value: 'unknown', label: 'Not sure' },
]

const BREATHING_OPTIONS: { value: YesNoUnknown; label: string }[] = [
  { value: 'yes', label: 'Breathing well' },
  { value: 'no', label: 'Not breathing well' },
  { value: 'unknown', label: 'Not sure' },
]

const CALL_NOW_NOTICE =
  'If someone is not breathing or in real danger, call your local emergency number now. You can still send this request.'

function Chip({
  label,
  selected,
  onPress,
}: {
  label: string
  selected: boolean
  onPress: () => void
}) {
  const t = useAppTheme()
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={label}
      style={[
        styles.chip,
        {
          minHeight: 44,
          paddingHorizontal: 16,
          borderRadius: t.radius.pill,
          borderColor: selected ? t.colors.primary : t.colors.border,
          backgroundColor: selected ? t.colors.primarySoft : t.colors.surface,
        },
      ]}
    >
      <AppText variant="label" color={selected ? 'primary' : 'text'}>
        {label}
      </AppText>
    </Pressable>
  )
}

function ChoiceCard({
  icon,
  label,
  selected,
  onPress,
  style,
}: {
  icon: IconName
  label: string
  selected: boolean
  onPress: () => void
  style?: StyleProp<ViewStyle>
}) {
  const t = useAppTheme()
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={label}
      style={[
        styles.choiceCard,
        {
          borderColor: selected ? t.colors.primary : t.colors.border,
          backgroundColor: selected ? t.colors.primarySoft : t.colors.surface,
          borderRadius: t.radius.md,
        },
        style,
      ]}
    >
      <Ionicons name={icon} size={22} color={selected ? t.colors.primary : t.colors.textMuted} />
      <AppText variant="label" color={selected ? 'primary' : 'text'}>
        {label}
      </AppText>
    </Pressable>
  )
}

function SummaryRow({
  label,
  value,
  detail,
  onEdit,
}: {
  label: string
  value: string
  detail?: string
  onEdit: () => void
}) {
  return (
    <Pressable
      onPress={onEdit}
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${value}. Change`}
      style={styles.summaryRow}
    >
      <View style={styles.summaryText}>
        <AppText variant="micro" color="textMuted">
          {label.toUpperCase()}
        </AppText>
        <AppText variant="bodyStrong" numberOfLines={2}>
          {value}
        </AppText>
        {detail ? (
          <AppText variant="caption" color="textMuted" numberOfLines={2}>
            {detail}
          </AppText>
        ) : null}
      </View>
      <AppText variant="label" color="primary">
        Change
      </AppText>
    </Pressable>
  )
}

interface WhoFieldsProps {
  isForSelf: boolean
  setIsForSelf: (value: boolean) => void
  callbackPhone: string
  setCallbackPhone: (value: string) => void
  patientName: string
  setPatientName: (value: string) => void
  patientPhone: string
  setPatientPhone: (value: string) => void
  relationship: string
  setRelationship: (value: string) => void
}

function WhoFields({
  isForSelf,
  setIsForSelf,
  callbackPhone,
  setCallbackPhone,
  patientName,
  setPatientName,
  patientPhone,
  setPatientPhone,
  relationship,
  setRelationship,
}: WhoFieldsProps) {
  return (
    <View style={styles.stack}>
      <View style={styles.choiceRow}>
        <ChoiceCard
          icon="person-outline"
          label="Me"
          selected={isForSelf}
          onPress={() => setIsForSelf(true)}
          style={styles.grow}
        />
        <ChoiceCard
          icon="people-outline"
          label="Someone else"
          selected={!isForSelf}
          onPress={() => setIsForSelf(false)}
          style={styles.grow}
        />
      </View>

      <AppInput
        label="Phone number we can call"
        icon="call-outline"
        value={callbackPhone}
        onChangeText={setCallbackPhone}
        keyboardType="phone-pad"
        autoCapitalize="none"
        placeholder="Your contact number"
      />

      {!isForSelf ? (
        <>
          <AppInput
            label="Patient's name"
            icon="person-outline"
            value={patientName}
            onChangeText={setPatientName}
            placeholder="Full name if you know it"
            autoCapitalize="words"
          />
          <AppInput
            label="Patient's phone"
            icon="call-outline"
            value={patientPhone}
            onChangeText={setPatientPhone}
            placeholder="If they have one"
            keyboardType="phone-pad"
            autoCapitalize="none"
          />
          <AppInput
            label="How are you related? (optional)"
            icon="people-outline"
            value={relationship}
            onChangeText={setRelationship}
            placeholder="Example: mother, neighbour"
          />
          <Notice text="The patient should be at the place you chose earlier." tone="info" />
        </>
      ) : null}
    </View>
  )
}

function RequestContent() {
  const navigation = useSafeNavigation()
  const t = useAppTheme()
  const { height: windowHeight } = useWindowDimensions()
  // Maps are the main way to check the place and the trip, so they take more
  // than half the screen on the location step and stay generous on the others.
  const locationMapHeight = Math.min(520, Math.max(300, Math.round(windowHeight * 0.55)))
  const tripMapHeight = Math.min(440, Math.max(260, Math.round(windowHeight * 0.46)))
  const reviewMapHeight = Math.min(380, Math.max(240, Math.round(windowHeight * 0.4)))
  const params = useLocalSearchParams<{ mode?: string | string[] }>()
  const rawMode = Array.isArray(params.mode) ? params.mode[0] : params.mode
  const mode: TransportMode =
    rawMode === 'urgent' || rawMode === 'routine' ? rawMode : 'emergency'
  const copy = MODE_COPY[mode]
  const isEmergency = mode === 'emergency'
  const steps = isEmergency ? EMERGENCY_STEPS : BOOKING_STEPS
  const totalSteps = steps.titles.length

  const user = useAuthStore((state) => state.user)
  const pickup = useLocationStore((state) => state.pickup)
  const setPickup = useLocationStore((state) => state.setPickup)
  const pickupConfirmed = pickup?.confirmed === true

  const [step, setStep] = useState(0)
  const [category, setCategory] = useState<EmergencyCategory>('MEDICAL')
  const [urgency, setUrgency] = useState<UrgencyGuidance>('High')
  const [isForSelf, setIsForSelf] = useState(true)
  const [patientName, setPatientName] = useState('')
  const [patientPhone, setPatientPhone] = useState('')
  const [relationship, setRelationship] = useState('')
  const [callbackPhone, setCallbackPhone] = useState(user?.phone ?? '')
  const [whatHappened, setWhatHappened] = useState('')
  const [conscious, setConscious] = useState<YesNoUnknown>('unknown')
  const [breathing, setBreathing] = useState<YesNoUnknown>('unknown')
  const [crewNotes, setCrewNotes] = useState('')
  const [selectedHospitalId, setSelectedHospitalId] = useState<string | null>(null)
  const [selectedProviderId, setSelectedProviderId] = useState<string | null>(null)
  const [hospitalSheetOpen, setHospitalSheetOpen] = useState(false)
  const [providerSheetOpen, setProviderSheetOpen] = useState(false)
  const [categorySheetOpen, setCategorySheetOpen] = useState(false)
  const [whoSheetOpen, setWhoSheetOpen] = useState(false)
  const [detailsSheetOpen, setDetailsSheetOpen] = useState(false)
  const [sheetError, setSheetError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const idempotencyRef = useRef<string | null>(null)

  const fleetState = useAsync(
    () => (pickup ? fleetService.getFleet(pickup.lat, pickup.lng) : Promise.resolve(null)),
    [pickup?.lat, pickup?.lng]
  )

  const hospitals = fleetState.data?.hospitals ?? []
  const providers = useMemo(
    () =>
      (fleetState.data?.data ?? []).filter(
        (provider) =>
          provider.availableStatus &&
          provider.status?.toUpperCase() === 'ACTIVE' &&
          provider.verificationStatus?.toUpperCase() === 'VERIFIED' &&
          !provider.isSimulated
      ),
    [fleetState.data]
  )

  const selectedHospital =
    hospitals.find((hospital) => hospital.id === selectedHospitalId) ??
    hospitals.find((hospital) => hospital.isRecommended) ??
    hospitals[0] ??
    null

  const selectedProvider =
    providers.find((provider) => provider.id === selectedProviderId) ??
    providers.find((provider) => provider.isRecommended) ??
    providers[0] ??
    null

  const pickupMarker = useMemo<MapMarker[]>(
    () =>
      pickup
        ? [
            {
              id: 'pickup',
              latitude: pickup.lat,
              longitude: pickup.lng,
              kind: 'user',
              label: 'Your location',
            },
          ]
        : [],
    [pickup]
  )

  // Only real, known places are drawn. The provider's base coordinates are
  // not the live ambulance position, so the request map does not pretend
  // an ambulance is already sitting there.
  const tripMarkers = useMemo<MapMarker[]>(() => {
    const result: MapMarker[] = [...pickupMarker]
    if (selectedHospital) {
      result.push({
        id: 'hospital',
        latitude: selectedHospital.lat,
        longitude: selectedHospital.lng,
        kind: 'hospital',
        label: selectedHospital.name,
      })
    }
    return result
  }, [pickupMarker, selectedHospital])

  const landmark = pickup?.landmark ?? ''
  const updateLandmark = (value: string) => {
    if (pickup) setPickup({ ...pickup, landmark: value })
  }

  const openLocationPicker = () => navigation.navigate('/location-picker')

  const missing = [
    !pickup || !pickupConfirmed ? 'check your location' : null,
    !selectedHospital ? 'find a nearby hospital' : null,
    !selectedProvider ? 'find an available ambulance' : null,
    callbackPhone.trim().length < 7 ? 'add a phone number' : null,
    !isForSelf && !patientName.trim() ? "add the patient's name" : null,
    !isForSelf && patientPhone.trim().length < 7 ? "add the patient's phone" : null,
    pickup?.source === 'manual' && !landmark.trim() ? 'add a landmark' : null,
  ].filter((item): item is string => Boolean(item))

  const isReview = step === totalSteps - 1
  const hasDetails = Boolean(
    whatHappened.trim() ||
      crewNotes.trim() ||
      conscious !== 'unknown' ||
      breathing !== 'unknown'
  )

  const sendRequest = async () => {
    setError(null)

    if (!pickup || !pickupConfirmed) {
      setError('Check your location before you send.')
      return
    }
    if (!selectedProvider) {
      setError('No ambulance is free right now. Try again in a moment.')
      return
    }
    if (!selectedHospital) {
      setError('Choose where to go first.')
      return
    }
    if (callbackPhone.trim().length < 7) {
      setError('Add a phone number we can call.')
      return
    }
    if (!isForSelf && (!patientName.trim() || patientPhone.trim().length < 7)) {
      setError("Add the patient's name and phone number.")
      return
    }
    if (pickup.source === 'manual' && !landmark.trim()) {
      setError('Add a landmark so the crew can find you.')
      return
    }

    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {})
    setSubmitting(true)

    const noteLines: string[] = []
    if (mode !== 'emergency') noteLines.push(copy.title)
    if (isEmergency) noteLines.push(`Urgency guidance: ${urgency}`)
    if (whatHappened.trim()) noteLines.push(`What happened: ${whatHappened.trim()}`)
    if (conscious !== 'unknown') noteLines.push(`Patient conscious: ${conscious === 'yes' ? 'Yes' : 'No'}`)
    if (breathing !== 'unknown') noteLines.push(`Breathing normally: ${breathing === 'yes' ? 'Yes' : 'No'}`)
    if (relationship.trim()) noteLines.push(`Relationship to patient: ${relationship.trim()}`)
    if (crewNotes.trim()) noteLines.push(`Crew notes: ${crewNotes.trim()}`)

    const payload: CreateBookingInput = {
      providerId: selectedProvider.id,
      pickupLat: pickup.lat,
      pickupLng: pickup.lng,
      pickupAddress: pickup.address,
      landmark: landmark.trim() || undefined,
      destinationHospitalId: selectedHospital.id,
      isForSelf,
      callbackPhone: callbackPhone.trim(),
      emergencyCategory: isEmergency || mode === 'urgent' ? category : 'MEDICAL',
      notes: noteLines.length > 0 ? noteLines.join('\n').slice(0, 1000) : undefined,
    }

    if (!isForSelf) {
      payload.patientName = patientName.trim()
      payload.patientPhone = patientPhone.trim()
    }

    if (!idempotencyRef.current) idempotencyRef.current = makeIdempotencyKey()
    payload.idempotencyKey = idempotencyRef.current

    try {
      const response = await bookingService.create(payload)
      idempotencyRef.current = null
      navigation.replace({ pathname: '/booking/[id]', params: { id: response.booking.id } })
    } catch (err) {
      setError(
        (err as Error)?.message || 'We could not send your request. Check your connection and try again.'
      )
      setSubmitting(false)
    }
  }

  const goNext = () => {
    setError(null)

    if (step === 0) {
      if (!pickup || !pickupConfirmed) {
        openLocationPicker()
        return
      }
      if (pickup.source === 'manual' && !landmark.trim()) {
        setError('Add a landmark so the crew can find you.')
        return
      }
    }

    if (!isEmergency && step === 1 && !selectedHospital) {
      setError('Choose where to go.')
      return
    }

    if (!isEmergency && step === 2) {
      if (callbackPhone.trim().length < 7) {
        setError('Add a phone number we can call.')
        return
      }
      if (!isForSelf && (!patientName.trim() || patientPhone.trim().length < 7)) {
        setError("Add the patient's name and phone number.")
        return
      }
    }

    setStep((current) => Math.min(current + 1, totalSteps - 1))
  }

  const goBack = () => {
    setError(null)
    if (step === 0) {
      navigation.back()
      return
    }
    setStep((current) => Math.max(current - 1, 0))
  }

  const closeWhoSheet = () => {
    if (callbackPhone.trim().length < 7) {
      setSheetError('Add a phone number we can call.')
      return
    }
    if (!isForSelf && (!patientName.trim() || patientPhone.trim().length < 7)) {
      setSheetError("Add the patient's name and phone number.")
      return
    }
    setSheetError(null)
    setWhoSheetOpen(false)
  }

  // Android's hardware back moves one step back inside the flow instead of
  // closing it and losing what the patient has typed.
  useEffect(() => {
    if (Platform.OS !== 'android') return
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (step === 0) return false
      setError(null)
      setStep((current) => Math.max(current - 1, 0))
      return true
    })
    return () => subscription.remove()
  }, [step])

  const primaryDisabled =
    (isReview && missing.length > 0) || (!isEmergency && step === 1 && !selectedHospital)

  const primaryLabel = isReview
    ? copy.button
    : step === 0 && !pickupConfirmed
      ? 'Check my location'
      : 'Continue'

  const footer = (
    <View style={styles.footerInner}>
      {error ? <Notice text={error} tone="danger" /> : null}
      {isEmergency && isReview ? (
        <EmergencyButton
          label={primaryLabel}
          onPress={() => void sendRequest()}
          loading={submitting}
          disabled={primaryDisabled}
        />
      ) : (
        <PrimaryButton
          label={primaryLabel}
          icon={isReview ? 'send-outline' : 'arrow-forward-outline'}
          onPress={() => (isReview ? void sendRequest() : goNext())}
          loading={submitting}
          disabled={primaryDisabled}
        />
      )}
    </View>
  )

  const locationStep = (
    <View style={styles.stack}>
      {isEmergency ? <Notice text={CALL_NOW_NOTICE} tone="danger" /> : null}

      {pickup ? (
        <MapPanel
          title="Your location"
          markers={pickupMarker}
          height={locationMapHeight}
          caption="Your location"
          accessibilityLabel={`Map showing your location at ${pickup.address}`}
        />
      ) : null}

      <Card style={styles.card} borderColor={pickupConfirmed ? 'border' : 'primary'}>
        <View style={styles.rowBetween}>
          <View style={styles.cardHeading}>
            <AppText variant="label" color="textMuted">
              YOUR LOCATION
            </AppText>
            <AppText variant="subheading" numberOfLines={2}>
              {pickup?.address ?? 'Not set yet'}
            </AppText>
            {pickup?.landmark ? (
              <AppText variant="caption" color="textMuted" numberOfLines={1}>
                {pickup.landmark}
              </AppText>
            ) : null}
          </View>
          <Ionicons name="location-outline" size={22} color={t.colors.primary} />
        </View>

        {!pickupConfirmed ? (
          <Notice
            text="Check this place on the map before you continue."
            tone="warning"
            actionLabel="Check now"
            onAction={openLocationPicker}
          />
        ) : null}

        <SecondaryButton
          label={pickupConfirmed ? 'Change location' : 'Choose my location'}
          icon="map-outline"
          onPress={openLocationPicker}
        />
      </Card>

      {pickup ? (
        <AppInput
          label={
            pickup?.source === 'manual'
              ? 'Nearby building or landmark (needed)'
              : 'Nearby building or landmark'
          }
          icon="business-outline"
          value={landmark}
          onChangeText={updateLandmark}
          placeholder="Example: beside the blue gate"
          helper={
            pickup?.source === 'manual'
              ? 'Your pin is on the map, so the crew needs a landmark to find you.'
              : 'This helps the crew find the exact place.'
          }
        />
      ) : null}
    </View>
  )

  const concernStep = (
    <View style={styles.stack}>
      <View style={styles.choiceWrap}>
        {EMERGENCY_CATEGORIES.map((value) => (
          <ChoiceCard
            key={value}
            icon={CATEGORY_ICONS[value]}
            label={emergencyCategoryLabel(value)}
            selected={category === value}
            onPress={() => {
              Haptics.selectionAsync().catch(() => {})
              setCategory(value)
            }}
            style={styles.choiceHalf}
          />
        ))}
      </View>

      <View style={styles.section}>
        <AppText variant="subheading">How serious is it?</AppText>
        <AppText variant="caption" color="textMuted">
          This helps the crew prepare.
        </AppText>
        <View style={styles.chipRow}>
          {URGENCY_OPTIONS.map((option) => (
            <Chip
              key={option.value}
              label={option.label}
              selected={urgency === option.value}
              onPress={() => {
                Haptics.selectionAsync().catch(() => {})
                setUrgency(option.value)
              }}
            />
          ))}
        </View>
      </View>
    </View>
  )

  const destinationStep = (
    <View style={styles.stack}>
      <View style={styles.section}>
        <AppText variant="subheading">Nearby hospitals</AppText>
        <AppText variant="caption" color="textMuted">
          Nearest first. We picked the closest one for you.
        </AppText>
      </View>

      {fleetState.loading && hospitals.length === 0 ? (
        <Notice text="Finding hospitals near you…" />
      ) : hospitals.length === 0 ? (
        <Card style={styles.card}>
          <AppText variant="bodyStrong">No hospital found yet</AppText>
          <AppText variant="caption" color="textMuted">
            {fleetState.error
              ? fleetState.error
              : 'Check your location or try again in a moment.'}
          </AppText>
          <SecondaryButton label="Try again" icon="refresh-outline" onPress={fleetState.reload} />
        </Card>
      ) : (
        <>
          <View style={styles.sheetList}>
            {hospitals.slice(0, 6).map((hospital: RankedHospital) => {
              const selected = selectedHospital?.id === hospital.id
              return (
                <Card
                  key={hospital.id}
                  onPress={() => setSelectedHospitalId(hospital.id)}
                  borderColor={selected ? 'primary' : 'border'}
                  background={selected ? 'primarySoft' : 'surface'}
                  accessibilityLabel={`Choose ${hospital.name}, ${hospital.distanceKm.toFixed(1)} kilometres away`}
                >
                  <View style={styles.rowBetween}>
                    <View style={styles.cardHeading}>
                      <AppText variant="micro" color="textMuted">
                        {hospital.isRecommended ? 'NEAREST HOSPITAL' : 'HOSPITAL'}
                      </AppText>
                      <AppText variant="bodyStrong" numberOfLines={2}>
                        {hospital.name}
                      </AppText>
                      <AppText variant="caption" color="textMuted">
                        {hospital.city} · {hospital.distanceKm.toFixed(1)} km away
                      </AppText>
                    </View>
                    {selected ? (
                      <Ionicons name="checkmark-circle" size={22} color={t.colors.primary} />
                    ) : (
                      <Ionicons name="ellipse-outline" size={22} color={t.colors.textFaint} />
                    )}
                  </View>
                </Card>
              )
            })}
          </View>

          {hospitals.length > 6 ? (
            <SecondaryButton
              label="See more hospitals"
              icon="business-outline"
              onPress={() => setHospitalSheetOpen(true)}
            />
          ) : null}
        </>
      )}

      {selectedHospital ? (
        <MapPanel
          title="Your trip"
          markers={tripMarkers}
          height={tripMapHeight}
          caption="Your location and the hospital"
          accessibilityLabel="Map showing your location and the chosen hospital"
        />
      ) : null}
    </View>
  )

  const whoStep = (
    <WhoFields
      isForSelf={isForSelf}
      setIsForSelf={setIsForSelf}
      callbackPhone={callbackPhone}
      setCallbackPhone={setCallbackPhone}
      patientName={patientName}
      setPatientName={setPatientName}
      patientPhone={patientPhone}
      setPatientPhone={setPatientPhone}
      relationship={relationship}
      setRelationship={setRelationship}
    />
  )

  const reviewStep = (
    <View style={styles.stack}>
      {isEmergency ? <Notice text={CALL_NOW_NOTICE} tone="danger" /> : null}

      <Card style={styles.summaryCard}>
        <SummaryRow
          label="Your location"
          value={pickup?.address ?? 'Not set'}
          detail={
            [landmark.trim(), pickupConfirmed ? 'Checked' : 'Not checked yet']
              .filter(Boolean)
              .join(' · ')
          }
          onEdit={() => setStep(0)}
        />
        {isEmergency ? (
          <SummaryRow
            label="What is happening"
            value={emergencyCategoryLabel(category)}
            detail={URGENCY_OPTIONS.find((option) => option.value === urgency)?.label}
            onEdit={() => setStep(1)}
          />
        ) : null}
        {mode === 'urgent' ? (
          <SummaryRow
            label="What kind of help"
            value={emergencyCategoryLabel(category)}
            onEdit={() => setCategorySheetOpen(true)}
          />
        ) : null}
        <SummaryRow
          label="Going to"
          value={
            selectedHospital?.name ??
            (fleetState.loading ? 'Finding nearest hospital…' : 'Not chosen')
          }
          detail={
            selectedHospital
              ? `${selectedHospital.city} · ${selectedHospital.distanceKm.toFixed(1)} km away`
              : undefined
          }
          onEdit={() =>
            isEmergency ? setHospitalSheetOpen(true) : setStep(1)
          }
        />
        <SummaryRow
          label="Ambulance"
          value={
            selectedProvider?.name ??
            (fleetState.loading ? 'Finding one nearby…' : 'None available')
          }
          detail={
            selectedProvider
              ? `${selectedProvider.vehicleType} · about ${formatNaira(selectedProvider.initialFareKobo)}`
              : undefined
          }
          onEdit={() => setProviderSheetOpen(true)}
        />
        <SummaryRow
          label="Patient"
          value={isForSelf ? 'Me' : patientName.trim() || 'Someone else'}
          detail={
            callbackPhone.trim()
              ? `We will call ${callbackPhone.trim()}`
              : 'No phone number yet'
          }
          onEdit={() => {
            setSheetError(null)
            setWhoSheetOpen(true)
          }}
        />
      </Card>

      <Pressable
        onPress={() => setDetailsSheetOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={hasDetails ? 'Change crew details' : 'Add details for the crew'}
        style={[
          styles.detailsRow,
          { borderColor: t.colors.border, borderRadius: t.radius.md },
        ]}
      >
        <View
          style={[
            styles.detailsIcon,
            { backgroundColor: t.colors.primarySoft, borderRadius: t.radius.pill },
          ]}
        >
          <Ionicons name="document-text-outline" size={20} color={t.colors.primary} />
        </View>
        <View style={styles.detailsText}>
          <AppText variant="bodyStrong">
            {hasDetails ? 'Crew details added' : 'Add details for the crew'}
          </AppText>
          <AppText variant="caption" color="textMuted">
            Optional. What happened, if the patient is awake, and notes.
          </AppText>
        </View>
        <Ionicons name="chevron-forward" size={18} color={t.colors.textFaint} />
      </Pressable>

      <MapPanel
        title="Your trip"
        markers={tripMarkers}
        height={reviewMapHeight}
        caption="Your trip"
        accessibilityLabel="Map showing your location and the hospital"
      />

      {missing.length > 0 ? (
        <Notice text={`Still needed: ${missing.join(' · ')}.`} tone="warning" />
      ) : null}

      <AppText variant="caption" color="textMuted">
        The fare is worked out by MediMove and shown to you before you pay.
      </AppText>
    </View>
  )

  return (
    <>
      <Stack.Screen options={{ title: copy.title, headerShown: false, gestureEnabled: false }} />
      <Screen
        scroll
        safeTop={false}
        avoidKeyboard
        header={
          <AppHeader
            title={copy.title}
            showBack
            onBack={goBack}
            compact
            hideDivider
          />
        }
        footer={footer}
        contentContainerStyle={styles.content}
      >
        <View style={styles.headerBlock}>
          <AppText variant="micro" color="textMuted">
            STEP {step + 1} OF {totalSteps}
          </AppText>
          <AppText variant="title">{steps.titles[step]}</AppText>
          <AppText variant="body" color="textMuted">
            {steps.subtitles[step]}
          </AppText>
          <ProgressBar value={(step + 1) / totalSteps} />
        </View>

        {step === 0
          ? locationStep
          : isEmergency && step === 1
            ? concernStep
            : !isEmergency && step === 1
              ? destinationStep
              : !isEmergency && step === 2
                ? whoStep
                : reviewStep}
      </Screen>

      <BottomSheet
        visible={hospitalSheetOpen}
        onClose={() => setHospitalSheetOpen(false)}
        title="Choose a hospital"
        subtitle="Nearest first. Pick the one you want."
      >
        <View style={styles.sheetList}>
          {hospitals.length === 0 ? (
            <Notice
              text="No hospital has been found yet. Check your location or try again."
              tone="warning"
            />
          ) : (
            hospitals.map((hospital: RankedHospital) => {
              const selected = selectedHospital?.id === hospital.id
              return (
                <Card
                  key={hospital.id}
                  onPress={() => {
                    setSelectedHospitalId(hospital.id)
                    setHospitalSheetOpen(false)
                  }}
                  borderColor={selected ? 'primary' : 'border'}
                  background={selected ? 'primarySoft' : 'surface'}
                  accessibilityLabel={`Choose ${hospital.name}`}
                >
                  <View style={styles.rowBetween}>
                    <View style={styles.cardHeading}>
                      <AppText variant="bodyStrong" numberOfLines={2}>
                        {hospital.name}
                      </AppText>
                      <AppText variant="caption" color="textMuted">
                        {hospital.city} · {hospital.distanceKm.toFixed(1)} km away
                      </AppText>
                    </View>
                    {selected ? (
                      <Ionicons name="checkmark-circle" size={22} color={t.colors.primary} />
                    ) : null}
                  </View>
                </Card>
              )
            })
          )}
          <SecondaryButton
            label="Find hospitals again"
            icon="refresh-outline"
            size="sm"
            onPress={fleetState.reload}
            loading={fleetState.loading && Boolean(fleetState.data)}
          />
        </View>
      </BottomSheet>

      <BottomSheet
        visible={providerSheetOpen}
        onClose={() => setProviderSheetOpen(false)}
        title="Choose an ambulance"
        subtitle="Only approved, available services are shown."
      >
        <View style={styles.sheetList}>
          {providers.length === 0 ? (
            <Notice
              text="No ambulance is free for this place right now. Try again in a moment."
              tone="warning"
            />
          ) : (
            providers.map((provider: FleetProvider) => {
              const selected = selectedProvider?.id === provider.id
              return (
                <Card
                  key={provider.id}
                  onPress={() => {
                    setSelectedProviderId(provider.id)
                    setProviderSheetOpen(false)
                  }}
                  borderColor={selected ? 'primary' : 'border'}
                  background={selected ? 'primarySoft' : 'surface'}
                  accessibilityLabel={`Choose ${provider.name}`}
                >
                  <View style={styles.rowBetween}>
                    <View style={styles.cardHeading}>
                      <AppText variant="bodyStrong" numberOfLines={2}>
                        {provider.name}
                      </AppText>
                      <AppText variant="caption" color="textMuted" numberOfLines={2}>
                        {provider.vehicleType} · {provider.proximityKm.toFixed(1)} km away · about{' '}
                        {formatNaira(provider.initialFareKobo)}
                      </AppText>
                    </View>
                    {selected ? (
                      <Ionicons name="checkmark-circle" size={22} color={t.colors.primary} />
                    ) : null}
                  </View>
                </Card>
              )
            })
          )}
          <SecondaryButton
            label="Find ambulances again"
            icon="refresh-outline"
            size="sm"
            onPress={fleetState.reload}
            loading={fleetState.loading && Boolean(fleetState.data)}
          />
          <AppText variant="micro" color="textMuted">
            Final fare is set by MediMove. No price is sent with your request.
          </AppText>
        </View>
      </BottomSheet>

      <BottomSheet
        visible={categorySheetOpen}
        onClose={() => setCategorySheetOpen(false)}
        title="What kind of help?"
        subtitle="This helps the crew prepare."
      >
        <View style={styles.choiceWrap}>
          {EMERGENCY_CATEGORIES.map((value) => (
            <ChoiceCard
              key={value}
              icon={CATEGORY_ICONS[value]}
              label={emergencyCategoryLabel(value)}
              selected={category === value}
              onPress={() => {
                Haptics.selectionAsync().catch(() => {})
                setCategory(value)
                setCategorySheetOpen(false)
              }}
              style={styles.choiceHalf}
            />
          ))}
        </View>
      </BottomSheet>

      <BottomSheet
        visible={whoSheetOpen}
        onClose={() => setWhoSheetOpen(false)}
        title="Who is going?"
        subtitle="We use this to call the right person."
      >
        <View style={styles.sheetList}>
          {sheetError ? <Notice text={sheetError} tone="danger" /> : null}
          <WhoFields
            isForSelf={isForSelf}
            setIsForSelf={setIsForSelf}
            callbackPhone={callbackPhone}
            setCallbackPhone={setCallbackPhone}
            patientName={patientName}
            setPatientName={setPatientName}
            patientPhone={patientPhone}
            setPatientPhone={setPatientPhone}
            relationship={relationship}
            setRelationship={setRelationship}
          />
          <PrimaryButton label="Done" onPress={closeWhoSheet} />
        </View>
      </BottomSheet>

      <BottomSheet
        visible={detailsSheetOpen}
        onClose={() => setDetailsSheetOpen(false)}
        title="Details for the crew"
        subtitle="All of this is optional."
      >
        <View style={styles.sheetList}>
          <AppInput
            label="What happened?"
            value={whatHappened}
            onChangeText={setWhatHappened}
            placeholder="Example: fell down the stairs"
            multiline
            numberOfLines={3}
          />
          <View style={styles.section}>
            <AppText variant="label" color="textMuted">
              IS THE PATIENT AWAKE?
            </AppText>
            <View style={styles.chipRow}>
              {CONSCIOUS_OPTIONS.map((option) => (
                <Chip
                  key={option.value}
                  label={option.label}
                  selected={conscious === option.value}
                  onPress={() => setConscious(option.value)}
                />
              ))}
            </View>
          </View>
          <View style={styles.section}>
            <AppText variant="label" color="textMuted">
              ARE THEY BREATHING WELL?
            </AppText>
            <View style={styles.chipRow}>
              {BREATHING_OPTIONS.map((option) => (
                <Chip
                  key={option.value}
                  label={option.label}
                  selected={breathing === option.value}
                  onPress={() => setBreathing(option.value)}
                />
              ))}
            </View>
          </View>
          <AppInput
            label="Anything else the crew should know?"
            value={crewNotes}
            onChangeText={setCrewNotes}
            placeholder="Example: gate is locked, call on arrival"
            multiline
            numberOfLines={3}
          />
          <PrimaryButton label="Done" onPress={() => setDetailsSheetOpen(false)} />
        </View>
      </BottomSheet>
    </>
  )
}

const styles = StyleSheet.create({
  content: { gap: 16, paddingBottom: 24 },
  headerBlock: { gap: 6 },
  stack: { gap: 14 },
  card: { gap: 14 },
  section: { gap: 6 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  choiceWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  choiceRow: { flexDirection: 'row', gap: 10 },
  choiceCard: {
    minHeight: 84,
    flexBasis: '47%',
    flexGrow: 1,
    alignItems: 'flex-start',
    justifyContent: 'center',
    gap: 10,
    padding: 14,
    borderWidth: 1,
  },
  choiceHalf: { flexBasis: '47%', flexGrow: 1 },
  grow: { flexBasis: 0, flexGrow: 1 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  cardHeading: { flex: 1, gap: 2 },
  summaryCard: { gap: 14 },
  summaryRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 12 },
  summaryText: { flex: 1, gap: 1 },
  detailsRow: {
    minHeight: 72,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderWidth: 1,
  },
  detailsIcon: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  detailsText: { flex: 1, gap: 2 },
  sheetList: { gap: 12 },
  footerInner: { gap: 6 },
})

export default function RequestScreen() {
  return (
    <RoleGate allow={['PATIENT']}>
      <RequestContent />
    </RoleGate>
  )
}
