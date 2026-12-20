import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Image, Pressable, StyleSheet, Text, TextInput, View, type ImageSourcePropType } from "react-native";
import type { YtZeroApi } from "../api";
import { SidebarIcon } from "../components/SidebarIcon";
import type { Translate } from "../i18n";
import { PhoneChip } from "../phone/PhoneChip";
import { PhoneListRow } from "../phone/PhoneList";
import { PhonePlaylistRow } from "../phone/PhonePlaylistRow";
import { phoneColors, phoneType } from "../phone/phoneTheme";
import { PhoneVideoCard } from "../phone/PhoneVideoCard";
import { matchingChannels, type YoutubeSearchPlaylist } from "../search";
import type { Channel, Language, Video } from "../types";
import type { RoomApi, RoomVideoRequest } from "./roomApi";
import { fillRoom } from "./roomMessages";
import { roomChannelName, roomFollowedChannels, roomPlayable, type RoomTubePage } from "./roomTube";

/** How many of the room's recent videos, and of the subscribed channels, the tab's start lists. */
const RECENT_HERE = 8;
const CHANNELS_HERE = 24;

type Row = { kind: "heading"; key: string; title: string; hint?: string } | { kind: "note"; key: string; text: string; onRetry?: () => void }
  | { kind: "video"; key: string; video: Video; art?: ImageSourcePropType | null }
  | { kind: "channel"; key: string; channel: Channel } | { kind: "playlist"; key: string; playlist: YoutubeSearchPlaylist }
  | { kind: "actions"; key: string; actions: { label: string; primary?: boolean; onPress: () => void }[] } | { kind: "loading"; key: string };

type Load<T> = { data: T | null; failed: boolean; retry: () => void };

