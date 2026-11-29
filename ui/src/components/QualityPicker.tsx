import { Check, Settings2 } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../i18n";
import { FloatingPopover, Menu, MenuItem, MenuSeparator, ScrollArea } from "./ui";

/**
 * Qualities a direct stream can be asked for (its `q` parameter). "" is the
 * profile's own download quality, "auto" lets the player switch renditions as
 * bandwidth allows, and a height caps the stream there. The server also caps
 * every request at the profile's quality, and direct streams are H.264, which
 * YouTube rarely offers above 1080p, so taller heights are left out.
 */
export const PLAYER_QUALITY_HEIGHTS = ["1080", "720", "480", "360", "240", "144"] as const;
export type PlayerQuality = "" | "auto" | (typeof PLAYER_QUALITY_HEIGHTS)[number];

/** The stream address for a requested quality. */
export function withStreamQuality(src: string, quality: PlayerQuality): string {
  if (!quality) return src;
  return `${src}${src.includes("?") ? "&" : "?"}q=${quality}`;
}

interface QualityPickerProps {
  value: PlayerQuality;
  /** The height of the picture now playing, when known. */
  playingHeight: number | null;
  disabled?: boolean;
  onSelect: (quality: PlayerQuality) => void;
}

export default function QualityPicker({ value, playingHeight, disabled, onSelect }: QualityPickerProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const select = (quality: PlayerQuality) => {
    setOpen(false);
    if (quality !== value) onSelect(quality);
  };
  const item = (quality: PlayerQuality, label: string) => (
    <MenuItem
      key={quality || "default"}
      selected={value === quality}
      onClick={() => select(quality)}
      suffix={<span className="lp-sub-option-status">{value === quality && <Check size={14} />}</span>}
    >
      {label}
    </MenuItem>
  );

  return (
    <div className="lp-sub-menu-wrap">
      <FloatingPopover
        open={open}
        onOpenChange={setOpen}
        align="end"
        className="lp-sub-menu"
        trigger={
          <button className={`lp-btn${value ? " active" : ""}`} aria-label={t("playerQuality")} disabled={disabled}>
            <Settings2 size={19} />
          </button>
        }
      >
        <div className="lp-sub-toggle">
          <span>{t("playerQuality")}</span>
          {playingHeight != null && playingHeight > 0 && <span>{t("playerQualityPlaying", { height: playingHeight })}</span>}
        </div>
        <ScrollArea className="lp-sub-menu-list-wrap" viewportClassName="lp-sub-menu-list">
          <Menu>
            {item("", t("playerQualityDefault"))}
            {item("auto", t("playerQualityAuto"))}
            <MenuSeparator />
            {PLAYER_QUALITY_HEIGHTS.map((height) => item(height, `${height}p`))}
          </Menu>
        </ScrollArea>
      </FloatingPopover>
    </div>
  );
}
