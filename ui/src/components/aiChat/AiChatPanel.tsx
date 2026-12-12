import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { MessageSquare, RotateCcw, SendHorizontal, Square, SquarePen } from "lucide-react";
import { aiChatApi, streamAiChat, type AiChatMessage, type AiChatStatus } from "../../aiChatApi";
import { useI18n } from "../../i18n";
import { Alert, Button, EmptyState, IconButton, Textarea } from "../ui";
import { ChatMarkdown } from "./ChatMarkdown";
import { aiChatErrorDetail, aiChatErrorMessage } from "./aiChatErrors";
import "./AiChatPanel.css";

interface ChatTurn {
  id: number;
  role: AiChatMessage["role"];
  content: string;
  pending?: boolean;
  stopped?: boolean;
  error?: { summary: string; detail: string };
  /** The model the server says answered this reply. */
  model?: string;
}

// The conversation lives in memory only: it survives moving between pages or
// tabs and the wall tablet's idle screen, and is gone after a reload
// (switching profile reloads the page too).
let savedTurns: ChatTurn[] = [];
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
  const [draft, setDraft] = useState("");
  const abortRef = useRef<AbortController | null>(null);
  const logEndRef = useRef<HTMLDivElement | null>(null);
  const activityRef = useRef(onActivity);
  activityRef.current = onActivity;
  const streaming = turns.some((turn) => turn.pending);

  const setTurns = (update: (current: ChatTurn[]) => ChatTurn[]) => {
    setTurnsState((current) => {
      savedTurns = update(current);
      return savedTurns;
    });
  };

  useEffect(() => {
    aiChatApi.config().then(setStatus).catch((error) => setStatusError(aiChatErrorMessage(t, error, "")));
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
      .filter((turn) => !turn.error && turn.content.trim())
      .map(({ role, content }) => ({ role, content }));
    // A model that is still loading sends nothing for a while: keep the host awake meanwhile.
    const keepAwake = window.setInterval(() => activityRef.current?.(), 5_000);
    try {
      await streamAiChat(messages, (text) => {
        activityRef.current?.();
        update((turn) => ({ ...turn, content: turn.content + text }));
      }, controller.signal, (model) => update((turn) => ({ ...turn, model })));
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
    if (!text || streaming) return;
    setDraft("");
    void ask([...savedTurns, { id: nextTurnId++, role: "user", content: text }]);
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
    setTurns(() => []);
  };

  const unavailable = statusError ?? (status && status.access && status.access !== "ok"
    ? status.access === "aichat_not_configured"
      ? (isAdmin ? t("aiChatNotConfiguredAdmin") : t("aiChatNotConfiguredMember"))
      : aiChatErrorMessage(t, { code: status.access }, status.baseUrl)
    : null);

  if (unavailable) return <EmptyState icon={<MessageSquare />} title={t("aiChatUnavailableTitle")} description={unavailable} />;
  if (!status) return null;

  return <div className={`ai-chat-panel ai-chat-panel--${size}`}>
    <div className="ai-chat-toolbar">
      <span className="ai-chat-model">{status.preferLoaded
        ? t("aiChatModelLineLoaded", { model: status.model })
        : t("aiChatModelLine", { model: status.model })}</span>
      <Button size={size} leadingIcon={<SquarePen />} onClick={newChat} disabled={turns.length === 0}>{t("aiChatNewChat")}</Button>
    </div>
    <div className="ai-chat-log" aria-live="polite" aria-busy={streaming}>
      {turns.length === 0 && <EmptyState compact icon={<MessageSquare />} title={t("aiChatEmptyTitle")} description={t("aiChatEmptyDescription")} />}
      {turns.map((turn, index) => <article key={turn.id} className={`ai-chat-turn ai-chat-turn--${turn.role}`} aria-label={turn.role === "user" ? t("aiChatYou") : t("aiChatAssistant")}>
        {turn.role === "user"
          ? <div className="ai-chat-bubble">{turn.content}</div>
          : <div className="ai-chat-reply">
            {turn.content && <ChatMarkdown className="ai-chat-markdown" source={turn.content} />}
            {turn.pending && !turn.content && <p className="ai-chat-waiting">{t("aiChatWaiting")}</p>}
            {turn.stopped && <p className="ai-chat-note">{t("aiChatStopped")}</p>}
            {turn.model && !turn.pending && !turn.error && <p className="ai-chat-note">{t("aiChatAnsweredBy", { model: turn.model })}</p>}
            {turn.error && <Alert variant="warning">
              {turn.error.summary}
              {turn.error.detail && <details className="ai-chat-error-detail"><summary>{t("aiChatErrorDetails")}</summary>{turn.error.detail}</details>}
              {index === turns.length - 1 && <Button size={size === "lg" ? "md" : "sm"} leadingIcon={<RotateCcw />} onClick={retry}>{t("aiChatRetry")}</Button>}
            </Alert>}
          </div>}
      </article>)}
      <div ref={logEndRef} />
    </div>
    <form className="ai-chat-composer" onSubmit={send}>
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
        : <IconButton type="submit" size={size} label={t("aiChatSend")} icon={<SendHorizontal />} variant="primary" disabled={!draft.trim()} />}
    </form>
  </div>;
}
