import { ApiError } from "../../apiHttp";
import { AiChatStreamError } from "../../aiChatApi";
import type { I18nKey } from "../../i18n";

type Translate = (key: I18nKey, params?: Record<string, string | number>) => string;

function errorCode(error: unknown): string {
  if (error instanceof AiChatStreamError || error instanceof ApiError) return error.code ?? "";
  // A bare `{ code }`, such as the access code the config endpoint reports.
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : "";
}

/** One line saying what went wrong; the server's own wording is the detail. */
export function aiChatErrorMessage(t: Translate, error: unknown, baseUrl: string): string {
  const url = (error instanceof AiChatStreamError && error.baseUrl) || baseUrl;
  switch (errorCode(error)) {
    case "aichat_unreachable": return t("aiChatErrorUnreachable", { url });
    case "aichat_timeout": return t("aiChatErrorTimeout", { url });
    case "aichat_upstream_error": return t("aiChatErrorUpstream", { url });
    case "aichat_not_configured": return t("aiChatNotConfiguredTitle");
    case "aichat_child_blocked": return t("aiChatChildBlocked");
    case "aichat_disabled": return t("aiChatDisabled");
    case "aichat_invalid_config": return t("aiChatErrorInvalidUrl");
    case "aichat_invalid_messages": return t("aiChatErrorTooLong");
    case "aichat_no_vision_model": return t("aiChatErrorNoVisionModel");
    case "aichat_invalid_mode": return t("aiChatErrorInvalidMode");
    default: return t("aiChatErrorGeneric");
  }
}

/** The server's technical message, shown on request under the summary. */
export function aiChatErrorDetail(error: unknown): string {
  return error instanceof Error ? error.message : String(error ?? "");
}
