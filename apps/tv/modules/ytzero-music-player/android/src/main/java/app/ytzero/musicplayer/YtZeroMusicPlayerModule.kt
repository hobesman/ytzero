package app.ytzero.musicplayer

import android.content.ComponentName
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import com.google.common.util.concurrent.ListenableFuture
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

class MusicTrackRecord : Record {
  @Field var videoId: String = ""
  @Field var url: String = ""
  @Field var title: String = ""
  @Field var artist: String = ""
  @Field var album: String? = null
  @Field var artwork: String? = null
  /** dB above YouTube's loudness target, when the server knows it. */
  @Field var loudnessDb: Double? = null
}

/**
 * JS control of the music player: a queue of songs that ExoPlayer plays back
 * to back, buffering the next one before the current one ends.
 *
 * Events report each song's end with how far it got, so JS can record plays:
 * `onTrackChange` (reason "auto" when a song finished, "seek" when skipped,
 * "playlist" when the queue was replaced), `onStateChange` and `onError`.
 */
class YtZeroMusicPlayerModule : Module() {
  private val main = Handler(Looper.getMainLooper())
  private var controller: ListenableFuture<MediaController>? = null
  private var listening: ExoPlayer? = null
  // The song playing and the furthest known position in it, for the report when it ends.
  private var currentId: String? = null
  private var currentPositionMs = 0L
  private var currentDurationMs = 0L
  private var consecutiveErrors = 0
  // Sleep timer: JS timers stop in the background, so the player checks it here.
  private var sleepDeadline = 0L
  private var sleepAtEndOfSong = false
  // Non-music parts (talking intros and outros) to jump over, by video id, in milliseconds.
  private val skips = HashMap<String, List<LongRange>>()
  // Set while jumping over an outro into the next song, so that change counts as the song finishing.
  private var skippingOutro = false

  private val tick = object : Runnable {
    override fun run() {
      val player = MusicPlayerHolder.existing() ?: return
      remember(player)
      skipNonMusic(player)
      if (sleepDeadline > 0 && System.currentTimeMillis() >= sleepDeadline) {
        sleepDeadline = 0
        if (player.isPlaying) {
          player.pause()
          sendEvent("onSleep", mapOf<String, Any>())
        }
      }
      main.postDelayed(this, 500)
    }
  }

  private val listener = object : Player.Listener {
    override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
      val player = listening ?: return
      val previous = currentId?.let {
        mapOf("videoId" to it, "position" to currentPositionMs / 1000.0, "duration" to currentDurationMs / 1000.0)
      }
      currentId = mediaItem?.mediaId
      currentPositionMs = 0
      currentDurationMs = 0
      val finished = reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO || (skippingOutro && reason == Player.MEDIA_ITEM_TRANSITION_REASON_SEEK)
      skippingOutro = false
      if (sleepAtEndOfSong && finished) {
        sleepAtEndOfSong = false
        player.pause()
        sendEvent("onSleep", mapOf<String, Any>())
      }
      sendEvent("onTrackChange", mapOf(
        "index" to player.currentMediaItemIndex,
        "videoId" to currentId,
        "reason" to when {
          finished -> "auto"
          else -> when (reason) {
            Player.MEDIA_ITEM_TRANSITION_REASON_SEEK -> "seek"
            Player.MEDIA_ITEM_TRANSITION_REASON_REPEAT -> "repeat"
            else -> "playlist"
          }
        },
        "previous" to previous,
      ))
    }

    override fun onEvents(player: Player, events: Player.Events) {
      // A song that follows on by itself changes neither, so the song and its length changing report too.
      if (events.containsAny(
          Player.EVENT_IS_PLAYING_CHANGED, Player.EVENT_PLAYBACK_STATE_CHANGED,
          Player.EVENT_MEDIA_ITEM_TRANSITION, Player.EVENT_TIMELINE_CHANGED,
        )) {
        if (player.playbackState == Player.STATE_READY) consecutiveErrors = 0
        sendState(player)
      }
    }

