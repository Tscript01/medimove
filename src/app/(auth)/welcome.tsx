import { BrandMark } from '@/components/BrandMark'
import { AppText, Card, PrimaryButton, Screen, SecondaryButton } from '@/components/ui'
import { useSafeNavigation } from '@/hooks/useSafeNavigation'
import { useAppTheme } from '@/theme'
import { Ionicons } from '@expo/vector-icons'
import { StyleSheet, View } from 'react-native'

const FEATURES = [
  { icon: 'medical', title: 'Get an ambulance', detail: 'Ask for help from where you are.' },
  { icon: 'navigate', title: 'See it coming', detail: 'Follow the ambulance on the map.' },
  { icon: 'shield-checkmark-outline', title: 'Health wallet', detail: 'Keep money ready for health care.' },
] as const

export default function WelcomeScreen() {
  const navigation = useSafeNavigation()
  const t = useAppTheme()

  return (
    <Screen contentStyle={styles.content}>
      <View style={styles.top}>
        <BrandMark />
        <View style={styles.heroCopy}>
          <AppText variant="title">Get help fast.</AppText>
          <AppText variant="body" color="textMuted">
            Book an ambulance, see it coming on the map, and keep your health money in one place.
          </AppText>
        </View>
      </View>

      <Card style={styles.features} padded={false}>
        {FEATURES.map((feature, index) => (
          <View key={feature.title}>
            <View style={styles.featureRow}>
              <View style={[styles.featureIcon, { backgroundColor: t.colors.primarySoft }]}>
                <Ionicons name={feature.icon} size={20} color={t.colors.primary} />
              </View>
              <View style={styles.featureText}>
                <AppText variant="subheading">{feature.title}</AppText>
                <AppText variant="caption" color="textMuted">
                  {feature.detail}
                </AppText>
              </View>
            </View>
            {index < FEATURES.length - 1 ? (
              <View style={[styles.divider, { backgroundColor: t.colors.border }]} />
            ) : null}
          </View>
        ))}
      </Card>

      <View style={styles.actions}>
        <PrimaryButton
          label="Create account"
          size="lg"
          icon="person-add-outline"
          onPress={() => navigation.navigate('/(auth)/register')}
        />
        <SecondaryButton
          label="I already have an account"
          size="lg"
          onPress={() => navigation.navigate('/(auth)/login')}
        />
        <AppText variant="caption" color="textFaint" center>
          We only use your details to arrange your trip and care.
        </AppText>
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  content: { justifyContent: 'space-between', gap: 32 },
  top: { gap: 40, alignItems: 'center' },
  heroCopy: { gap: 12, alignItems: 'center', textAlign: 'center' },
  features: { overflow: 'hidden' },
  featureRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16 },
  featureIcon: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  featureText: { flex: 1, gap: 3 },
  divider: { height: 1, marginLeft: 72, marginRight: 16 },
  actions: { gap: 12 },
})
