import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BackHandler, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { YtZeroApi } from "../api";
import { TvEmptyState } from "../components/TvEmptyState";
import { loadRoom, saveRoom } from "../devicePreferences";
import { deviceStore } from "../deviceStore";
import type { Translate } from "../i18n";
import { SidebarIcon } from "../components/SidebarIcon";
import { MusicApi } from "../music/musicApi";
import { MusicIcon } from "../music/MusicIcon";
import type { MusicAppPage } from "../music/MusicPlaylistScreens";
import { PhoneChoiceSheet } from "../phone/PhoneChoiceSheet";
import { PhoneAccountSheet, PhoneProfileAvatar, type PhoneModeSwitch, type PhoneProfiles } from "../phone/PhoneAccountSheet";
import { PhoneSettingsScreen, type PhoneSettings } from "../phone/PhoneSettingsScreen";
import { phoneColors, phoneMetrics, phoneType } from "../phone/phoneTheme";
import type { Language } from "../types";
import { findRoom, roomDisplay } from "../../../../shared/room/roomState";
import { timerName, timerWhere } from "../../../../shared/room/timerDisplay";
import { ROOM_REMOTE_HEADER, RoomApi, type RoomQueueRequest, type RoomQueueSongs, type RoomTimer, type RoomVideoRequest } from "./roomApi";
import { RoomBooksTab, type RoomBooksPage } from "./RoomBooksTab";
import { RoomIcon } from "./RoomIcon";
import { useLoad } from "./RoomLibraryParts";
import { RoomPlexTab, type RoomPlexPage } from "./RoomPlexTab";
import type { RoomLyricsSources } from "./roomLyrics";
import { RoomMusicTab, type RoomMusicSection } from "./RoomMusicTab";
import { roomMusicStarter } from "./roomMusicStarter";
import type { RoomTubePage } from "./roomTube";
import { RoomTubeTab } from "./RoomTubeTab";
import { fillRoom } from "./roomMessages";
import { RoomNowPlaying } from "./RoomNowPlaying";
import { RoomQueue } from "./RoomQueue";
import { RoomVideoQueue } from "./RoomVideoQueue";
import { useRoomReplace } from "./RoomReplaceSheet";
import { RoomTimerChip, RoomTimersScreen } from "./RoomTimers";
import { newlyRinging } from "./timerAlerts";
import { useNow, useRoomTimers, useRooms, useSkillNames } from "./useRoomState";

type Tab = "now" | "music" | "tube" | "books" | "plex" | "timers";

type Props = {
  api: YtZeroApi; instanceUrl: string; accessToken: string | undefined; t: Translate; language: Language; profiles: PhoneProfiles;
  settings: PhoneSettings;
  /** The avatar menu's rows for the other modes. */
  modeSwitch: PhoneModeSwitch;
};

/**
 * Timers that have just started ringing, while room mode is open: a banner
 * until dismissed or until the timer stops ringing. Only while the app is in
 * front; nothing alerts once it is closed.
 */
function useTimerAlerts(timers: RoomTimer[]) {
  const now = useNow(1000, timers.length > 0);
  const seen = useRef<Set<string>>(new Set());
  const [alerts, setAlerts] = useState<RoomTimer[]>([]);
  useEffect(() => {
    const { ringing, fresh } = newlyRinging(seen.current, timers, now);
    seen.current = ringing;
    setAlerts((shown) => {
      const still = shown.filter((timer) => ringing.has(timer.id));
      const next = [...still, ...fresh.filter((timer) => !still.some((item) => item.id === timer.id))];
      return next.length === shown.length && next.every((timer, index) => timer.id === shown[index]?.id) ? shown : next;
    });
  }, [now, timers]);
  return { alerts, dismiss: (id: string) => setAlerts((shown) => shown.filter((timer) => timer.id !== id)) };
}

/** How long a notice such as "Playing next" stays up. */
const NOTICE_MS = 4000;

/**
 * Room mode: a remote for the Alexa rooms, like the web room page on a wall
 * tablet. Every request runs as the Alexa profile (see RoomApi), so any adult
 * profile can control the rooms. The room bar picks the room; the tabs are its
 * now playing, the Alexa profile's music and videos to play there, and the
 * house's timers.
 */
