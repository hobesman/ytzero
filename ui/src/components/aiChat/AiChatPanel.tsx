import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { ImagePlus, MessageSquare, RotateCcw, SendHorizontal, Square, SquarePen, X } from "lucide-react";
import { aiChatApi, streamAiChat, type AiChatMessage, type AiChatStatus } from "../../aiChatApi";
import { useI18n } from "../../i18n";
import { Alert, Button, EmptyState, IconButton, SelectMenu, Textarea } from "../ui";
import { ChatMarkdown } from "./ChatMarkdown";
import { aiChatErrorDetail, aiChatErrorMessage } from "./aiChatErrors";
import { shrinkPhoto } from "./shrinkPhoto";
import "./AiChatPanel.css";

// The server's limits (app/src/aiChat.ts).
const MAX_PHOTOS_PER_MESSAGE = 4;
const MAX_PHOTOS_PER_CHAT = 8;

interface ChatTurn {
  id: number;
  role: AiChatMessage["role"];
  content: string;
  images?: string[];
  pending?: boolean;
  stopped?: boolean;
  error?: { summary: string; detail: string };
  /** The model the server says answered this reply. */
  model?: string;
}

// On this page the conversation lives in memory only (the server may keep a
// copy for the administrator, see the config's `saved`): it survives moving between pages or
// tabs and the wall tablet's idle screen, and is gone after a reload
// (switching profile reloads the page too). Photos included.
let savedTurns: ChatTurn[] = [];
let savedModeId = "";
// The server's id for this conversation when it saves this profile's chats.
let conversationId: string | undefined;
let nextTurnId = 1;

/**
 * The AI chat conversation, shared by the /chat page and the wall tablet's
 * Chat tab. `size="lg"` gives touch-sized controls; `onActivity` is called
 * while a reply arrives, so a host that sleeps when untouched stays awake.
 */
