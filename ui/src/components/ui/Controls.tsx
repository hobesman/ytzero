import { forwardRef, useState, type InputHTMLAttributes, type PointerEvent, type ReactNode } from "react";
import { Check, Minus, X } from "lucide-react";
import { SliderTouch } from "./sliderTouch";
import { cx } from "./utils";
import "./Controls.css";

export function Checkbox({ label, description, className, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { label: ReactNode; description?: ReactNode }) {
  return <label className={cx("ui-checkbox", props.disabled && "ui-checkbox--disabled", className)}>
    <input type="checkbox" {...props} />
    <span className="ui-checkbox__control" aria-hidden="true"><Check /></span>
    <span className="ui-checkbox__copy"><span className="ui-checkbox__label">{label}</span>{description && <span className="ui-control-description">{description}</span>}</span>
  </label>;
}

export function Switch({ checked, onCheckedChange, label, description, disabled, className, ariaLabel }: { checked: boolean; onCheckedChange: (checked: boolean) => void; label?: ReactNode; description?: ReactNode; disabled?: boolean; className?: string; ariaLabel?: string }) {
  const control = <button type="button" role="switch" aria-checked={checked} aria-label={ariaLabel} disabled={disabled} className={cx("ui-switch", !label && className, checked && "ui-switch--checked")} onClick={() => onCheckedChange(!checked)}><span className="ui-switch__thumb" /></button>;
  if (!label) return control;
  return <div className={cx("ui-labeled-control", className)}><span><span className="ui-control-label">{label}</span>{description && <span className="ui-control-description">{description}</span>}</span>{control}</div>;
}

export type TriStateSwitchValue = "inherit" | "allow" | "deny";

/** A compact, explicit three-way control for an inherited boolean decision. */
export function TriStateSwitch({ value, onChange, labels, disabled, className, ariaLabel, showLabels = true, showInherit = true }: {
  value: TriStateSwitchValue;
  onChange: (value: TriStateSwitchValue) => void;
  labels: Record<TriStateSwitchValue, string>;
  disabled?: boolean;
  className?: string;
  ariaLabel: string;
  showLabels?: boolean;
  showInherit?: boolean;
}) {
  const options = [
    { value: "inherit", icon: <Minus /> },
    { value: "allow", icon: <Check /> },
    { value: "deny", icon: <X /> },
  ] as const;
  const visibleOptions = showInherit ? options : options.filter((option) => option.value !== "inherit");
  return <div className={cx("ui-tristate-switch", !showInherit && "ui-tristate-switch--binary", className)} role="radiogroup" aria-label={ariaLabel}>
    {visibleOptions.map((option) => <button
      key={option.value}
      type="button"
      role="radio"
      aria-checked={value === option.value}
      disabled={disabled}
      title={labels[option.value]}
      className={cx("ui-tristate-switch__option", `ui-tristate-switch__option--${option.value}`, value === option.value && "ui-tristate-switch__option--active")}
      onClick={() => onChange(option.value)}
    >{option.icon}{showLabels && <span>{labels[option.value]}</span>}</button>)}
  </div>;
}

export interface SliderProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "onChange"> {
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}

/** Where a pointer is, in screen distances: a phone showing the desktop site shrinks the page. */
function onScreen(event: PointerEvent): [number, number] {
  const scale = window.visualViewport?.scale ?? 1;
  return [event.clientX * scale, event.clientY * scale];
}

/** A range input. On a touchscreen it moves only for a slide along it or a tap, not for a finger that scrolls past. */
export const Slider = forwardRef<HTMLInputElement, SliderProps>(function Slider({ value, min, max, onChange, className, style, onPointerDown, onPointerMove, onPointerUp, onPointerCancel, ...props }, ref) {
  const progress = ((value - min) / Math.max(1, max - min)) * 100;
  const [touch] = useState(() => new SliderTouch());
  return <input ref={ref} type="range" min={min} max={max} value={value} className={cx("ui-slider", className)} style={{ "--ui-slider-progress": `${progress}%`, ...style } as React.CSSProperties} {...props}
    onChange={(event) => { const next = Number(event.target.value); if (touch.change(next)) onChange(next); }}
    onPointerDown={(event) => { if (event.pointerType === "touch") touch.down(event.pointerId, ...onScreen(event)); onPointerDown?.(event); }}
    onPointerMove={(event) => { touch.move(event.pointerId, ...onScreen(event)); onPointerMove?.(event); }}
    onPointerUp={(event) => { const held = touch.up(event.pointerId); if (held !== null) onChange(held); onPointerUp?.(event); }}
    onPointerCancel={(event) => { touch.cancel(event.pointerId); onPointerCancel?.(event); }} />;
});