    override fun onPlayerError(error: PlaybackException) {
      val player = listening ?: return
      sendEvent("onError", mapOf("videoId" to currentId, "message" to (error.message ?: error.errorCodeName)))
      // One song that will not load should not stop the station; give up after a few in a row.
      consecutiveErrors++
      if (consecutiveErrors <= 3 && player.hasNextMediaItem()) {
        player.seekToNextMediaItem()
        player.prepare()
        player.play()
      }
    }
  }

  override fun definition() = ModuleDefinition {
    Name("YtZeroMusicPlayer")
    Events("onTrackChange", "onStateChange", "onError", "onSleep")

    AsyncFunction("setAuthorization") { token: String? -> MusicPlayerHolder.setAuthorization(token) }

    // Incognito mode: stations started from the car (CarStation) record no listens.
    AsyncFunction("setIncognito") { value: Boolean -> MusicPlayerHolder.incognito = value }.runOnQueue(Queues.MAIN)

    // Pause at a wall-clock time (milliseconds since the epoch, 0 for none) or when the current song ends.
    AsyncFunction("setSleepTimer") { deadline: Double, endOfSong: Boolean ->
      sleepDeadline = deadline.toLong()
      sleepAtEndOfSong = endOfSong
    }.runOnQueue(Queues.MAIN)

    // Parts of a song to jump over, as [start, end] pairs in seconds. An empty list clears them.
    AsyncFunction("setSkips") { videoId: String, segments: List<List<Double>> ->
      val ranges = segments.filter { it.size == 2 && it[1] > it[0] }.map { (it[0] * 1000).toLong()..(it[1] * 1000).toLong() }
      if (ranges.isEmpty()) skips.remove(videoId) else skips[videoId] = ranges
      while (skips.size > 300) skips.remove(skips.keys.first())
    }.runOnQueue(Queues.MAIN)

    // A song's loudness, learned after it was queued; the player levels it when it plays.
    AsyncFunction("setLoudness") { videoId: String, db: Double -> MusicLevelling.setLoudness(videoId, db) }.runOnQueue(Queues.MAIN)

    AsyncFunction("setLevelling") { enabled: Boolean -> MusicLevelling.enabled = enabled }.runOnQueue(Queues.MAIN)

    AsyncFunction("setQueue") { tracks: List<MusicTrackRecord>, startIndex: Int, play: Boolean ->
      val player = attach()
      currentId = null
      player.setMediaItems(tracks.map(::mediaItem), startIndex.coerceIn(0, maxOf(0, tracks.size - 1)), 0L)
      player.prepare()
      player.playWhenReady = play
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("append") { tracks: List<MusicTrackRecord> ->
      attach().addMediaItems(tracks.map(::mediaItem))
    }.runOnQueue(Queues.MAIN)

    // Songs the listener queued by hand go in among the station's, not after it.
    AsyncFunction("insertAt") { index: Int, tracks: List<MusicTrackRecord> ->
      val player = attach()
      player.addMediaItems(index.coerceIn(0, player.mediaItemCount), tracks.map(::mediaItem))
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("move") { from: Int, to: Int ->
      val player = MusicPlayerHolder.existing() ?: return@AsyncFunction
      val count = player.mediaItemCount
      if (from in 0 until count && to in 0 until count && from != to) player.moveMediaItem(from, to)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("removeAt") { index: Int ->
      val player = MusicPlayerHolder.existing() ?: return@AsyncFunction
      if (index in 0 until player.mediaItemCount && index != player.currentMediaItemIndex) player.removeMediaItem(index)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("skipTo") { index: Int ->
      val player = MusicPlayerHolder.existing() ?: return@AsyncFunction
      if (index in 0 until player.mediaItemCount) {
        player.seekTo(index, 0L)
        player.play()
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("play") {
      MusicPlayerHolder.existing()?.let { player ->
        if (player.playbackState == Player.STATE_IDLE) player.prepare()
        player.play()
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("pause") { MusicPlayerHolder.existing()?.pause() }.runOnQueue(Queues.MAIN)

    AsyncFunction("next") {
      MusicPlayerHolder.existing()?.let { if (it.hasNextMediaItem()) it.seekToNextMediaItem() }
    }.runOnQueue(Queues.MAIN)

    // Restarts the song after its first few seconds, otherwise goes back one.
    AsyncFunction("previous") { MusicPlayerHolder.existing()?.seekToPrevious() }.runOnQueue(Queues.MAIN)

    AsyncFunction("seekTo") { seconds: Double ->
      MusicPlayerHolder.existing()?.seekTo((seconds * 1000).toLong().coerceAtLeast(0))
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("getState") {
      val player = MusicPlayerHolder.existing() ?: return@AsyncFunction null
      remember(player)
      state(player)
    }.runOnQueue(Queues.MAIN)

    // Ends music: the queue, the notification and the service. Reports how far the last song got.
    AsyncFunction("stop") {
      val player = MusicPlayerHolder.existing() ?: return@AsyncFunction null
      remember(player)
      val last = currentId?.let { mapOf("videoId" to it, "position" to currentPositionMs / 1000.0, "duration" to currentDurationMs / 1000.0) }
      detach()
      player.stop()
      player.clearMediaItems()
      // The service still holds this player for its session; it releases both when it is destroyed.
      controller?.let { MediaController.releaseFuture(it) }
      controller = null
      currentId = null
      last
    }.runOnQueue(Queues.MAIN)

    OnDestroy { main.post { detach() } }
  }

  private fun mediaItem(track: MusicTrackRecord): MediaItem {
    MusicLevelling.setLoudness(track.videoId, track.loudnessDb)
    val metadata = MediaMetadata.Builder()
      .setTitle(track.title)
      .setArtist(track.artist)
      .setAlbumTitle(track.album)
      .setArtworkUri(track.artwork?.takeIf { it.isNotEmpty() }?.let(Uri::parse))
      .build()
    return MediaItem.Builder().setMediaId(track.videoId).setUri(track.url).setMediaMetadata(metadata).build()
  }

  /** The player, listened to, with the media session service bound so music keeps playing in the background. */
  private fun attach(): ExoPlayer {
    val context = appContext.reactContext ?: throw IllegalStateException("no context")
    val player = MusicPlayerHolder.player(context)
    if (controller == null) {
      controller = MediaController.Builder(context, SessionToken(context, ComponentName(context, YtZeroMusicService::class.java))).buildAsync()
    }
    if (listening !== player) {
      listening?.removeListener(listener)
      player.addListener(listener)
      listening = player
      main.removeCallbacks(tick)
      main.post(tick)
    }
    return player
  }

  private fun detach() {
    listening?.removeListener(listener)
    listening = null
    main.removeCallbacks(tick)
  }

  /**
   * Jumps over a non-music part the song is in. Near a part's end there is
   * nothing left worth skipping; an outro skips to the next song as if it ended.
   */
  private fun skipNonMusic(player: Player) {
    if (!player.isPlaying || skippingOutro) return
    val ranges = skips[player.currentMediaItem?.mediaId ?: return] ?: return
    val position = player.currentPosition
    val range = ranges.firstOrNull { position >= it.first && position < it.last - 300 } ?: return
    val duration = player.duration
    if (duration > 0 && range.last >= duration - 1000) {
      if (player.hasNextMediaItem()) {
        skippingOutro = true
        player.seekToNextMediaItem()
      } else {
        player.seekTo(duration)
      }
    } else {
      player.seekTo(range.last)
    }
  }

  private fun remember(player: Player) {
    if (player.currentMediaItem?.mediaId != currentId) return
    currentPositionMs = maxOf(currentPositionMs, player.currentPosition)
    if (player.duration > 0) currentDurationMs = player.duration
  }

  private fun state(player: Player): Map<String, Any?> = mapOf(
    "index" to player.currentMediaItemIndex,
    "videoId" to player.currentMediaItem?.mediaId,
    "count" to player.mediaItemCount,
    "position" to player.currentPosition / 1000.0,
    "duration" to if (player.duration > 0) player.duration / 1000.0 else null,
    "playing" to player.isPlaying,
    "buffering" to (player.playbackState == Player.STATE_BUFFERING),
    "ended" to (player.playbackState == Player.STATE_ENDED),
  )

  private fun sendState(player: Player) = sendEvent("onStateChange", state(player))
}
