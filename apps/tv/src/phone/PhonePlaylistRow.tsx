import { Image, Pressable, StyleSheet, Text, View, type ImageSourcePropType } from "react-native";
import { phoneColors, phoneType } from "./phoneTheme";

/** A playlist as a tappable row: thumbnail, title, owner and size. */
export function PhonePlaylistRow({ title, channelTitle, count, thumbnail, onPress }: {
  title: string; channelTitle: string; count: string; thumbnail: ImageSourcePropType | null; onPress: () => void;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={onPress} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
    <View style={styles.thumbnail}>{thumbnail ? <Image source={thumbnail} style={styles.fill} resizeMode="cover" /> : null}</View>
    <View style={styles.copy}>
      <Text numberOfLines={2} style={styles.title}>{title}</Text>
      {channelTitle ? <Text numberOfLines={1} style={styles.meta}>{channelTitle}</Text> : null}
      {count ? <Text numberOfLines={1} style={styles.meta}>{count}</Text> : null}
    </View>
  </Pressable>;
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: 12, paddingHorizontal: 16, paddingVertical: 8 },
  pressed: { backgroundColor: "rgba(255,255,255,0.06)" },
  thumbnail: { width: 160, aspectRatio: 16 / 9, borderRadius: 8, overflow: "hidden", backgroundColor: phoneColors.surface },
  fill: { width: "100%", height: "100%" },
  copy: { flex: 1, gap: 3 },
  title: { ...phoneType.title, color: phoneColors.text },
  meta: { ...phoneType.caption, color: phoneColors.textMuted },
});
