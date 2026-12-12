import { AiChatPanel } from "../components/aiChat/AiChatPanel";
import { PageHeader } from "../components/ui";
import { useI18n } from "../i18n";
import { useDocumentTitle } from "../useDocumentTitle";
import "./AiChatPage.css";

export default function AiChatPage({ isAdmin }: { isAdmin: boolean }) {
  const { t } = useI18n();
  useDocumentTitle(t("navAiChat"));
  return <div className="ai-chat-page">
    <PageHeader title={t("navAiChat")} />
    <AiChatPanel isAdmin={isAdmin} />
  </div>;
}
