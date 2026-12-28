import { useCallback, useRef, useState, type ReactNode } from "react";
import type { Translate } from "../i18n";
import { PhoneChoiceSheet } from "../phone/PhoneChoiceSheet";
import { REPLACE_ANSWER_AFTER_MS, roomReplaceQuestion, type RoomReplaceQuestion } from "../../../../shared/room/roomReplace";
import type { AlexaRoom } from "../../../../shared/room/roomTypes";
import { fillRoom } from "./roomMessages";

export type RoomStart = {
  /** What was tapped, when it has a name to show. */
  title?: string | null;
  play: () => void;
  /** For songs and videos: puts them after what plays instead. */
  queue?: (placement: "next" | "last") => void;
  /** Which queue that is; the music one unless told otherwise. */
  queues?: "music" | "video";
  /** A page's own "Play next" or "Add to queue" button was tapped; `play` then starts the songs instead. */
  queueing?: "next" | "last";
};
/** Starts something in the room, asking first when that would cut off what plays there. */
export type RoomAsk = (start: RoomStart) => void;

/** Room mode's question before a tap replaces what the room plays: the web room page's, as a phone sheet. */
export function useRoomReplace(room: AlexaRoom | null, t: Translate): { ask: RoomAsk; sheet: ReactNode } {
  const roomRef = useRef(room);
  roomRef.current = room;
  const [asked, setAsked] = useState<{ start: RoomStart; question: RoomReplaceQuestion; roomName: string; at: number } | null>(null);
  const ask = useCallback<RoomAsk>((start) => {
    const question = roomReplaceQuestion(roomRef.current, { queue: start.queue ? start.queues ?? "music" : undefined, queueing: Boolean(start.queueing) });
    if (question) setAsked({ start, question, roomName: roomRef.current?.room ?? "", at: Date.now() });
    else if (start.queueing && start.queue) start.queue(start.queueing);
    else start.play();
  }, []);
  if (!asked) return { ask, sheet: null };
  const { start, question, roomName } = asked;
  const close = () => setAsked(null);
  const choose = (choice: "play" | "next" | "last" | "cancel") => {
    if (Date.now() - asked.at < REPLACE_ANSWER_AFTER_MS) return;
    close();
    if (choice === "play") start.play();
    else if (choice !== "cancel") start.queue?.(choice);
  };
  return { ask, sheet: <PhoneChoiceSheet<"play" | "next" | "last" | "cancel"> t={t} onSelect={choose} onClose={close}
    title={start.title ? fillRoom(t("roomReplaceTitle"), { title: start.title, room: roomName }) : fillRoom(t("roomReplaceTitleUnnamed"), { room: roomName })}
    message={question.playing ? fillRoom(t(question.starting ? "roomReplaceStarting" : "roomReplacePlaying"), { title: question.playing }) : t("roomReplaceBusy")}
    options={[
      { value: "play", label: t("roomPlayNow") },
      ...(question.canQueue ? [{ value: "next" as const, label: t("musicPlayNext") }, { value: "last" as const, label: t("musicAddToQueue") }] : []),
      { value: "cancel", label: t("cancel") },
    ]} /> };
}
