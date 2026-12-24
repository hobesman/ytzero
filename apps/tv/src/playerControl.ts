import type { NativePlaybackDiagnostics } from "./playbackDiagnostics";
import type { VideoPlayer } from "expo-video";
/** Options for a player that keeps played video for rewinding and stays audible to a car between videos (Android phones). */
export type CarryOnPlayerOptions = { backBufferDuration: number; bridgeSilence: boolean };
/** Loads the start of the next source while `player` plays this one; null forgets it. From the expo-video patch, Android only. */
export function preloadNext(player: VideoPlayer, source: object | null, position: number): void {
  try { (player as VideoPlayer & { preloadNext?: (source: object | null, position: number) => void }).preloadNext?.(source, position); }
  catch { /* The next video then loads when its turn comes. */ }
}
export async function dismissPlayer(_player: VideoPlayer): Promise<boolean> { return false; }
export async function isPlayerAttached(_player: VideoPlayer): Promise<boolean> { return true; }
export async function unloadPlayer(player: VideoPlayer): Promise<void> { await player.replaceAsync(null); }
export async function focusView(_tag: number): Promise<boolean> { return false; }

export async function playPlayer(player: VideoPlayer): Promise<void> { player.play(); }
export async function pausePlayer(player: VideoPlayer): Promise<void> { player.pause(); }
export async function seekPlayer(player: VideoPlayer, seconds: number): Promise<void> { player.currentTime = seconds; }

export async function playerDiagnostics(_player: VideoPlayer): Promise<NativePlaybackDiagnostics | null> { return null; }
export async function setPlayerMetadata(_player: VideoPlayer, _title: string, _subtitle: string): Promise<boolean> { return false; }