export function AiChatPanel({ isAdmin, size = "md", onActivity }: { isAdmin: boolean; size?: "md" | "lg"; onActivity?: () => void }) {
  const { t } = useI18n();
  const [status, setStatus] = useState<AiChatStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [turns, setTurnsState] = useState<ChatTurn[]>(savedTurns);
  const [modeId, setModeIdState] = useState(savedModeId);
  const [draft, setDraft] = useState("");
  const [photos, setPhotos] = useState<string[]>([]);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const logEndRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const activityRef = useRef(onActivity);
  activityRef.current = onActivity;
  const streaming = turns.some((turn) => turn.pending);

  const setTurns = (update: (current: ChatTurn[]) => ChatTurn[]) => {
    setTurnsState((current) => {
      savedTurns = update(current);
      return savedTurns;
    });
  };
  const setModeId = (next: string) => { savedModeId = next; setModeIdState(next); };

  useEffect(() => {
    aiChatApi.config().then((next) => {
      setStatus(next);
      // Keep the chosen mode if it still exists; a child limited to modes starts in the first one.
      const modes = next.modes ?? [];
      if (!modes.some((mode) => mode.id === savedModeId)) setModeId(next.childModesOnly ? modes[0]?.id ?? "" : "");
    }).catch((error) => setStatusError(aiChatErrorMessage(t, error, "")));
  }, [t]);
  // Leaving stops a reply that is still arriving; the part received so far stays.
  useEffect(() => () => abortRef.current?.abort(), []);
  useEffect(() => { logEndRef.current?.scrollIntoView({ block: "end" }); }, [turns]);

  const ask = async (history: ChatTurn[]) => {
    const assistantId = nextTurnId++;
    setTurns(() => [...history, { id: assistantId, role: "assistant", content: "", pending: true }]);
    const controller = new AbortController();
    abortRef.current = controller;
    const update = (change: (turn: ChatTurn) => ChatTurn) =>
      setTurns((current) => current.map((turn) => turn.id === assistantId ? change(turn) : turn));
    // Failed or empty replies are not part of what the model sees.
    const messages = history
      .filter((turn) => !turn.error && (turn.content.trim() || turn.images?.length))
      .map(({ role, content, images }) => images?.length ? { role, content, images } : { role, content });
    // A model that is still loading sends nothing for a while: keep the host awake meanwhile.
    const keepAwake = window.setInterval(() => activityRef.current?.(), 5_000);
    try {
      await streamAiChat(messages, (text) => {
        activityRef.current?.();
        update((turn) => ({ ...turn, content: turn.content + text }));
      }, controller.signal, {
        modeId: modeId || undefined,
        conversationId,
        onModel: (model) => update((turn) => ({ ...turn, model })),
        onConversation: (id) => { conversationId = id; },
      });
      update((turn) => ({ ...turn, pending: false }));
    } catch (error) {
      if (controller.signal.aborted) update((turn) => ({ ...turn, pending: false, stopped: true }));
      else update((turn) => ({ ...turn, pending: false, error: { summary: aiChatErrorMessage(t, error, status?.baseUrl ?? ""), detail: aiChatErrorDetail(error) } }));
    } finally {
      window.clearInterval(keepAwake);
      activityRef.current?.();
      if (abortRef.current === controller) abortRef.current = null;
    }
  };

  const send = (event?: { preventDefault(): void }) => {
    event?.preventDefault();
    const text = draft.trim();
    if ((!text && photos.length === 0) || streaming) return;
    setDraft("");
    setPhotos([]);
    setPhotoError(null);
    void ask([...savedTurns, { id: nextTurnId++, role: "user", content: text, ...(photos.length ? { images: photos } : {}) }]);
  };

  const retry = () => {
    // Drop the failed reply and ask again with the same conversation.
    const history = savedTurns.slice(0, -1);
    if (history.length) void ask(history);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) send(event);
  };

  const newChat = () => {
    abortRef.current?.abort();
    conversationId = undefined;
    setTurns(() => []);
    setPhotos([]);
    setPhotoError(null);
  };

  const photosInChat = turns.reduce((total, turn) => total + (turn.images?.length ?? 0), 0);
  const photoRoom = Math.max(0, Math.min(MAX_PHOTOS_PER_MESSAGE - photos.length, MAX_PHOTOS_PER_CHAT - photosInChat - photos.length));

  const addPhotos = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length === 0) return;
    setPhotoError(files.length > photoRoom ? t("aiChatPhotoLimit", { count: MAX_PHOTOS_PER_MESSAGE, total: MAX_PHOTOS_PER_CHAT }) : null);
    const added: string[] = [];
    for (const file of files.slice(0, photoRoom)) {
      try { added.push(await shrinkPhoto(file)); } catch { setPhotoError(t("aiChatPhotoUnreadable", { name: file.name })); }
    }
    if (added.length) setPhotos((current) => [...current, ...added]);
  };

  const unavailable = statusError ?? (status && status.access && status.access !== "ok"
    ? status.access === "aichat_not_configured"
      ? (isAdmin ? t("aiChatNotConfiguredAdmin") : t("aiChatNotConfiguredMember"))
      : aiChatErrorMessage(t, { code: status.access }, status.baseUrl)
    : null);

  if (unavailable) return <EmptyState icon={<MessageSquare />} title={t("aiChatUnavailableTitle")} description={unavailable} />;
  if (!status) return null;

  const modes = status.modes ?? [];
  const modeOptions = [
    ...(status.childModesOnly ? [] : [{ value: "", label: t("aiChatModeGeneral") }]),
    ...modes.map((mode) => ({ value: mode.id, label: mode.name })),
  ];
  const controlSize = size === "lg" ? "md" : "sm";

  return <div className={`ai-chat-panel ai-chat-panel--${size}`}>
    <div className="ai-chat-toolbar">
      <div className="ai-chat-toolbar-start">
        {/* The mode is fixed for a conversation; New chat lets you pick another. */}
        {modes.length > 0 && <SelectMenu
          label={t("aiChatMode")}
          size={size}
          value={modeId}
          options={modeOptions}
          onChange={setModeId}
          disabled={turns.length > 0 || modeOptions.length === 1}
          align="start"
          floating
        />}
        <span className="ai-chat-model">{status.preferLoaded
          ? t("aiChatModelLineLoaded", { model: status.model })
          : t("aiChatModelLine", { model: status.model })}</span>
      </div>
      <Button size={size} leadingIcon={<SquarePen />} onClick={newChat} disabled={turns.length === 0}>{t("aiChatNewChat")}</Button>
    </div>
    <div className="ai-chat-log" aria-live="polite" aria-busy={streaming}>
      {turns.length === 0 && <EmptyState compact icon={<MessageSquare />} title={t("aiChatEmptyTitle")} description={t(status.saved ? "aiChatEmptyDescriptionSaved" : "aiChatEmptyDescription")} />}
      {turns.map((turn, index) => <article key={turn.id} className={`ai-chat-turn ai-chat-turn--${turn.role}`} aria-label={turn.role === "user" ? t("aiChatYou") : t("aiChatAssistant")}>
        {turn.role === "user"
          ? <div className="ai-chat-bubble">
            {turn.images?.length ? <div className="ai-chat-photos">
              {turn.images.map((src, photoIndex) => <img key={photoIndex} className="ai-chat-photo" src={src} alt={t("aiChatPhotoAlt", { number: photoIndex + 1 })} />)}
            </div> : null}
            {turn.content}
          </div>
          : <div className="ai-chat-reply">
            {turn.content && <ChatMarkdown className="ai-chat-markdown" source={turn.content} />}
            {turn.pending && !turn.content && <p className="ai-chat-waiting">{t("aiChatWaiting")}</p>}
            {turn.stopped && <p className="ai-chat-note">{t("aiChatStopped")}</p>}
            {turn.model && !turn.pending && !turn.error && <p className="ai-chat-note">{t("aiChatAnsweredBy", { model: turn.model })}</p>}
            {turn.error && <Alert variant="warning">
              {turn.error.summary}
              {turn.error.detail && <details className="ai-chat-error-detail"><summary>{t("aiChatErrorDetails")}</summary>{turn.error.detail}</details>}
              {index === turns.length - 1 && <Button size={controlSize} leadingIcon={<RotateCcw />} onClick={retry}>{t("aiChatRetry")}</Button>}
            </Alert>}
          </div>}
      </article>)}
      <div ref={logEndRef} className="ai-chat-log-end" />
    </div>
    {photoError && <Alert variant="warning">{photoError}</Alert>}
    {photos.length > 0 && <div className="ai-chat-attachments">
      {photos.map((src, photoIndex) => <div key={photoIndex} className="ai-chat-attachment">
        <img className="ai-chat-photo" src={src} alt={t("aiChatPhotoAlt", { number: photoIndex + 1 })} />
        <IconButton
          type="button"
          size="sm"
          className="ai-chat-attachment-remove"
          label={t("aiChatRemovePhoto", { number: photoIndex + 1 })}
          icon={<X />}
          onClick={() => setPhotos((current) => current.filter((_, i) => i !== photoIndex))}
        />
      </div>)}
    </div>}
    <form className="ai-chat-composer" onSubmit={send}>
      <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(event) => void addPhotos(event)} />
      <IconButton
        type="button"
        size={size}
        label={photoRoom > 0 ? t("aiChatAddPhoto") : t("aiChatPhotoLimit", { count: MAX_PHOTOS_PER_MESSAGE, total: MAX_PHOTOS_PER_CHAT })}
        icon={<ImagePlus />}
        disabled={streaming || photoRoom === 0}
        onClick={() => fileRef.current?.click()}
      />
      <Textarea
        className="ai-chat-input"
        aria-label={t("aiChatInputLabel")}
        placeholder={t("aiChatInputPlaceholder")}
        value={draft}
        rows={2}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={onKeyDown}
      />
      {streaming
        ? <IconButton type="button" size={size} label={t("aiChatStop")} icon={<Square />} onClick={() => abortRef.current?.abort()} />
        : <IconButton type="submit" size={size} label={t("aiChatSend")} icon={<SendHorizontal />} variant="primary" disabled={!draft.trim() && photos.length === 0} />}
    </form>
  </div>;
}