export function RoomApp({ api, instanceUrl, accessToken, t, language, profiles, settings, modeSwitch }: Props) {
  const roomApi = useMemo(() => new RoomApi(instanceUrl, accessToken), [accessToken, instanceUrl]);
  // The room header makes the music screens read the Alexa profile's music, not this profile's.
  const musicApi = useMemo(() => new MusicApi(instanceUrl, accessToken, { [ROOM_REMOTE_HEADER]: "1" }), [accessToken, instanceUrl]);
  const tubeApi = useMemo(() => new YtZeroApi(instanceUrl, accessToken, { [ROOM_REMOTE_HEADER]: "1" }), [accessToken, instanceUrl]);
  const { snapshot, offline, forbidden, controls, command } = useRooms(roomApi);
  const { timers, off: timersOff } = useRoomTimers(roomApi);
  const names = useSkillNames(roomApi);
  const { alerts, dismiss } = useTimerAlerts(timers);
  const [chosen, setChosen] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("now");
  const [picking, setPicking] = useState(false);
  const [account, setAccount] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [musicSection, setMusicSection] = useState<RoomMusicSection>("home");
  const [musicPages, setMusicPages] = useState<MusicAppPage[]>([]);
  const openMusicPage = useCallback((page: MusicAppPage) => setMusicPages((open) => [...open.slice(-9), page]), []);
  const closeMusicPage = useCallback(() => setMusicPages((open) => open.slice(0, -1)), []);
  const [tubePages, setTubePages] = useState<RoomTubePage[]>([]);
  const openTubePage = useCallback((page: RoomTubePage) => setTubePages((open) => [...open.slice(-9), page]), []);
  const closeTubePage = useCallback(() => setTubePages((open) => open.slice(0, -1)), []);
  const [bookPages, setBookPages] = useState<RoomBooksPage[]>([]);
  const openBookPage = useCallback((page: RoomBooksPage) => setBookPages((open) => [...open.slice(-9), page]), []);
  const closeBookPage = useCallback(() => setBookPages((open) => open.slice(0, -1)), []);
  const [plexPages, setPlexPages] = useState<RoomPlexPage[]>([]);
  const openPlexPage = useCallback((page: RoomPlexPage) => setPlexPages((open) => [...open.slice(-9), page]), []);
  const closePlexPage = useCallback(() => setPlexPages((open) => open.slice(0, -1)), []);
  // Books and Plex get a tab when the server has them set up; one that can't say yet still gets it, to show why.
  const booksStatus = useLoad(useCallback(() => roomApi.booksStatus(), [roomApi]));
  const plexStatus = useLoad(useCallback(() => roomApi.plexStatus(), [roomApi]));
  const booksOn = booksStatus.data?.enabled === true || booksStatus.failed;
  const plexOn = plexStatus.data?.enabled === true || plexStatus.failed;

  useEffect(() => {
    let live = true;
    void loadRoom(deviceStore).then((room) => { if (live && room) setChosen((current) => current ?? room); }, () => {});
    return () => { live = false; };
  }, []);

  const rooms = snapshot?.rooms.rooms ?? [];
  // The remembered room, while it still exists; else a room that is playing, else the first.
  const room = (chosen ? findRoom(snapshot?.rooms ?? null, chosen) : null)
    ?? rooms.find((item) => item.current?.state === "playing" || item.pending) ?? rooms[0] ?? null;
  const roomName = room?.room ?? "";
  const display = roomDisplay(room);
  const control = controls[roomName.toLowerCase()] ?? null;
  const choose = (next: string) => {
    setChosen(next);
    setPicking(false);
    void saveRoom(deviceStore, next).catch(() => {});
  };

  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (picking) { setPicking(false); return true; }
      if (account) { setAccount(false); return true; }
      if (settingsOpen) { setSettingsOpen(false); return true; }
      if (tab === "music" && musicPages.length) { closeMusicPage(); return true; }
      if (tab === "tube" && tubePages.length) { closeTubePage(); return true; }
      if (tab === "books" && bookPages.length) { closeBookPage(); return true; }
      if (tab === "plex" && plexPages.length) { closePlexPage(); return true; }
      if (tab !== "now") { setTab("now"); return true; }
      return false;
    });
    return () => subscription.remove();
  }, [account, bookPages.length, closeBookPage, closeMusicPage, closePlexPage, closeTubePage, musicPages.length, picking, plexPages.length, settingsOpen, tab, tubePages.length]);

  const playSongs = (songs: { videoId: string; title: string }[], from: number, title: string) => {
    const tapped = songs[from];
    if (!roomName || !tapped) return;
    const ids = songs.slice(from).map((song) => song.videoId);
    ask({
      title: tapped.title,
      play: () => void command(roomName, "play", () => roomApi.playSongs(roomName, title, ids)),
      queue: (placement) => insertSongs(roomName, { title: tapped.title, videoIds: [tapped.videoId], placement }),
    });
  };

  // What the Music tab starts goes to the room shown, and Now playing opens to show it starting.
  const roomRef = useRef(roomName);
  roomRef.current = roomName;
  const commandRef = useRef(command);
  commandRef.current = command;
  // "Playing next" and the like, at the foot of the screen for a moment.
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);
  const [videosQueued, setVideosQueued] = useState(0);
  const { ask, sheet: replaceSheet } = useRoomReplace(room, t);
  // Not a pending command: an insert changes nothing on screen until its song comes up.
  const insertSongs = useCallback((target: string, songs: RoomQueueSongs) => {
    roomApi.queueSongs(target, songs).then((answer) => {
      if (answer.error) setNotice(fillRoom(t("roomCommandFailed"), { room: target, error: answer.error }));
      else if (answer.inserted) setNotice(songs.placement === "next" ? t("musicQueuedNext") : t("musicQueuedLast"));
      // Nothing was playing, so they started.
      else setTab("now");
    }, (error: unknown) => setNotice(fillRoom(t("roomCommandFailed"), { room: target, error: error instanceof Error ? error.message : String(error) })));
  }, [roomApi, t]);
  const starter = useMemo(() => roomMusicStarter({
    api: musicApi,
    titles: { mix: t("musicYourMix"), liked: t("musicLikedSongs") },
    play: (request: RoomQueueRequest, songs) => {
      const target = roomRef.current;
      if (!target) return;
      ask({
        title: songs ? songs.title : request.title,
        play: () => {
          setTab("now");
          void commandRef.current(target, "play", () => roomApi.playQueue(target, request));
        },
        ...(songs ? { queue: (placement: "next" | "last") => {
          songs.load().then((videoIds) => {
            if (videoIds.length) insertSongs(target, { title: songs.title, videoIds, placement });
            else setNotice(t("musicLoadFailed"));
          }, () => setNotice(t("musicLoadFailed")));
        } } : {}),
      });
    },
    enqueue: (songs, fromMenu) => {
      const target = roomRef.current;
      if (!target) return;
      if (fromMenu) { insertSongs(target, songs); return; }
      ask({
        title: songs.title, queueing: songs.placement, queue: (placement) => insertSongs(target, { ...songs, placement }),
        play: () => {
          setTab("now");
          void commandRef.current(target, "play", () => roomApi.playQueue(target, { title: songs.title, videoIds: songs.videoIds }));
        },
      });
    },
  }), [ask, insertSongs, musicApi, roomApi, t]);
  const playVideo = useCallback((request: RoomVideoRequest, title?: string) => {
    const target = roomRef.current;
    if (!target) return;
    ask({
      title: title ?? (request.kind === "video" ? request.title : null), queues: "video",
      play: () => {
        setTab("now");
        void commandRef.current(target, "play", () => roomApi.playVideo(target, request));
      },
      // A channel's latest or shuffle can't wait in the queue: it is chosen as it starts.
      ...(request.kind === "video" || request.kind === "playlist" ? { queue: (placement: "next" | "last") => {
        roomApi.queueVideo(target, request, placement).then((answer) => {
          setVideosQueued((count) => count + 1);
          if (answer.inserted) setNotice(placement === "next" ? t("musicQueuedNext") : t("musicQueuedLast"));
          else setTab("now");
        }, (error: unknown) => setNotice(fillRoom(t("roomCommandFailed"), { room: target, error: error instanceof Error ? error.message : String(error) })));
      } } : {}),
    });
  }, [ask, roomApi, t]);
  // The lyrics view's lines: lyrics and subtitles are the same for every profile; a book's text is the Alexa profile's.
  const lyricsSources = useMemo<RoomLyricsSources>(() => ({
    trackLyrics: (videoId) => musicApi.lyrics(videoId),
    songLyrics: (song) => musicApi.songLyrics(song),
    subtitles: (videoId) => tubeApi.videoSubtitles(videoId),
    subtitleText: (url) => tubeApi.subtitleText(url),
    readAlong: (bookId) => roomApi.readAlong(bookId),
  }), [musicApi, roomApi, tubeApi]);
  // A book or a title starts by the server noting it for the room; an answer with `error` didn't reach the Echo.
  const playBook = useCallback((book: { id: string; title: string }, chapter?: number) => {
    const target = roomRef.current;
    if (!target) return;
    ask({ title: book.title, play: () => {
      setTab("now");
      void commandRef.current(target, "play", async () => {
        const answer = await roomApi.playBook(target, { bookId: book.id, ...(chapter === undefined ? {} : { chapter }) });
        if (answer.error) throw new Error(answer.error);
      });
    } });
  }, [ask, roomApi]);
  const playPlex = useCallback((item: { id: string; title: string }, startSeconds?: number) => {
    const target = roomRef.current;
    if (!target) return;
    ask({ title: item.title, play: () => {
      setTab("now");
      void commandRef.current(target, "play", async () => {
        const answer = await roomApi.playPlex(target, { itemId: item.id, ...(startSeconds === undefined ? {} : { startSeconds }) });
        if (answer.error) throw new Error(answer.error);
      });
    } });
  }, [ask, roomApi]);
  const page = useRef<ScrollView>(null);
  const [musicSeen, setMusicSeen] = useState(false);
  if (tab === "music" && !musicSeen) setMusicSeen(true);
  const [tubeSeen, setTubeSeen] = useState(false);
  if (tab === "tube" && !tubeSeen) setTubeSeen(true);
  const [booksSeen, setBooksSeen] = useState(false);
  if (tab === "books" && !booksSeen) setBooksSeen(true);
  const [plexSeen, setPlexSeen] = useState(false);
  if (tab === "plex" && !plexSeen) setPlexSeen(true);
  const playingId = room?.current?.origin === "music" ? room.current.videoId ?? null : null;

  const body = forbidden ? <TvEmptyState compact title={t("roomNotAllowed")} />
    : snapshot && !rooms.length ? <TvEmptyState compact title={t("roomNoRooms")} description={t("roomNoRoomsHint")} />
    : tab === "music" || tab === "tube" || tab === "books" || tab === "plex" ? null
    : tab === "timers" ? <RoomTimersScreen timers={timers} off={timersOff} roomName={roomName} t={t} language={language} />
    : <ScrollView ref={page} contentContainerStyle={styles.scroll}>
      {snapshot && room ? <>
        <RoomNowPlaying api={roomApi} roomName={roomName} room={room} display={display} control={control} receivedAt={snapshot.receivedAt} names={names} onCommand={command}
          lyricsSources={lyricsSources} locale={language} onLyricsOpen={() => page.current?.scrollTo({ y: 0, animated: true })} t={t} />
        {room.current?.origin === "video" ? <RoomVideoQueue key={`videos:${roomName}`} api={roomApi} roomName={roomName} changed={videosQueued} t={t}
          playingKey={`${room.current.title ?? ""}|${room.current.state}`} onFailed={(error) => setNotice(fillRoom(t("roomCommandFailed"), { room: roomName, error }))} /> : null}
        <RoomQueue key={roomName} api={roomApi} roomName={roomName} current={room.current} t={t} onPlaySongs={playSongs} />
      </> : null}
    </ScrollView>;

  const tabs: { key: Tab; label: string; icon: React.ReactNode }[] = [
    { key: "now", label: t("roomNowPlaying"), icon: <RoomIcon name="speaker" color={tab === "now" ? phoneColors.text : phoneColors.textMuted} size={24} /> },
    { key: "music", label: t("roomTabMusic"), icon: <MusicIcon name="note" color={tab === "music" ? phoneColors.text : phoneColors.textMuted} size={24} /> },
    { key: "tube", label: t("roomTabTube"), icon: <SidebarIcon name="subscriptions" color={tab === "tube" ? phoneColors.text : phoneColors.textMuted} size={24} /> },
    ...(booksOn ? [{ key: "books" as const, label: t("roomTabBooks"), icon: <RoomIcon name="book" color={tab === "books" ? phoneColors.text : phoneColors.textMuted} size={24} /> }] : []),
    ...(plexOn ? [{ key: "plex" as const, label: t("roomTabPlex"), icon: <RoomIcon name="film" color={tab === "plex" ? phoneColors.text : phoneColors.textMuted} size={24} /> }] : []),
    { key: "timers", label: t("roomTimersTitle"), icon: <RoomIcon name="timer" color={tab === "timers" ? phoneColors.text : phoneColors.textMuted} size={24} /> },
  ];

  return <View style={styles.screen}>
    <View style={styles.topBar}>
      {settingsOpen ? <Pressable hitSlop={10} accessibilityRole="button" accessibilityLabel={t("back")} onPress={() => setSettingsOpen(false)} style={styles.back}>
        <Text style={styles.backGlyph}>‹</Text>
      </Pressable> : <RoomIcon name="speaker" color={phoneColors.accent} size={24} />}
      {settingsOpen ? <Text numberOfLines={1} style={styles.title}>{t("navSettings")}</Text>
        : <Pressable accessibilityRole="button" accessibilityLabel={`${t("roomSwitcher")}: ${roomName}`} disabled={rooms.length < 2} onPress={() => setPicking(true)} style={styles.roomButton}>
          <Text numberOfLines={1} style={styles.title}>{roomName || " "}</Text>
          {rooms.length > 1 ? <RoomIcon name="chevronDown" color={phoneColors.text} size={22} /> : null}
        </Pressable>}
      {offline ? <Text style={styles.offline}>{t("roomOffline")}</Text> : null}
      {!settingsOpen ? <RoomTimerChip timers={timers} roomName={roomName} t={t} language={language} onPress={() => setTab("timers")} /> : null}
      <Pressable hitSlop={8} accessibilityRole="button" accessibilityLabel={`${t("account")}: ${profiles.active.name}`} onPress={() => setAccount(true)}
        style={[styles.avatar, profiles.incognito && styles.incognitoRing]}>
        <PhoneProfileAvatar api={api} profile={profiles.active} size={30} />
      </Pressable>
    </View>
    {alerts.map((timer) => {
      const where = timerWhere(timer);
      const name = timerName(timer, t("roomTimerUnnamed"));
      return <View key={timer.id} accessibilityRole="alert" style={styles.alert}>
        <RoomIcon name="timer" color={phoneColors.text} size={22} />
        <Text style={styles.alertText}>{where ? fillRoom(t("roomTimerAlert"), { name, room: where }) : fillRoom(t("roomTimerAlertUnplaced"), { name })}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={t("roomDismiss")} hitSlop={8} onPress={() => dismiss(timer.id)} style={styles.alertClose}>
          <MusicIcon name="remove" color={phoneColors.text} size={20} />
        </Pressable>
      </View>;
    })}
    <View style={styles.body}>
      {body}
      {/* Mounted once opened and kept, so a page or search is still there after a look at Now playing. */}
      {!forbidden && musicSeen ? <View style={[styles.layer, tab !== "music" && styles.gone]}>
        <RoomMusicTab api={musicApi} starter={starter} t={t} language={language} visible={tab === "music" && !settingsOpen} playingId={playingId}
          section={musicSection} pages={musicPages} onSection={setMusicSection} onOpen={openMusicPage} onBack={closeMusicPage} />
      </View> : null}
      {!forbidden && tubeSeen ? <View style={[styles.layer, tab !== "tube" && styles.gone]}>
        <RoomTubeTab api={tubeApi} roomApi={roomApi} roomName={roomName} t={t} language={language} visible={tab === "tube" && !settingsOpen}
          pages={tubePages} onOpen={openTubePage} onBack={closeTubePage} onPlay={playVideo} />
      </View> : null}
      {!forbidden && booksSeen ? <View style={[styles.layer, tab !== "books" && styles.gone]}>
        <RoomBooksTab api={roomApi} roomName={roomName} t={t} visible={tab === "books" && !settingsOpen} current={room?.current ?? null}
          pages={bookPages} onOpen={openBookPage} onBack={closeBookPage} onPlay={playBook} />
      </View> : null}
      {!forbidden && plexSeen ? <View style={[styles.layer, tab !== "plex" && styles.gone]}>
        <RoomPlexTab api={roomApi} roomName={roomName} t={t} visible={tab === "plex" && !settingsOpen} current={room?.current ?? null}
          libraries={plexStatus.data?.libraries ?? []} pages={plexPages} onOpen={openPlexPage} onBack={closePlexPage} onPlay={playPlex} />
      </View> : null}
      {settingsOpen ? <View style={[styles.layer, styles.settings]}><PhoneSettingsScreen api={api} settings={settings} t={t} /></View> : null}
      {notice ? <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text> : null}
    </View>
    <View style={styles.tabBar}>
      {tabs.map((item) => {
        const selected = tab === item.key;
        return <Pressable key={item.key} accessibilityRole="tab" accessibilityState={{ selected }} accessibilityLabel={item.label}
          onPress={() => { setSettingsOpen(false); setTab(item.key); }} style={styles.tab}>
          {item.icon}
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.tabLabel, { color: selected ? phoneColors.text : phoneColors.textMuted }]}>{item.label}</Text>
        </Pressable>;
      })}
    </View>
    {replaceSheet}
    {picking ? <PhoneChoiceSheet<string> title={t("roomPickRoom")} t={t} value={roomName}
      options={rooms.map((item) => ({ value: item.room, label: item.room, detail: item.current?.state === "playing" || item.pending ? t("roomPlayingShort") : undefined }))}
      onSelect={choose} onClose={() => setPicking(false)} /> : null}
    {account ? <PhoneAccountSheet api={api} profiles={profiles} t={t} onClose={() => setAccount(false)} modeSwitch={modeSwitch}
      onSettings={() => { setAccount(false); setSettingsOpen(true); }} /> : null}
  </View>;
}