/** Loads once `enabled`, again on `retry` or when `load` changes; keeps the last answer while reloading. */
function useLoad<T>(load: () => Promise<T>, enabled = true): Load<T> {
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

type Props = {
  api: YtZeroApi; roomApi: RoomApi; roomName: string; t: Translate; language: Language; visible: boolean;
  pages: RoomTubePage[]; onOpen: (page: RoomTubePage) => void; onBack: () => void;
  onPlay: (request: RoomVideoRequest) => void;
};

/**
 * Room mode's Tube tab, like the web room page's: Hoban Tube has no queue, so
 * each tap asks the room's Echo for a video, a channel's latest, a shuffle of
 * a channel or a playlist. The lists are the Alexa profile's (the room header
 * on every request), and videos resume where it left off. Channel and
 * playlist pages are kept by RoomApp so that Back closes them.
 */
export function RoomTubeTab({ api, roomApi, roomName, t, language, visible, pages, onOpen, onBack, onPlay }: Props) {
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [seen, setSeen] = useState(visible);
  if (visible && !seen) setSeen(true);
  const sources = useRef(new Map<string, ImageSourcePropType>());
  const source = useCallback((url: string | null | undefined): ImageSourcePropType | null => {
    if (!url) return null;
    let cached = sources.current.get(url);
    if (!cached) { cached = api.thumbnailSource(url) as ImageSourcePropType; sources.current.set(url, cached); }
    return cached;
  }, [api]);

  const channels = useLoad(useCallback(() => api.channels().then((result) => result.channels), [api]), seen);
  const inProgress = useLoad(useCallback(() => api.inProgress().then((result) => result.videos.filter(roomPlayable).slice(0, 8)), [api]), seen);
  const recent = useLoad(useCallback(() => api.feed({ page: 0 }).then((result) => result.videos.filter(roomPlayable).slice(0, 16)), [api]), seen);
  const history = useLoad(useCallback(() => roomName ? roomApi.history(roomName, "video") : Promise.resolve([]), [roomApi, roomName]), seen && Boolean(roomName));
  const results = useLoad(useCallback(() => api.searchYoutube(query), [api, query]), Boolean(query));

  const playVideo = useCallback((video: Video) => onPlay({ kind: "video", videoId: video.video_id, title: video.title, channel: video.channel_title }), [onPlay]);
  const followed = roomFollowedChannels(channels.data ?? []);
  const openChannel = (channel: Channel) => onOpen({ kind: "channel", id: channel.channel_id, name: roomChannelName(channel), followed: channel.followed !== 0 });

  const top = pages.at(-1) ?? null;
  if (top) return <View style={styles.screen}>
    <View style={styles.pageBar}>
      <Pressable hitSlop={10} accessibilityRole="button" accessibilityLabel={t("back")} onPress={onBack} style={styles.back}><Text style={styles.backGlyph}>‹</Text></Pressable>
      <Text numberOfLines={1} style={styles.pageTitle}>{top.kind === "channel" ? top.name : top.title}</Text>
    </View>
    {top.kind === "channel" ? <ChannelPage key={top.id} api={api} page={top} roomName={roomName} t={t} language={language} source={source} onPlay={onPlay} onPlayVideo={playVideo} />
      : <PlaylistPage key={top.id} api={api} page={top} roomName={roomName} t={t} language={language} source={source} onPlay={onPlay} onPlayVideo={playVideo} />}
  </View>;

  const rows: Row[] = [];
  if (query) {
    const matched = matchingChannels(followed, query).slice(0, 6);
    if (matched.length) {
      rows.push({ kind: "heading", key: "channels", title: t("roomChannelResults") });
      matched.forEach((channel) => rows.push({ kind: "channel", key: `channel:${channel.channel_id}`, channel }));
    }
    rows.push({ kind: "heading", key: "results", title: fillRoom(t("roomVideoResults"), { query }) });
    if (results.failed) rows.push({ kind: "note", key: "failed", text: t("roomVideoSearchFailed"), onRetry: results.retry });
    else if (!results.data) rows.push({ kind: "loading", key: "loading" });
    else {
      const videos = results.data.videos.filter(roomPlayable).slice(0, 20);
      if (!videos.length) rows.push({ kind: "note", key: "none", text: t("roomVideoNoResults") });
      videos.forEach((video) => rows.push({ kind: "video", key: `result:${video.video_id}`, video }));
      if (results.data.playlists.length) {
        rows.push({ kind: "heading", key: "playlists", title: t("searchPlaylists") });
        results.data.playlists.slice(0, 6).forEach((playlist) => rows.push({ kind: "playlist", key: `playlist:${playlist.playlistId}`, playlist }));
      }
    }
  } else {
    if (inProgress.data?.length) {
      rows.push({ kind: "heading", key: "continue", title: t("roomVideosContinue") });
      inProgress.data.forEach((video) => rows.push({ kind: "video", key: `continue:${video.video_id}`, video }));
    }
    // Hoban Tube has no queue to show; what this room's Echo played lately stands in for one.
    if (history.data?.length) {
      rows.push({ kind: "heading", key: "here", title: fillRoom(t("roomRecentHere"), { room: roomName }) });
      history.data.slice(0, RECENT_HERE).forEach((item) => rows.push({ kind: "video", key: `here:${item.itemId}`, art: roomApi.artSource(item.art) as ImageSourcePropType | null,
        video: { video_id: item.itemId, title: item.title, channel_title: item.artist ?? "", thumbnail: "", duration: null, live_status: "none" } as Video }));
    }
    if (followed.length) {
      rows.push({ kind: "heading", key: "channels", title: t("roomVideosChannels") });
      followed.slice(0, CHANNELS_HERE).forEach((channel) => rows.push({ kind: "channel", key: `channel:${channel.channel_id}`, channel }));
    }
    if (recent.data?.length) {
      rows.push({ kind: "heading", key: "recent", title: t("roomVideosRecent") });
      recent.data.forEach((video) => rows.push({ kind: "video", key: `recent:${video.video_id}`, video }));
    }
    if (channels.failed && inProgress.failed && recent.failed) rows.push({ kind: "note", key: "failed", text: t("roomChannelLoadFailed"),
      onRetry: () => { channels.retry(); inProgress.retry(); recent.retry(); } });
    else if (inProgress.data?.length === 0 && recent.data?.length === 0 && channels.data && !followed.length) rows.push({ kind: "note", key: "empty", text: t("roomVideosEmpty") });
    else if (!channels.data && !inProgress.data && !recent.data) rows.push({ kind: "loading", key: "loading" });
  }

  const search = () => setQuery(text.trim());
  return <View style={styles.screen}>
    <View style={styles.field}>
      <SidebarIcon name="search" color={phoneColors.textMuted} size={20} />
      <TextInput value={text} onChangeText={setText} onSubmitEditing={search} returnKeyType="search" placeholder={t("roomVideoSearchPlaceholder")}
        placeholderTextColor={phoneColors.textMuted} style={styles.input} autoCorrect={false} accessibilityLabel={t("roomVideoSearchPlaceholder")} />
      {text || query ? <Pressable hitSlop={10} accessibilityRole="button" accessibilityLabel={t("searchClear")} onPress={() => { setText(""); setQuery(""); }}>
        <Text style={styles.clear}>×</Text>
      </Pressable> : null}
    </View>
    <TubeRows rows={rows} header={<Text style={styles.hint}>{t("roomVideosHint")}</Text>} t={t} language={language} source={source}
      onPlayVideo={playVideo} onOpenChannel={openChannel} onOpenPlaylist={(playlist) => onOpen({ kind: "playlist", id: playlist.playlistId, title: playlist.title })} />
  </View>;
}

function TubeRows({ rows, header, t, language, source, onPlayVideo, onOpenChannel, onOpenPlaylist }: {
  rows: Row[]; header?: React.ReactElement; t: Translate; language: Language; source: (url: string | null | undefined) => ImageSourcePropType | null;
  onPlayVideo: (video: Video) => void; onOpenChannel?: (channel: Channel) => void; onOpenPlaylist?: (playlist: YoutubeSearchPlaylist) => void;
}) {
  return <FlatList data={rows} keyExtractor={(row) => row.key} keyboardShouldPersistTaps="handled" ListHeaderComponent={header}
    contentContainerStyle={styles.list} initialNumToRender={6} windowSize={7}
    renderItem={({ item }) => item.kind === "heading" ? <View style={styles.headingBox}>
        <Text accessibilityRole="header" style={styles.heading}>{item.title}</Text>
        {item.hint ? <Text style={styles.hint}>{item.hint}</Text> : null}
      </View>
      : item.kind === "note" ? <View style={styles.noteRow}>
        <Text style={styles.note}>{item.text}</Text>
        {item.onRetry ? <PhoneChip label={t("musicRetry")} onPress={item.onRetry} /> : null}
      </View>
      : item.kind === "loading" ? <ActivityIndicator style={styles.loading} color={phoneColors.textMuted} />
      : item.kind === "actions" ? <View style={styles.actions}>{item.actions.map((action) => <PhoneChip key={action.label} {...action} />)}</View>
      : item.kind === "channel" ? <PhoneListRow title={roomChannelName(item.channel)} onPress={onOpenChannel ? () => onOpenChannel(item.channel) : undefined}
        icon={source(item.channel.thumbnail) ? <Image source={source(item.channel.thumbnail)!} style={styles.avatar} /> : undefined} />
      : item.kind === "playlist" ? <PhonePlaylistRow title={item.playlist.title} channelTitle={item.playlist.channelTitle} count={item.playlist.videoCount}
        thumbnail={source(item.playlist.thumbnail)} onPress={() => onOpenPlaylist?.(item.playlist)} />
      : <PhoneVideoCard compact video={item.video} language={language} t={t} onPress={onPlayVideo}
        thumbnail={item.art ?? source(item.video.thumbnail) ?? {}} channelAvatar={null} />} />;
}

type PageProps<P> = {
  api: YtZeroApi; page: P; roomName: string; t: Translate; language: Language;
  source: (url: string | null | undefined) => ImageSourcePropType | null;
  onPlay: (request: RoomVideoRequest) => void; onPlayVideo: (video: Video) => void;
};

/**
 * A channel's videos, newest first, all of them rather than only the unwatched
 * ones, a page at a time. A followed channel can also be asked of the Echo by
 * name, for its latest video or a shuffle.
 */
function ChannelPage({ api, page, roomName, t, language, source, onPlay, onPlayVideo }: PageProps<Extract<RoomTubePage, { kind: "channel" }>>) {
  const [loaded, setLoaded] = useState<{ videos: Video[]; pages: number; end: boolean; loading: boolean; failed: boolean }>({ videos: [], pages: 0, end: false, loading: true, failed: false });
  const more = useCallback(() => {
    setLoaded((state) => ({ ...state, loading: true, failed: false }));
    const next = loaded.pages;
    api.feed({ page: next, channel: page.id, status: "all" }).then(
      (result) => setLoaded((state) => ({ videos: [...state.videos, ...result.videos], pages: next + 1, end: result.videos.length < result.limit, loading: false, failed: false })),
      () => setLoaded((state) => ({ ...state, loading: false, failed: true })));
  }, [api, loaded.pages, page.id]);
  const started = useRef(false);
  useEffect(() => { if (!started.current) { started.current = true; more(); } }, [more]);
  const seenIds = new Set<string>();
  const videos = loaded.videos.filter((video) => roomPlayable(video) && !seenIds.has(video.video_id) && Boolean(seenIds.add(video.video_id)));
  const rows: Row[] = [];
  if (page.followed) rows.push({ kind: "actions", key: "actions", actions: [
    { label: t("roomVideoLatest"), primary: true, onPress: () => onPlay({ kind: "latest", channelId: page.id }) },
    { label: t("roomVideoShuffle"), onPress: () => onPlay({ kind: "shuffle", channelId: page.id }) },
  ] });
  rows.push({ kind: "heading", key: "videos", title: t("roomChannelVideos"), hint: fillRoom(t("roomChannelVideosHint"), { room: roomName }) });
  videos.forEach((video) => rows.push({ kind: "video", key: video.video_id, video }));
  if (loaded.failed) rows.push({ kind: "note", key: "failed", text: t("roomChannelLoadFailed"), onRetry: more });
  else if (loaded.loading) rows.push({ kind: "loading", key: "loading" });
  else if (!videos.length && loaded.end) rows.push({ kind: "note", key: "none", text: t("roomChannelNoVideos") });
  // A page can come back with nothing the Echo can play; More stays until a short page says there's no more.
  if (!loaded.loading && !loaded.failed && !loaded.end) rows.push({ kind: "actions", key: "more", actions: [{ label: t("roomChannelMore"), onPress: more }] });
  return <TubeRows rows={rows} t={t} language={language} source={source} onPlayVideo={onPlayVideo} />;
}

/** A YouTube playlist from a search: play it all in the room, or one of its videos. */
function PlaylistPage({ api, page, roomName, t, language, source, onPlay, onPlayVideo }: PageProps<Extract<RoomTubePage, { kind: "playlist" }>>) {
  const videos = useLoad(useCallback(() => api.channelPlaylistVideos(page.id).then((result) => result.videos.filter(roomPlayable)), [api, page.id]));
  const rows: Row[] = [];
  if (videos.failed) rows.push({ kind: "note", key: "failed", text: t("roomPlaylistFailed"), onRetry: videos.retry });
  else if (!videos.data) rows.push({ kind: "loading", key: "loading" });
  else if (!videos.data.length) rows.push({ kind: "note", key: "none", text: t("roomPlaylistEmpty") });
  else {
    rows.push({ kind: "actions", key: "actions", actions: [{ label: fillRoom(t("roomPlayIn"), { room: roomName }), primary: true, onPress: () => onPlay({ kind: "playlist", playlistId: page.id }) }] });
    videos.data.forEach((video) => rows.push({ kind: "video", key: video.video_id, video }));
  }
  return <TubeRows rows={rows} t={t} language={language} source={source} onPlayVideo={onPlayVideo} />;
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  field: { flexDirection: "row", alignItems: "center", gap: 10, marginHorizontal: 16, marginBottom: 6, paddingHorizontal: 14, height: 44, borderRadius: 22, backgroundColor: phoneColors.surfaceRaised },
  input: { flex: 1, ...phoneType.body, color: phoneColors.text, paddingVertical: 0 },
  clear: { color: phoneColors.textMuted, fontSize: 24, lineHeight: 26 },
  list: { paddingBottom: 24 },
  headingBox: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 8, gap: 2 },
  heading: { ...phoneType.section, color: phoneColors.text },
  hint: { ...phoneType.caption, color: phoneColors.textMuted, paddingHorizontal: 16 },
  noteRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  note: { flex: 1, ...phoneType.body, color: phoneColors.textMuted },
  loading: { paddingVertical: 20 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 16, paddingVertical: 8 },
  avatar: { width: 26, height: 26, borderRadius: 13 },
  pageBar: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingBottom: 4 },
  back: { width: 28, alignItems: "flex-start" },
  backGlyph: { color: phoneColors.text, fontSize: 34, lineHeight: 36, marginTop: -4 },
  pageTitle: { flex: 1, ...phoneType.title, color: phoneColors.text },
});
