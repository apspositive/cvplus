import type { HTMLAttributes } from "react";

export interface ChipProps extends HTMLAttributes<HTMLSpanElement> {}

/** Pill-shaped label chip (auto-tags, status labels). */
export default function Chip({ className, children, ...rest }: ChipProps) {
  return (
    <span className={`chip chip-static ${className ?? ""}`.trim()} {...rest}>
      {children}
    </span>
  );
}
