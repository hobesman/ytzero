import { useEffect, useState } from "react";
import { aiChatApi, type AiChatStatus } from "../../aiChatApi";
import { aiChatErrorMessage } from "../aiChat/aiChatErrors";
import { useI18n } from "../../i18n";
import { Alert, Button, Field, FormActions, Input, SelectMenu, SettingRow, SettingsSection } from "../ui";

export function AiChatSettings({ canManage }: { canManage: boolean }) {
  const { t } = useI18n();
  const [status, setStatus] = useState<AiChatStatus | null>(null);
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [models, setModels] = useState<string[] | null>(null);
  const [message, setMessage] = useState<{ text: string; variant: "info" | "warning" } | null>(null);
  const [busy, setBusy] = useState<"models" | "save" | null>(null);

  useEffect(() => {
    aiChatApi.config()
      .then((next) => { setStatus(next); setBaseUrl(next.baseUrl); setModel(next.model); })
      .catch((error) => setMessage({ text: aiChatErrorMessage(t, error, ""), variant: "warning" }));
  }, [t]);

  const loadModels = async () => {
    setBusy("models"); setMessage(null);
    try {
      const result = await aiChatApi.models(baseUrl);
      setModels(result.models);
      if (!result.models.includes(model) && result.models.length > 0) setModel(result.models[0]);
      setMessage(result.models.length > 0
        ? { text: t("aiChatModelsFound", { count: result.models.length }), variant: "info" }
        : { text: t("aiChatNoModels"), variant: "warning" });
    } catch (error) {
      setModels(null);
      setMessage({ text: aiChatErrorMessage(t, error, baseUrl), variant: "warning" });
    } finally { setBusy(null); }
  };

  const save = async () => {
    setBusy("save"); setMessage(null);
    try {
      const next = await aiChatApi.updateConfig({ baseUrl, model });
      setStatus(next); setBaseUrl(next.baseUrl); setModel(next.model);
      setMessage({ text: t("aiChatSaved"), variant: "info" });
    } catch (error) {
      setMessage({ text: aiChatErrorMessage(t, error, baseUrl), variant: "warning" });
    } finally { setBusy(null); }
  };

  // Until models are loaded, offer the saved model so the current choice stays visible.
  const modelOptions = (models ?? (model ? [model] : [])).map((id) => ({ value: id, label: id }));
  const unchanged = status !== null && baseUrl.trim() === status.baseUrl && model === status.model;

  return <SettingsSection title={t("aiChatSettingsTitle")} description={t("aiChatSettingsDescription")}>
    {message && <Alert variant={message.variant}>{message.text}</Alert>}
    <SettingRow label={t("aiChatServerUrl")} description="http://192.168.1.20:1234">
      <Field>
        <Input
          aria-label={t("aiChatServerUrl")}
          type="url"
          value={baseUrl}
          disabled={!canManage || busy !== null}
          onChange={(event) => { setBaseUrl(event.target.value); setModels(null); }}
          placeholder="http://192.168.1.20:1234"
        />
      </Field>
    </SettingRow>
    <SettingRow label={t("aiChatModel")} description={models === null ? t("aiChatLoadModelsHint") : t("aiChatModelHint")}>
      <SelectMenu
        label={t("aiChatModel")}
        value={model}
        options={modelOptions}
        onChange={setModel}
        placeholder={t("aiChatChooseModel")}
        disabled={!canManage || busy !== null || modelOptions.length === 0}
      />
    </SettingRow>
    <FormActions>
      <Button disabled={!canManage || busy !== null || !baseUrl.trim()} onClick={() => void loadModels()}>
        {busy === "models" ? "…" : t("aiChatLoadModels")}
      </Button>
      <Button variant="primary" disabled={!canManage || busy !== null || !baseUrl.trim() || !model || unchanged} onClick={() => void save()}>
        {busy === "save" ? "…" : t("save")}
      </Button>
    </FormActions>
  </SettingsSection>;
}
