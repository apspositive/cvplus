import type { HTMLAttributes } from "react";
import type { UserRole } from "@cvgood/shared";

export type BadgeVariant =
  | "default"
  | "muted"
  | "main"
  | "role"
  | "unread"
  | "published"
  | "saved"
  | "notes";

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
  /** Rendered with a role color class when `variant === "role"`. */
  role?: UserRole;
}

const VARIANT_CLASS: Record<BadgeVariant, string> = {
  default: "",
  muted: "badge-muted",
  main: "badge-main",
  role: "badge-role",
  unread: "badge-unread",
  published: "badge-published",
  saved: "badge-saved",
  notes: "badge-notes",
};

/** Small status/label pill. Colors come from the `@cvgood/ui` stylesheet. */
export default function Badge({ variant = "default", role, className, children, ...rest }: BadgeProps) {
  const classes = [
    "badge",
    VARIANT_CLASS[variant],
    role ? `role-${role}` : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <span className={classes} {...rest}>
      {children}
    </span>
  );
}