const styles = StyleSheet.create({
  screen: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: phoneColors.background },
  topBar: { height: phoneMetrics.topBar, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: phoneMetrics.gutter },
  roomButton: { flex: 1, flexDirection: "row", alignItems: "center", gap: 4, minWidth: 0 },
  title: { flexShrink: 1, ...phoneType.heading, color: phoneColors.text },
  back: { width: 28, alignItems: "flex-start" },
  backGlyph: { color: phoneColors.text, fontSize: 34, lineHeight: 36, marginTop: -4 },
  offline: { ...phoneType.caption, color: phoneColors.danger },
  avatar: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: "transparent" },
  incognitoRing: { borderColor: phoneColors.textMuted, borderStyle: "dashed" },
  alert: { flexDirection: "row", alignItems: "center", gap: 10, marginHorizontal: 12, marginBottom: 8, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12, backgroundColor: phoneColors.danger },
  alertText: { flex: 1, ...phoneType.title, color: phoneColors.text },
  alertClose: { width: 28, height: 28, alignItems: "center", justifyContent: "center" },
  body: { flex: 1 },
  notice: { ...phoneType.body, position: "absolute", right: 0, bottom: 0, left: 0, color: phoneColors.text, backgroundColor: phoneColors.surfaceRaised,
    textAlign: "center", paddingVertical: 10, paddingHorizontal: 16 },
  scroll: { paddingBottom: 24 },
  layer: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
  gone: { display: "none" },
  settings: { backgroundColor: phoneColors.background },
  tabBar: { height: phoneMetrics.tabBar, flexDirection: "row", borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: phoneColors.divider, backgroundColor: phoneColors.background },
  tab: { flex: 1, alignItems: "center", justifyContent: "center", gap: 2 },
  tabLabel: { ...phoneType.caption, fontSize: 11 },
});
