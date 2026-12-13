import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { aiChatApi, type AiChatMode } from "../../aiChatApi";
import { aiChatErrorDetail, aiChatErrorMessage } from "../aiChat/aiChatErrors";
import { MATH_TUTOR_INSTRUCTIONS } from "../aiChat/mathTutorTemplate";
import { useI18n } from "../../i18n";
import { Alert, Button, Field, FormActions, Input, SettingsSection, Switch, Textarea } from "../ui";

// The server's limits (app/src/aiChatModes.ts).
const MAX_MODES = 12;
const MAX_NAME = 60;
const MAX_INSTRUCTIONS = 8_000;

interface DraftMode { key: number; id?: string; name: string; instructions: string; allowChildProfiles: boolean }
let nextKey = 1;
const toDraft = (mode: AiChatMode): DraftMode => ({ key: nextKey++, id: mode.id, name: mode.name, instructions: mode.instructions ?? "", allowChildProfiles: Boolean(mode.allowChildProfiles) });
const comparable = (modes: DraftMode[]) => JSON.stringify(modes.map(({ id, name, instructions, allowChildProfiles }) => ({ id, name: name.trim(), instructions: instructions.trim(), allowChildProfiles })));

/** Instruction modes: named instructions the server sends to the model ahead of a conversation. */
export function AiChatModesSettings({ canManage }: { canManage: boolean }) {
  const { t } = useI18n();
  const [saved, setSaved] = useState<DraftMode[] | null>(null);
  const [modes, setModes] = useState<DraftMode[]>([]);
  const [message, setMessage] = useState<{ text: string; detail?: string; variant: "info" | "warning" } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    aiChatApi.config()
      .then((status) => { const drafts = (status.modes ?? []).map(toDraft); setSaved(drafts); setModes(drafts); })
      .catch((error) => setMessage({ text: aiChatErrorMessage(t, error, ""), variant: "warning" }));
  }, [t]);

  const change = (key: number, patch: Partial<DraftMode>) =>
    setModes((current) => current.map((mode) => mode.key === key ? { ...mode, ...patch } : mode));
  const add = (mode: Omit<DraftMode, "key">) => setModes((current) => [...current, { key: nextKey++, ...mode }]);

  const save = async () => {
    setBusy(true); setMessage(null);
    try {
      const next = await aiChatApi.updateConfig({ modes: modes.map(({ id, name, instructions, allowChildProfiles }) => ({ id, name, instructions, allowChildProfiles })) });
      const drafts = (next.modes ?? []).map(toDraft);
      setSaved(drafts); setModes(drafts);
      setMessage({ text: t("aiChatModesSaved"), variant: "info" });
    } catch (error) {
      setMessage({ text: t("aiChatModesNotSaved"), detail: aiChatErrorDetail(error), variant: "warning" });
    } finally { setBusy(false); }
  };

  if (saved === null && !message) return null;
  const incomplete = modes.some((mode) => !mode.name.trim() || !mode.instructions.trim());
  const unchanged = saved !== null && comparable(saved) === comparable(modes);
  const disabled = !canManage || busy;

  return <SettingsSection title={t("aiChatModesTitle")} description={t("aiChatModesDescription")}>
    {message && <Alert variant={message.variant}>
      {message.text}
      {message.detail && <details><summary>{t("aiChatErrorDetails")}</summary>{message.detail}</details>}
    </Alert>}
    {modes.map((mode) => <SettingsSection key={mode.key} title={mode.name.trim() || t("aiChatModeUnnamed")}>
      <Field label={t("aiChatModeName")} htmlFor={`ai-chat-mode-${mode.key}-name`}>
        <Input id={`ai-chat-mode-${mode.key}-name`} value={mode.name} maxLength={MAX_NAME} disabled={disabled} onChange={(event) => change(mode.key, { name: event.target.value })} />
      </Field>
      <Field label={t("aiChatModeInstructions")} hint={t("aiChatModeInstructionsHint")} htmlFor={`ai-chat-mode-${mode.key}-instructions`}>
        <Textarea id={`ai-chat-mode-${mode.key}-instructions`} value={mode.instructions} rows={10} maxLength={MAX_INSTRUCTIONS} disabled={disabled} onChange={(event) => change(mode.key, { instructions: event.target.value })} />
      </Field>
      <Switch
        checked={mode.allowChildProfiles}
        onCheckedChange={(checked) => change(mode.key, { allowChildProfiles: checked })}
        label={t("aiChatModeChildProfiles")}
        description={t("aiChatModeChildProfilesHint")}
        disabled={disabled}
      />
      <FormActions align="start">
        <Button variant="danger" size="sm" leadingIcon={<Trash2 />} disabled={disabled} onClick={() => setModes((current) => current.filter((item) => item.key !== mode.key))}>
          {t("aiChatModeRemove")}
        </Button>
      </FormActions>
    </SettingsSection>)}
    <FormActions>
      <Button leadingIcon={<Plus />} disabled={disabled || modes.length >= MAX_MODES} onClick={() => add({ name: "", instructions: "", allowChildProfiles: false })}>
        {t("aiChatModeAdd")}
      </Button>
      <Button leadingIcon={<Plus />} disabled={disabled || modes.length >= MAX_MODES} onClick={() => add({ name: t("aiChatMathTutorName"), instructions: MATH_TUTOR_INSTRUCTIONS, allowChildProfiles: true })}>
        {t("aiChatModeAddMathTutor")}
      </Button>
      <Button variant="primary" disabled={disabled || unchanged || incomplete} onClick={() => void save()}>
        {busy ? "…" : t("save")}
      </Button>
    </FormActions>
  </SettingsSection>;
}
