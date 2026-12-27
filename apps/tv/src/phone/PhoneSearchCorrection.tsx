import { StyleSheet, Text, View } from "react-native";
import type { SearchCorrection } from "../../../../shared/searchCorrection";
import type { Translate } from "../i18n";
import { PhoneChip } from "./PhoneChip";
import { phoneColors, phoneType } from "./phoneTheme";

/** Says that YouTube searched for a different spelling than was typed, and offers the search as typed. */
export function PhoneSearchCorrection({ correction, t, onExact }: { correction: SearchCorrection; t: Translate; onExact: (asked: string) => void }) {
  return <View style={styles.row} accessibilityLiveRegion="polite">
    <Text style={styles.text}>{t("searchCorrected").replace("{shown}", () => correction.shown)}</Text>
    <PhoneChip label={t("searchInsteadFor").replace("{asked}", () => correction.asked)} onPress={() => onExact(correction.asked)} />
  </View>;
}

const styles = StyleSheet.create({
  row: { alignItems: "flex-start", gap: 8, paddingHorizontal: 16, paddingBottom: 12 },
  text: { ...phoneType.body, color: phoneColors.textMuted },
});
