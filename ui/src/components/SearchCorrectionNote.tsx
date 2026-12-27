import type { SearchCorrection } from "../../../shared/searchCorrection";
import { useI18n } from "../i18n";
import { Button } from "./ui";
import "./SearchCorrectionNote.css";

/**
 * Says that YouTube searched for a different spelling than was typed, with a
 * button that searches for what was typed. Nothing when it searched as asked.
 */
export default function SearchCorrectionNote({ correction, onExact, size = "sm" }: {
  correction: SearchCorrection | null | undefined; onExact: (asked: string) => void; size?: "sm" | "lg";
}) {
  const { t } = useI18n();
  if (!correction) return null;
  return (
    <div className="search-correction" role="status">
      <span className="search-correction__text">{t("searchCorrected", { shown: correction.shown })}</span>
      <Button size={size} onClick={() => onExact(correction.asked)}>{t("searchInsteadFor", { asked: correction.asked })}</Button>
    </div>
  );
}
