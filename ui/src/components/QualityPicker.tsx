import { Check, Settings2 } from "lucide-react";
import { useEffect, useState } from "react";
import { browserAv1Height, type Av1Height } from "../av1Playback";
import { useI18n } from "../i18n";
import { Badge, FloatingPopover, Menu, MenuItem, MenuSeparator, ScrollArea } from "./ui";
import "./QualityPicker.css";

/**
 * Qualities a direct stream can be asked for (its `q` parameter). "" is the
 * profile's own download quality, "auto" lets the player switch renditions as
 * bandwidth allows, and a height asks for that height (or the nearest below
 * it), whatever the profile's download quality. Up to 1080p direct streams are
 * H.264; 1440p and 2160p are AV1 (YouTube offers no H.264 that tall), so they
 * are listed only where the browser decodes AV1 smoothly at that height.
 */
export const PLAYER_QUALITY_HEIGHTS = ["1080", "720", "480", "360", "240", "144"] as const;
export const PLAYER_AV1_QUALITY_HEIGHTS = ["2160", "1440"] as const;
export type PlayerQuality = "" | "auto"
  | (typeof PLAYER_QUALITY_HEIGHTS)[number]
  | (typeof PLAYER_AV1_QUALITY_HEIGHTS)[number];

/** The AV1 heights to offer when the browser decodes AV1 smoothly up to `av1Height`. */
export function av1QualityHeights(av1Height: Av1Height | null): Array<(typeof PLAYER_AV1_QUALITY_HEIGHTS)[number]> {
  return av1Height == null ? [] : PLAYER_AV1_QUALITY_HEIGHTS.filter((height) => Number(height) <= av1Height);
}

function useAv1Height(): Av1Height | null {
  const [height, setHeight] = useState<Av1Height | null>(null);
  useEffect(() => {
    let current = true;
    void browserAv1Height().then((result) => { if (current) setHeight(result); });
    return () => { current = false; };
  }, []);
  return height;
}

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
  const av1Heights = av1QualityHeights(useAv1Height());
  const select = (quality: PlayerQuality) => {
    setOpen(false);
    if (quality !== value) onSelect(quality);
  };
  const item = (quality: PlayerQuality, label: string, badge?: string) => (
    <MenuItem
      key={quality || "default"}
      selected={value === quality}
      onClick={() => select(quality)}
      suffix={<span className="lp-sub-option-status">{value === quality && <Check size={14} />}</span>}
    >
      {label}
      {badge && <Badge size="sm" className="quality-picker-codec">{badge}</Badge>}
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
            {av1Heights.map((height) => item(height, `${height}p`, "AV1"))}
            {PLAYER_QUALITY_HEIGHTS.map((height) => item(height, `${height}p`))}
          </Menu>
        </ScrollArea>
        {av1Heights.length > 0 && <p className="quality-picker-note">{t("playerQualityAv1Note")}</p>}
      </FloatingPopover>
    </div>
  );
}
