import { useCallback, useEffect, useState } from "react";
import { Image, MessagesSquare, Trash2 } from "lucide-react";
import { aiChatApi, type SavedAiChatMessage, type SavedAiChatSummary } from "../../aiChatApi";
import { formatAppDateTime } from "../../dateTime";
import { useI18n } from "../../i18n";
import { ChatMarkdown } from "../aiChat/ChatMarkdown";
import { Alert, Badge, Button, Dialog, EmptyState, FormActions, List, ListRow, SelectMenu, SettingRow, SettingsSection } from "../ui";
import "../aiChat/AiChatPanel.css";
import "./AiChatSavedChatsSettings.css";

/** Saved AI chat conversations, read-only, for the administrator. */
export function AiChatSavedChatsSettings() {
  const { t, locale, timeZone } = useI18n();
  const [profileId, setProfileId] = useState(0);
  const [profiles, setProfiles] = useState<Array<{ id: number; name: string }>>([]);
  const [chats, setChats] = useState<SavedAiChatSummary[] | null>(null);
  const [more, setMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async (before?: string) => {
    setFailed(false);
    try {
      const page = await aiChatApi.savedChats({ userId: profileId || undefined, before });
      setProfiles(page.profiles);
      setChats((current) => before ? [...(current ?? []), ...page.conversations] : page.conversations);
      setMore(page.more);
    } catch {
      setFailed(true);
    }
  }, [profileId]);

  useEffect(() => { void load(); }, [load]);

  const when = (value: string) => formatAppDateTime(value, locale, timeZone);
  const modeName = (chat: SavedAiChatSummary) => chat.modeName || t("aiChatModeGeneral");
  const profileOptions = [{ value: 0, label: t("aiChatSavedAllProfiles") }, ...profiles.map((profile) => ({ value: profile.id, label: profile.name }))];

  return <SettingsSection title={t("aiChatSavedTitle")} description={t("aiChatSavedDescription")}>
    {profiles.length > 1 && <SettingRow label={t("aiChatSavedProfile")}>
      <SelectMenu label={t("aiChatSavedProfile")} value={profileId} options={profileOptions} onChange={setProfileId} />
    </SettingRow>}
    {failed && <Alert variant="warning">{t("aiChatSavedLoadFailed")}</Alert>}
    {chats && chats.length === 0 && !failed && <EmptyState compact icon={<MessagesSquare />} title={t("aiChatSavedEmpty")} description={t("aiChatSavedEmptyHint")} />}
    {chats && chats.length > 0 && <List>
      {chats.map((chat) => <ListRow
        key={chat.id}
        title={chat.preview || t("aiChatSavedPhotoOnly")}
        description={t("aiChatSavedMeta", { profile: chat.profileName, mode: modeName(chat), time: when(chat.updatedAt) })}
        meta={chat.hasPhotos ? <Badge size="sm" className="ai-chat-saved-photos"><Image aria-hidden="true" />{t("aiChatSavedHasPhotos")}</Badge> : undefined}
        onOpen={() => setOpenId(chat.id)}
        openLabel={t("aiChatSavedOpen", { profile: chat.profileName, time: when(chat.updatedAt) })}
      />)}
    </List>}
    {more && <FormActions align="start">
      <Button onClick={() => void load(chats?.[chats.length - 1]?.id)}>{t("aiChatSavedLoadMore")}</Button>
    </FormActions>}
    {openId && <SavedChatDialog
      id={openId}
      onClose={() => setOpenId(null)}
      onDeleted={() => {
        setChats((current) => current?.filter((chat) => chat.id !== openId) ?? null);
        setOpenId(null);
      }}
    />}
  </SettingsSection>;
}

function SavedChatDialog({ id, onClose, onDeleted }: { id: string; onClose: () => void; onDeleted: () => void }) {
  const { t, locale, timeZone } = useI18n();
  const [chat, setChat] = useState<{ conversation: SavedAiChatSummary; messages: SavedAiChatMessage[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteFailed, setDeleteFailed] = useState(false);

  useEffect(() => {
    aiChatApi.savedChat(id).then(setChat).catch(() => setFailed(true));
  }, [id]);

  const remove = async () => {
    setDeleting(true); setDeleteFailed(false);
    try {
      await aiChatApi.deleteSavedChat(id);
      onDeleted();
    } catch {
      setDeleteFailed(true);
      setDeleting(false);
    }
  };

  const conversation = chat?.conversation;
  const footer = confirming
    ? <FormActions>
      <span className="ai-chat-saved-confirm">{t("aiChatSavedDeleteConfirm")}</span>
      <Button disabled={deleting} onClick={() => setConfirming(false)}>{t("cancel")}</Button>
      <Button variant="danger" disabled={deleting} onClick={() => void remove()}>{t("delete")}</Button>
    </FormActions>
    : <FormActions>
      <Button variant="danger" leadingIcon={<Trash2 />} disabled={!chat} onClick={() => setConfirming(true)}>{t("aiChatSavedDelete")}</Button>
    </FormActions>;

  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }} title={conversation?.profileName ?? t("aiChatSavedTitle")} closeLabel={t("close")} footer={footer} busy={deleting} className="ai-chat-saved-dialog">
    {failed && <Alert variant="warning">{t("aiChatSavedLoadFailed")}</Alert>}
    {deleteFailed && <Alert variant="warning">{t("aiChatSavedDeleteFailed")}</Alert>}
    {!chat && !failed && <p className="ai-chat-note">{t("loading")}</p>}
    {conversation && <p className="ai-chat-note">
      {t("aiChatSavedStarted", { mode: conversation.modeName || t("aiChatModeGeneral"), time: formatAppDateTime(conversation.startedAt, locale, timeZone) })}
    </p>}
    {chat && <div className="ai-chat-log">
      {chat.messages.map((message, index) => <article key={index} className={`ai-chat-turn ai-chat-turn--${message.role}`} aria-label={message.role === "user" ? conversation?.profileName || t("aiChatYou") : t("aiChatAssistant")}>
        {message.role === "user"
          ? <div className="ai-chat-bubble">
            {message.images.length > 0 && <div className="ai-chat-photos">
              {message.images.map((src, photoIndex) => <img key={photoIndex} className="ai-chat-photo" src={src} alt={t("aiChatPhotoAlt", { number: photoIndex + 1 })} />)}
            </div>}
            {message.content}
          </div>
          : <div className="ai-chat-reply">
            {message.content && <ChatMarkdown className="ai-chat-markdown" source={message.content} />}
            {message.model && <p className="ai-chat-note">{t("aiChatAnsweredBy", { model: message.model })}</p>}
          </div>}
      </article>)}
      {chat.messages[chat.messages.length - 1]?.role === "user" && <p className="ai-chat-note">{t("aiChatSavedNoReply")}</p>}
    </div>}
  </Dialog>;
}
