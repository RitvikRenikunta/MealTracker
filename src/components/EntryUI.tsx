import { Link, type Href } from 'expo-router';
import type { PropsWithChildren } from 'react';
import {
  ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
  type TextInputProps,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

export const entryStyles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f5f6f0' },
  content: { padding: 20, paddingBottom: 44, gap: 18, width: '100%', maxWidth: 620, alignSelf: 'center' },
  title: { color: '#152c25', fontSize: 34, fontWeight: '700', letterSpacing: -1 },
  heading: { color: '#152c25', fontSize: 21, fontWeight: '700' },
  body: { color: '#243c34', fontSize: 16 },
  muted: { color: '#4e6259', fontSize: 15 },
  error: { color: '#9b2e27', fontSize: 15 },
  card: { backgroundColor: '#fff', borderRadius: 18, padding: 16, gap: 14, borderWidth: 1, borderColor: '#dce4db' },
  cardLink: { backgroundColor: '#fff', borderRadius: 14, padding: 14, minHeight: 60, borderWidth: 1, borderColor: '#a5b8aa' },
  cardLinkRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  cardLinkContent: { flex: 1, gap: 4 },
  cardLinkArrow: { color: '#205542', fontSize: 26, fontWeight: '600' },
  group: { gap: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, alignItems: 'center' },
  field: { gap: 5 },
  label: { color: '#243c34', fontSize: 15, fontWeight: '600' },
  input: { color: '#152c25', backgroundColor: '#fff', borderColor: '#9caf9f', borderWidth: 1, borderRadius: 10, minHeight: 48, paddingHorizontal: 12, paddingVertical: 8, fontSize: 16 },
  inputError: { borderColor: '#9b2e27' },
  multiline: { minHeight: 96, textAlignVertical: 'top' },
  button: { minHeight: 46, paddingHorizontal: 16, paddingVertical: 11, borderRadius: 12, justifyContent: 'center', alignItems: 'center', backgroundColor: '#205542' },
  secondary: { backgroundColor: '#e2ece3' },
  destructive: { backgroundColor: '#f8e8e4' },
  disabled: { opacity: 0.5 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '700', textAlign: 'center' },
  secondaryText: { color: '#193f31' },
  destructiveText: { color: '#8b2f27' },
});

export function EntryScreen({ children, safeTop = false }: PropsWithChildren<{ safeTop?: boolean }>) {
  const content = (
    <ScrollView style={entryStyles.screen} contentContainerStyle={entryStyles.content}
      keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      {children}
    </ScrollView>
  );
  return safeTop ? <SafeAreaView style={entryStyles.screen} edges={['top']}>{content}</SafeAreaView> : content;
}

export function Field({ label, error, ...input }: TextInputProps & { label: string; error?: string }) {
  return (
    <View style={entryStyles.field}>
      <Text style={entryStyles.label}>{label}</Text>
      <TextInput
        {...input}
        accessibilityLabel={label}
        accessibilityHint={error}
        placeholderTextColor="#586e62"
        style={[entryStyles.input, input.multiline && entryStyles.multiline, error && entryStyles.inputError]}
      />
      {error && <FormError>{error}</FormError>}
    </View>
  );
}

export function FormError({ children }: { children: string }) {
  return <Text style={entryStyles.error} accessibilityRole="alert" accessibilityLiveRegion="polite">{children}</Text>;
}

export function EntryCardLink({ href, children, hint }: PropsWithChildren<{ href: Href; hint?: string }>) {
  return (
    <Link href={href} asChild>
      <Pressable accessibilityRole="link" accessibilityHint={hint} style={entryStyles.cardLink}>
        {({ pressed }) => (
          <View style={[entryStyles.cardLinkRow, pressed && entryStyles.disabled]}>
            <View style={entryStyles.cardLinkContent}>{children}</View>
            <Text style={entryStyles.cardLinkArrow} accessibilityElementsHidden importantForAccessibility="no" aria-hidden>›</Text>
          </View>
        )}
      </Pressable>
    </Link>
  );
}

type ActionProps = {
  label: string;
  tone?: 'primary' | 'secondary' | 'destructive';
  disabled?: boolean;
} & ({ href: Href; replace?: boolean; onPress?: never } | { href?: never; replace?: never; onPress: () => void });

export function Action({ label, tone = 'primary', disabled, href, replace, onPress }: ActionProps) {
  // Expo Router's Link slot merges style objects, so the Pressable needs a static style.
  const buttonStyle = StyleSheet.flatten([
    entryStyles.button,
    tone === 'secondary' && entryStyles.secondary,
    tone === 'destructive' && entryStyles.destructive,
    disabled && entryStyles.disabled,
  ]);
  const button = (
    <Pressable accessibilityRole={href ? 'link' : 'button'} accessibilityState={{ disabled }} disabled={disabled}
      onPress={onPress} style={buttonStyle}>
      {({ pressed }) => (
        <Text style={[entryStyles.buttonText, tone === 'secondary' && entryStyles.secondaryText,
          tone === 'destructive' && entryStyles.destructiveText, pressed && entryStyles.disabled]}>{label}</Text>
      )}
    </Pressable>
  );
  return href ? <Link href={href} replace={replace} asChild>{button}</Link> : button;
}

export function StorageStatus({ status, retry }: { status: 'loading' | 'error' | 'unavailable'; retry?: () => void }) {
  if (status === 'loading') return <ActivityIndicator accessibilityLabel="Loading saved data" color="#205542" />;
  if (status === 'unavailable') {
    return <Text style={entryStyles.body}>Local storage is available in the mobile app.</Text>;
  }
  return (
    <View style={entryStyles.group}>
      <FormError>Couldn’t load saved data.</FormError>
      {retry && <Action label="Try again" onPress={retry} tone="secondary" />}
    </View>
  );
}
