import { Ionicons } from '@expo/vector-icons'
import * as Haptics from 'expo-haptics'
import { useLocalSearchParams } from 'expo-router'
import type { ComponentProps, ReactNode } from 'react'
import { useState } from 'react'
import { Platform, Pressable, RefreshControl, StyleSheet, View } from 'react-native'
import { InterswitchGateway } from '@/components/InterswitchGateway'
import { RoleGate } from '@/components/RoleGate'
import {
  AppText,
  Badge,
  Button,
  Card,
  EmptyState,
  Notice,
  Screen,
  SectionHeader,
  SkeletonCard,
} from '@/components/ui'
import { useAsync } from '@/hooks/useAsync'
import { useSafeNavigation } from '@/hooks/useSafeNavigation'
import { bookingService } from '@/services/booking.service'
import { paymentService } from '@/services/payment.service'
import { walletService } from '@/services/wallet.service'
import { useAppTheme, type ThemeColors } from '@/theme'
import type { InterswitchPayload } from '@/types'
import { bookingStatusMeta, formatNaira } from '@/utils/format'

type IconName = ComponentProps<typeof Ionicons>['name']
type Choice = 'wallet' | 'gateway'

interface MethodCardProps {
  selected: boolean
  icon: IconName
  iconBg: keyof ThemeColors
  iconFg: keyof ThemeColors
  title: string
  description: string
  detail: ReactNode
  onPress: () => void
}

/** A single, keyboard/accessibility-friendly payment choice. */
function MethodCard({ selected, icon, iconBg, iconFg, title, description, detail, onPress }: MethodCardProps) {
  const t = useAppTheme()

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={title}
      accessibilityHint={description}
      android_ripple={{ color: t.colors.primarySoft }}
      style={({ pressed }) => [
        styles.methodCard,
        {
          backgroundColor: selected ? t.colors.primarySoft : t.colors.surface,
          borderColor: selected ? t.colors.primary : t.colors.border,
          borderWidth: selected ? 2 : 1,
          opacity: pressed && Platform.OS === 'ios' ? 0.82 : 1,
        },
      ]}
    >
      <View style={[styles.methodIcon, { backgroundColor: t.colors[iconBg] }]}>
        <Ionicons name={icon} size={22} color={t.colors[iconFg]} />
      </View>
      <View style={styles.methodBody}>
        <AppText variant="subheading">{title}</AppText>
        <AppText variant="caption" color="textMuted">
          {description}
        </AppText>
        <View style={styles.methodDetail}>{detail}</View>
      </View>
      <View
        style={[
          styles.radio,
          {
            borderColor: selected ? t.colors.primary : t.colors.borderStrong,
            backgroundColor: selected ? t.colors.primary : 'transparent',
          },
        ]}
      >
        {selected ? <Ionicons name="checkmark" size={13} color={t.colors.onPrimary} /> : null}
      </View>
    </Pressable>
  )
}

