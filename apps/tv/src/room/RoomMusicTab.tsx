import { useState, type ReactNode } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import type { Translate } from "../i18n";
import type { MusicApi } from "../music/musicApi";
import { MusicHomeScreen, MusicLibraryScreen, MusicSearchScreen } from "../music/MusicBrowseScreens";
import { MusicGenreScreen, MusicPlaylistScreen } from "../music/MusicGenreScreens";
import { MusicAlbumScreen, MusicArtistScreen } from "../music/MusicPages";
import { MusicUserPlaylistScreen, type MusicAppPage } from "../music/MusicPlaylistScreens";
import { MusicRoomRemoteContext, type MusicStarter } from "../music/musicRemote";
import { PhoneChip } from "../phone/PhoneChip";
import { RoomTrackMenuProvider } from "./RoomTrackMenu";
import { phoneColors, phoneMetrics } from "../phone/phoneTheme";
import type { Language } from "../types";

export type RoomMusicSection = "home" | "search" | "library";
const sections: RoomMusicSection[] = ["home", "search", "library"];

/**
 * Room mode's Music tab: music mode's own screens, showing the Alexa
 * profile's music (the room header on every request), with every Play sent
 * to the room through `starter`. Its open pages are kept by RoomApp so that
 * Back closes them.
 */
export function RoomMusicTab({ api, starter, t, language, visible, playingId, section, pages, onSection, onOpen, onBack }: {
  api: MusicApi; starter: MusicStarter; t: Translate; language: Language; visible: boolean; playingId: string | null;
  section: RoomMusicSection; pages: MusicAppPage[];
  onSection: (section: RoomMusicSection) => void; onOpen: (page: MusicAppPage) => void; onBack: () => void;
}) {
  // A section's screen stays mounted once opened, so its scroll and search survive a switch.
  const [visited, setVisited] = useState<Set<RoomMusicSection>>(() => new Set([section]));
  if (!visited.has(section)) setVisited(new Set([...visited, section]));
  const topPage = pages.at(-1) ?? null;
  const labels: Record<RoomMusicSection, string> = { home: t("musicHome"), search: t("musicSearch"), library: t("musicLibrary") };

  const screen = (key: RoomMusicSection): ReactNode => {
    const props = { api, session: starter, t, language, visible: visible && key === section && !topPage, playingId, onOpen };
    if (key === "search") return <MusicSearchScreen {...props} />;
    if (key === "library") return <MusicLibraryScreen {...props} />;
    return <MusicHomeScreen {...props} />;
  };
  const pageScreen = (page: MusicAppPage): ReactNode => {
    const props = { api, session: starter, t, playingId, id: page.id, onOpen, onBack };
    if (page.kind === "mine") return <MusicUserPlaylistScreen {...props} language={language} />;
    if (page.kind === "album") return <MusicAlbumScreen {...props} />;
    if (page.kind === "artist") return <MusicArtistScreen {...props} />;
    if (page.kind === "genre") return <MusicGenreScreen {...props} title={page.title} />;
    return <MusicPlaylistScreen {...props} />;
  };

  return <MusicRoomRemoteContext.Provider value={true}><RoomTrackMenuProvider api={api} starter={starter} t={t}>
    <View style={styles.fill}>
      {!topPage ? <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.sectionBar} contentContainerStyle={styles.sections}>
        {sections.map((key) => <PhoneChip key={key} primary={key === section} label={labels[key]} onPress={() => onSection(key)} />)}
      </ScrollView> : null}
      <View style={styles.fill}>
        {sections.filter((key) => visited.has(key)).map((key) => <View key={key} style={[styles.layer, (key !== section || topPage) && styles.gone]}>{screen(key)}</View>)}
        {topPage ? <View key={`${pages.length}:${topPage.kind}:${topPage.id}`} style={[styles.layer, styles.page]}>{pageScreen(topPage)}</View> : null}
      </View>
    </View>
  </RoomTrackMenuProvider></MusicRoomRemoteContext.Provider>;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  sectionBar: { flexGrow: 0 },
  sections: { gap: 8, paddingHorizontal: phoneMetrics.gutter, paddingBottom: 8 },
  layer: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
  gone: { display: "none" },
  page: { backgroundColor: phoneColors.background },
});
