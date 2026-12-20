import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { ImageSource } from "../api";
import { SidebarIcon } from "../components/SidebarIcon";
import type { Translate } from "../i18n";
import { PhoneChip } from "../phone/PhoneChip";
import { phoneColors, phoneType } from "../phone/phoneTheme";
import { RoomIcon } from "./RoomIcon";

/**
 * The pieces room mode's Tube, Books and Plex tabs are built from: a search
 * field, a page's back bar, headings, notes, and covers in rows and shelves.
 */

export type Load<T> = { data: T | null; failed: boolean; retry: () => void };

/** Loads once `enabled`, again on `retry` or when `load` changes; keeps the last answer while reloading. */
export function useLoad<T>(load: () => Promise<T>, enabled = true): Load<T> {
  const [state, setState] = useState<{ data: T | null; failed: boolean }>({ data: null, failed: false });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    setState((current) => ({ ...current, failed: false }));
    load().then((data) => { if (live) setState({ data, failed: false }); }, () => { if (live) setState((current) => ({ ...current, failed: true })); });
    return () => { live = false; };
  }, [attempt, enabled, load]);
  return { ...state, retry: useCallback(() => setAttempt((value) => value + 1), []) };
}

/** A search field: the search runs when the keyboard's search key is pressed; × clears it. */
export function RoomSearchField({ placeholder, query, onSearch, t }: { placeholder: string; query: string; onSearch: (query: string) => void; t: Translate }) {
  const [text, setText] = useState(query);
  return <View style={styles.field}>
    <SidebarIcon name="search" color={phoneColors.textMuted} size={20} />
    <TextInput value={text} onChangeText={setText} onSubmitEditing={() => onSearch(text.trim())} returnKeyType="search" placeholder={placeholder}
      placeholderTextColor={phoneColors.textMuted} style={styles.input} autoCorrect={false} accessibilityLabel={placeholder} />
    {text || query ? <Pressable hitSlop={10} accessibilityRole="button" accessibilityLabel={t("searchClear")} onPress={() => { setText(""); onSearch(""); }}>
      <Text style={styles.clear}>×</Text>
    </Pressable> : null}
  </View>;
}

/** A page's bar: back, and its title. */
export function RoomPageBar({ title, onBack, t }: { title: string; onBack: () => void; t: Translate }) {
  return <View style={styles.pageBar}>
    <Pressable hitSlop={10} accessibilityRole="button" accessibilityLabel={t("back")} onPress={onBack} style={styles.back}><Text style={styles.backGlyph}>‹</Text></Pressable>
    <Text numberOfLines={1} style={styles.pageTitle}>{title}</Text>
  </View>;
}

export function RoomHeading({ title, hint, trailing }: { title: string; hint?: string; trailing?: ReactNode }) {
  return <View style={styles.headingBox}>
    <View style={styles.headingRow}>
      <Text accessibilityRole="header" style={styles.heading}>{title}</Text>
      {trailing}
    </View>
    {hint ? <Text style={styles.hintText}>{hint}</Text> : null}
  </View>;
}

export function RoomHint({ text }: { text: string }) {
  return <Text style={[styles.hintText, styles.hint]}>{text}</Text>;
}

export function RoomNote({ text, onRetry, t }: { text: string; onRetry?: () => void; t: Translate }) {
  return <View style={styles.noteRow}>
    <Text style={styles.note}>{text}</Text>
    {onRetry ? <PhoneChip label={t("musicRetry")} onPress={onRetry} /> : null}
  </View>;
}

export function RoomLoading() {
  return <ActivityIndicator style={styles.loading} color={phoneColors.textMuted} />;
}

/** Chips in a row that wraps: the page's actions, or a list's choices. */
export function RoomChips({ chips }: { chips: { label: string; primary?: boolean; onPress: () => void }[] }) {
  return <View style={styles.chips}>{chips.map((chip) => <PhoneChip key={chip.label} {...chip} />)}</View>;
}

/** How far through something is: a thin bar. */
export function RoomProgressLine({ value }: { value: number }) {
  return <View style={styles.progress}><View style={[styles.progressFill, { width: `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%` }]} /></View>;
}

/** A book's cover or a movie's poster (2:3), or a plain tile with the tab's glyph. */
export function RoomCover({ source, width, poster, icon }: { source: ImageSource | null; width: number; poster?: boolean; icon: "book" | "film" }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [source?.uri]);
  const box = { width, height: poster ? width * 1.5 : width, borderRadius: width > 80 ? 10 : 6 };
  if (!source || failed) return <View style={[box, styles.coverEmpty]}><RoomIcon name={icon} color={phoneColors.textMuted} size={Math.min(40, width * 0.4)} /></View>;
  return <Image source={source} style={[box, styles.cover]} resizeMode="cover" onError={() => setFailed(true)} />;
}

const TILE = 120;

/** A cover with its title and a line under it, for a shelf that scrolls sideways. */
export function RoomCoverTile({ source, poster, icon, title, detail, progress, onPress }: {
  source: ImageSource | null; poster?: boolean; icon: "book" | "film"; title: string; detail: string; progress: number | null; onPress: () => void;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={detail ? `${title}, ${detail}` : title} onPress={onPress}
    style={({ pressed }) => [styles.tile, pressed && styles.pressed]}>
    <RoomCover source={source} width={TILE} poster={poster} icon={icon} />
    {progress !== null ? <RoomProgressLine value={progress} /> : null}
    <Text numberOfLines={2} style={styles.tileTitle}>{title}</Text>
    {detail ? <Text numberOfLines={1} style={styles.tileDetail}>{detail}</Text> : null}
  </Pressable>;
}

/** A titled row of tiles that scrolls sideways; left out when empty. */
export function RoomShelf({ title, children }: { title: string; children: ReactNode[] }) {
  if (!children.length) return null;
  return <View>
    <RoomHeading title={title} />
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.shelf} keyboardShouldPersistTaps="handled">{children}</ScrollView>
  </View>;
}

