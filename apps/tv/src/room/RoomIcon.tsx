import Svg, { Circle, Path } from "react-native-svg";

export type RoomIconName = "timer" | "skipBack" | "skipForward" | "volumeDown" | "volumeUp" | "speaker" | "chevronDown" | "book" | "film";

/** Room mode's glyphs that the music player's set doesn't have. */
export function RoomIcon({ name, color, size = 24 }: { name: RoomIconName; color: string; size?: number }) {
  const stroke = { stroke: color, strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  const svg = (children: React.ReactNode) => <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">{children}</Svg>;
  switch (name) {
    case "timer": return svg(<><Circle cx="12" cy="13.5" r="7.5" {...stroke} /><Path d="M12 13.5V9.5M10 3h4M18.5 6.5l1.5-1.5" {...stroke} /></>);
    // A circular arrow, as players draw "back 30" and "forward 30".
    case "skipBack": return svg(<Path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4v3.5H8" {...stroke} />);
    case "skipForward": return svg(<Path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4v3.5H16" {...stroke} />);
    case "volumeDown": return svg(<><Path d="M4 9.5h3l4.5-4v13L7 14.5H4z" {...stroke} /><Path d="M15.5 12h4" {...stroke} /></>);
    case "volumeUp": return svg(<><Path d="M4 9.5h3l4.5-4v13L7 14.5H4z" {...stroke} /><Path d="M15.5 12h5M18 9.5v5" {...stroke} /></>);
    case "speaker": return svg(<><Path d="M7 3h10a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z" {...stroke} /><Circle cx="12" cy="14.5" r="3" {...stroke} /><Circle cx="12" cy="7.5" r="0.8" fill={color} /></>);
    case "chevronDown": return svg(<Path d="m7 10 5 5 5-5" {...stroke} />);
    // An open book and a strip of film, as the tablet's Books and Plex tabs draw them.
    case "book": return svg(<Path d="M12 7v14M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3Z" {...stroke} />);
    case "film": return svg(<><Path d="M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" {...stroke} /><Path d="M7 3v18M17 3v18M3 7.5h4M3 12h18M3 16.5h4M17 16.5h4M17 7.5h4" {...stroke} /></>);
  }
}
