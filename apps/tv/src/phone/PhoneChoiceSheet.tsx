import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Translate } from "../i18n";
import { MusicIcon } from "../music/MusicIcon";
import { PhoneListRow } from "./PhoneList";
import { phoneColors, phoneType } from "./phoneTheme";

/**
 * A bottom sheet for picking one of several options, at phone reading sizes:
 * the phone layout's counterpart of TvChoiceSheet, which is drawn for a TV and
 * comes out small when scaled to a phone. The current option has a check.
 */
export function PhoneChoiceSheet<T extends string>({ title, message, options, value, t, onSelect, onClose }: {
  title: string; options: ReadonlyArray<{ value: T; label: string; detail?: string }>;
  /** A line under the title. */
  message?: string;
  /** The current option; none for a question. */
  value?: T;
  t: Translate; onSelect: (value: T) => void; onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  return <Modal transparent visible animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
    <Pressable accessibilityRole="button" accessibilityLabel={t("close")} style={styles.scrim} onPress={onClose} />
    <View style={[styles.sheet, { paddingBottom: insets.bottom + 12 }]}>
      <View style={styles.handle} />
      <Text accessibilityRole="header" style={styles.title}>{title}</Text>
      {message ? <Text style={styles.message}>{message}</Text> : null}
      <ScrollView>
        {options.map((option) => <PhoneListRow key={option.value} title={option.label} detail={option.detail} selected={option.value === value}
          trailing={option.value === value ? <MusicIcon name="saved" color={phoneColors.accent} size={22} /> : undefined}
          onPress={() => onSelect(option.value)} />)}
      </ScrollView>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: "rgba(0,0,0,0.5)" },
  sheet: { maxHeight: "75%", backgroundColor: phoneColors.surface, borderTopLeftRadius: 18, borderTopRightRadius: 18, paddingTop: 8 },
  handle: { alignSelf: "center", width: 36, height: 4, borderRadius: 2, backgroundColor: phoneColors.surfaceRaised, marginBottom: 8 },
  title: { ...phoneType.title, fontSize: 17, color: phoneColors.text, paddingHorizontal: 16, paddingVertical: 8 },
  message: { ...phoneType.body, color: phoneColors.textMuted, paddingHorizontal: 16, paddingBottom: 8 },
});
