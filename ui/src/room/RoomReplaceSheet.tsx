import { useCallback, useRef, useState, type ReactNode } from "react";
import { ListEnd, ListStart, Play, X } from "lucide-react";
import { REPLACE_ANSWER_AFTER_MS, roomReplaceQuestion, type RoomReplaceQuestion } from "../../../shared/room/roomReplace";
import { Dialog, Menu, MenuItem } from "../components/ui";
import { useI18n } from "../i18n";
import type { AlexaRoom } from "./roomApi";
import "./RoomReplaceSheet.css";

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

export function useRoomReplace(room: AlexaRoom | null, roomName: string): { ask: RoomAsk; sheet: ReactNode } {
  const { t } = useI18n();
  const roomRef = useRef(room);
  roomRef.current = room;
  const [asked, setAsked] = useState<{ start: RoomStart; question: RoomReplaceQuestion; roomName: string; at: number } | null>(null);
  const ask = useCallback<RoomAsk>((start) => {
    const question = roomReplaceQuestion(roomRef.current, { queue: start.queue ? start.queues ?? "music" : undefined, queueing: Boolean(start.queueing) });
    if (question) setAsked({ start, question, roomName, at: Date.now() });
    else if (start.queueing && start.queue) start.queue(start.queueing);
    else start.play();
  }, [roomName]);
  if (!asked) return { ask, sheet: null };
  const { start, question } = asked;
  const close = () => setAsked(null);
  const answer = (run: () => void) => () => {
    if (Date.now() - asked.at < REPLACE_ANSWER_AFTER_MS) return;
    close();
    run();
  };
  const sheet = <Dialog variant="sheet" open onOpenChange={(open) => { if (!open) close(); }} closeLabel={t("close")} descriptionId="room-replace-playing"
    title={start.title ? t("roomReplaceTitle", { title: start.title, room: asked.roomName }) : t("roomReplaceTitleUnnamed", { room: asked.roomName })}>
    <p id="room-replace-playing" className="room-replace__playing">{!question.playing ? t("roomReplaceBusy")
      : t(question.starting ? "roomReplaceStarting" : "roomReplacePlaying", { title: question.playing })}</p>
    <Menu>
      <MenuItem icon={<Play />} onClick={answer(start.play)}>{t("roomPlayNow")}</MenuItem>
      {question.canQueue ? <>
        <MenuItem icon={<ListStart />} onClick={answer(() => start.queue?.("next"))}>{t("musicPlayNext")}</MenuItem>
        <MenuItem icon={<ListEnd />} onClick={answer(() => start.queue?.("last"))}>{t("musicAddToQueue")}</MenuItem>
      </> : null}
      <MenuItem icon={<X />} onClick={close}>{t("cancel")}</MenuItem>
    </Menu>
  </Dialog>;
  return { ask, sheet };
}