function CheckoutContent() {
  const { bookingId } = useLocalSearchParams<{ bookingId: string }>()
  const navigation = useSafeNavigation()
  const t = useAppTheme()

  // The two reads are independent: a failed balance lookup must not hide the
  // trip or block the gateway option.
  const state = useAsync(() => bookingService.get(bookingId), [bookingId])
  const balanceState = useAsync(() => walletService.getBalance(), [])
  const booking = state.data?.booking ?? null

  const [method, setMethod] = useState<Choice | null>(null)
  const [busy, setBusy] = useState<Choice | null>(null)
  const [payload, setPayload] = useState<InterswitchPayload | null>(null)
  const [txnRef, setTxnRef] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const status = booking ? bookingStatusMeta(booking.status) : null
  const fare = booking?.estimatedFare ?? 0
  const balanceKobo = balanceState.data?.walletBalanceKobo ?? null
  const shortfall = balanceKobo === null ? 0 : Math.max(0, fare - balanceKobo)
  const canPayWithWallet = balanceKobo !== null ? balanceKobo >= fare : Boolean(balanceState.error)
  const canConfirm = method !== null && (method === 'gateway' || canPayWithWallet)

  const goToTracking = () => {
    if (bookingId) navigation.replace({ pathname: '/booking/[id]', params: { id: bookingId } })
    else navigation.back()
  }

  const refresh = () => {
    state.refresh()
    balanceState.refresh()
  }

  const payWithWallet = async () => {
    if (!bookingId || busy) return
    setBusy('wallet')
    setError(null)
    try {
      await paymentService.payWithWallet(bookingId)
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {})
      goToTracking()
    } catch (err) {
      // The backend owns balance checks and settlement; surface its message.
      setError((err as Error).message || 'Wallet payment failed. Please try again.')
    } finally {
      setBusy(null)
    }
  }

  const startGatewayPayment = async () => {
    if (!bookingId || busy) return
    setBusy('gateway')
    setError(null)
    try {
      const res = await paymentService.initialize({ type: 'BOOKING', bookingId, method: 'CARD' })
      if (!res.interswitchPayload) {
        setError('The payment gateway did not return a checkout session. Please try again.')
        return
      }
      setTxnRef(res.payment.transactionRef)
      setPayload(res.interswitchPayload)
    } catch (err) {
      setError((err as Error).message || 'Could not start the secure checkout. Please try again.')
    } finally {
      setBusy(null)
    }
  }

  const confirmPayment = async () => {
    if (!canConfirm) return
    if (method === 'wallet') await payWithWallet()
    else await startGatewayPayment()
  }

  const handleGatewayRedirect = async () => {
    if (!txnRef) return
    setBusy('gateway')
    setError(null)
    try {
      const result = await paymentService.verify(txnRef, false)
      if (result.status !== 'SUCCESSFUL') {
        setError(result.message || 'The gateway did not confirm this payment yet.')
        setPayload(null)
        return
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {})
      setPayload(null)
      goToTracking()
    } catch (err) {
      setError((err as Error).message || 'We could not confirm this payment yet.')
      setPayload(null)
    } finally {
      setBusy(null)
    }
  }

  if (payload) {
    return (
      <View style={styles.flex}>
        <InterswitchGateway payload={payload} onRedirect={() => void handleGatewayRedirect()} />
      </View>
    )
  }

  if (state.loading && !booking) {
    return (
      <Screen padded={false}>
        <View style={styles.skeletons}>
          <SkeletonCard lines={3} />
          <SkeletonCard lines={4} />
        </View>
      </Screen>
    )
  }

  if (!booking || !status) {
    return (
      <Screen>
        <EmptyState
          icon="alert-circle-outline"
          title="We can't open payment"
          message={state.error ?? 'We could not find this trip.'}
          actionLabel="Try again"
          onAction={state.reload}
        />
        <Button label="Go back" variant="ghost" size="sm" onPress={() => navigation.back()} />
      </Screen>
    )
  }

  const walletDetail =
    balanceState.loading && balanceKobo === null ? (
      <AppText variant="caption" color="textFaint">
        Checking your balance…
      </AppText>
    ) : balanceKobo !== null ? (
      <AppText variant="caption" color={canPayWithWallet ? 'success' : 'warning'}>
        {formatNaira(balanceKobo)} in your wallet{canPayWithWallet ? '' : ` · ${formatNaira(shortfall)} short`}
      </AppText>
    ) : (
      <AppText variant="caption" color="warning">
        We can&apos;t show your balance right now. You can still try.
      </AppText>
    )

  const ctaLabel = busy
    ? method === 'wallet'
      ? 'Processing wallet payment…'
      : 'Opening secure checkout…'
    : !method
      ? 'Choose how to pay'
      : method === 'wallet' && balanceState.loading && balanceKobo === null
        ? 'Checking balance…'
        : method === 'wallet' && !canPayWithWallet
          ? 'Add money to your wallet'
          : `Pay ${formatNaira(fare)}`

  return (
    <Screen
      scroll
      refreshControl={<RefreshControl refreshing={state.refreshing || balanceState.refreshing} onRefresh={refresh} tintColor={t.colors.primary} />}
      footer={
        <View style={styles.footer}>
          {error ? <Notice text={error} tone="danger" /> : null}
          <Button
            label={ctaLabel}
            icon={method === 'wallet' ? 'wallet-outline' : 'lock-closed-outline'}
            loading={busy !== null}
            disabled={!canConfirm}
            onPress={() => void confirmPayment()}
          />
          <AppText variant="micro" color="textFaint" center style={styles.footerNote}>
            Your payment is secure. We do not keep your card details.
          </AppText>
        </View>
      }
    >
      <AppText variant="title">Pay for your trip</AppText>
      <AppText variant="body" color="textMuted" style={styles.subtitle}>
        Check the details, then choose how to pay.
      </AppText>

      <Card style={styles.summary}>
        <View style={styles.summaryTop}>
          <View style={styles.referenceRow}>
            <Ionicons name="receipt-outline" size={15} color={t.colors.textFaint} />
            <AppText variant="caption" color="textMuted">
              {booking.reference}
            </AppText>
          </View>
          <Badge label={status.label} tone={status.tone} />
        </View>

        <View style={styles.route}>
          <View style={styles.routeMarkers}>
            <View style={[styles.routeDot, { backgroundColor: t.colors.primary }]} />
            <View style={[styles.routeLine, { backgroundColor: t.colors.border }]} />
            <View style={[styles.routeDot, { borderColor: t.colors.primary, backgroundColor: t.colors.surface }]} />
          </View>
          <View style={styles.routeText}>
            <AppText variant="body" numberOfLines={2}>
              {booking.pickupAddress || 'Pickup location'}
            </AppText>
            <AppText variant="body" numberOfLines={2}>
              {booking.destAddress || 'Destination'}
            </AppText>
          </View>
        </View>

        {booking.provider?.name ? (
          <View style={styles.providerRow}>
            <Ionicons name="medical-outline" size={15} color={t.colors.textFaint} />
            <AppText variant="caption" color="textMuted">
              {booking.provider.name}
            </AppText>
          </View>
        ) : null}

        <View style={[styles.amountBlock, { borderTopColor: t.colors.border }]}>
          <AppText variant="caption" color="textMuted">
            Amount to pay
          </AppText>
          <AppText variant="display" color="primary">
            {formatNaira(fare)}
          </AppText>
        </View>
      </Card>

      <View style={styles.sectionWrap}>
        <SectionHeader title="How do you want to pay?" subtitle="Pick one." />
      </View>

      <View style={styles.methods} accessibilityRole="radiogroup" accessibilityLabel="Payment method">
        <MethodCard
          selected={method === 'wallet'}
          icon="wallet-outline"
          iconBg="successSoft"
          iconFg="success"
          title="Wallet"
          description="Pay from the money in your wallet"
          detail={walletDetail}
          onPress={() => {
            setError(null)
            setMethod('wallet')
          }}
        />

        <MethodCard
          selected={method === 'gateway'}
          icon="card-outline"
          iconBg="infoSoft"
          iconFg="info"
          title="Card or bank transfer"
          description="Debit card, credit card or bank transfer"
          detail={
            <AppText variant="caption" color="textFaint">
              Secured by Interswitch
            </AppText>
          }
          onPress={() => {
            setError(null)
            setMethod('gateway')
          }}
        />
      </View>

      {method === 'wallet' && balanceKobo !== null && !canPayWithWallet ? (
        <View style={styles.inlineNotice}>
          <Notice
            tone="warning"
            text={`Add ${formatNaira(shortfall)} more to pay from your wallet.`}
            actionLabel="Top up"
            onAction={() => navigation.navigate('/(tabs)/wallet')}
          />
        </View>
      ) : null}

      {method === 'wallet' && balanceKobo === null && balanceState.error ? (
        <View style={styles.inlineNotice}>
          <Notice tone="info" text="We couldn't check your balance. You can still try paying from your wallet." />
        </View>
      ) : null}

      <View style={styles.cashNote}>
        <Notice tone="info" text="Paying cash? The crew records it when they arrive. You do not need to do anything here." />
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  skeletons: { gap: 12, paddingTop: 16 },
  subtitle: { marginTop: 4, marginBottom: 18 },
  summary: { gap: 12 },
  summaryTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  referenceRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  route: { flexDirection: 'row', gap: 12 },
  routeMarkers: { width: 12, alignItems: 'center', paddingVertical: 5 },
  routeDot: { width: 10, height: 10, borderRadius: 5, borderWidth: 2 },
  routeLine: { width: 1, flexGrow: 1, minHeight: 18, marginVertical: 4 },
  routeText: { flex: 1, gap: 18 },
  providerRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  amountBlock: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 14, gap: 2 },
  sectionWrap: { marginTop: 24 },
  methods: { gap: 12, marginTop: 12 },
  methodCard: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, borderRadius: 18, minHeight: 92 },
  methodIcon: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  methodBody: { flex: 1, gap: 2 },
  methodDetail: { marginTop: 6 },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  inlineNotice: { marginTop: 12 },
  cashNote: { marginTop: 16 },
  footer: { gap: 10, paddingTop: 10 },
  footerNote: { marginTop: -2 },
})

export default function CheckoutScreen() {
  return (
    <RoleGate allow={['PATIENT']}>
      <CheckoutContent />
    </RoleGate>
  )
}