/** A cover beside its title, a line under it and how far through it is. `current` marks the one playing or next. */
export function RoomCoverRow({ source, poster, icon, title, detail, progress, current, trailing, onPress }: {
  source?: ImageSource | null; poster?: boolean; icon: "book" | "film"; title: string; detail?: string; progress?: number | null;
  current?: boolean; trailing?: ReactNode; onPress: () => void;
}) {
  return <Pressable accessibilityRole="button" accessibilityState={current ? { selected: true } : undefined} onPress={onPress}
    style={({ pressed }) => [styles.row, current && styles.rowCurrent, pressed && styles.pressed]}>
    {source !== undefined ? <RoomCover source={source} width={poster ? 44 : 52} poster={poster} icon={icon} /> : null}
    <View style={styles.rowCopy}>
      <Text numberOfLines={2} style={[styles.rowTitle, current && styles.rowTitleCurrent]}>{title}</Text>
      {detail ? <Text numberOfLines={2} style={styles.rowDetail}>{detail}</Text> : null}
      {progress != null ? <RoomProgressLine value={progress} /> : null}
    </View>
    {trailing}
  </Pressable>;
}

/** A book's or a title's page head: the cover, its title and line, and what to play. */
export function RoomDetailHead({ source, poster, icon, title, detail, children }: {
  source: ImageSource | null; poster?: boolean; icon: "book" | "film"; title: string; detail: string; children?: ReactNode;
}) {
  return <View style={styles.head}>
    <RoomCover source={source} width={poster ? 120 : 160} poster={poster} icon={icon} />
    <Text style={styles.headTitle}>{title}</Text>
    {detail ? <Text style={styles.headDetail}>{detail}</Text> : null}
    {children}
  </View>;
}

/** A book's description or a title's overview: its first lines, and the rest on a tap, as comments open. */
export function RoomParagraph({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  return <Pressable accessibilityRole="button" accessibilityState={{ expanded }} accessibilityLabel={text} onPress={() => setExpanded((value) => !value)}>
    <Text numberOfLines={expanded ? undefined : 6} style={styles.paragraph}>{text}</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  field: { flexDirection: "row", alignItems: "center", gap: 10, marginHorizontal: 16, marginBottom: 6, paddingHorizontal: 14, height: 44, borderRadius: 22, backgroundColor: phoneColors.surfaceRaised },
  input: { flex: 1, ...phoneType.body, color: phoneColors.text, paddingVertical: 0 },
  clear: { color: phoneColors.textMuted, fontSize: 24, lineHeight: 26 },
  pageBar: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingBottom: 4 },
  back: { width: 28, alignItems: "flex-start" },
  backGlyph: { color: phoneColors.text, fontSize: 34, lineHeight: 36, marginTop: -4 },
  pageTitle: { flex: 1, ...phoneType.title, color: phoneColors.text },
  headingBox: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 8, gap: 2 },
  headingRow: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  heading: { flex: 1, ...phoneType.section, color: phoneColors.text },
  hintText: { ...phoneType.caption, color: phoneColors.textMuted },
  hint: { paddingHorizontal: 16 },
  noteRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  note: { flex: 1, ...phoneType.body, color: phoneColors.textMuted },
  loading: { paddingVertical: 20 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 16, paddingVertical: 8 },
  progress: { height: 3, borderRadius: 2, backgroundColor: phoneColors.surfaceRaised, overflow: "hidden", marginTop: 4 },
  progressFill: { height: 3, backgroundColor: phoneColors.accent },
  cover: { backgroundColor: phoneColors.surfaceRaised },
  coverEmpty: { backgroundColor: phoneColors.surfaceRaised, alignItems: "center", justifyContent: "center" },
  tile: { width: TILE, gap: 2 },
  pressed: { opacity: 0.7 },
  tileTitle: { ...phoneType.body, fontSize: 14, color: phoneColors.text, marginTop: 4 },
  tileDetail: { ...phoneType.caption, color: phoneColors.textMuted },
  shelf: { gap: 12, paddingHorizontal: 16 },
  row: { flexDirection: "row", alignItems: "center", gap: 14, minHeight: 56, paddingHorizontal: 16, paddingVertical: 8 },
  rowCurrent: { backgroundColor: phoneColors.surface },
  rowCopy: { flex: 1, gap: 2 },
  rowTitle: { ...phoneType.body, fontSize: 15, color: phoneColors.text },
  rowTitleCurrent: { color: phoneColors.accent },
  rowDetail: { ...phoneType.caption, color: phoneColors.textMuted },
  head: { alignItems: "center", gap: 6, paddingHorizontal: 16, paddingTop: 8 },
  headTitle: { ...phoneType.heading, color: phoneColors.text, textAlign: "center", marginTop: 8 },
  headDetail: { ...phoneType.caption, color: phoneColors.textMuted, textAlign: "center" },
  paragraph: { ...phoneType.body, color: phoneColors.text, paddingHorizontal: 16, paddingTop: 8 },
});
