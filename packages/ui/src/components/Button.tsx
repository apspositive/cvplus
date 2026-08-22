import type { ButtonHTMLAttributes } from "react";

export type ButtonVariant = "primary" | "secondary" | "danger";
export type ButtonSize = "md" | "sm" | "xs";

const VARIANTS: Record<ButtonVariant, string> = {
  primary: "btn-primary",
  secondary: "",
  danger: "btn-danger",
};

const SIZES: Record<ButtonSize, string> = {
  md: "",
  sm: "btn-sm",
  xs: "btn-xs",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  block?: boolean;
}

/**
 * The primary action control. Styling comes from the `@cvgood/ui` stylesheet
 * (`btn` + variant/size classes), which encodes readable disabled states and
 * theme-token colors.
 */
export default function Button({
  variant = "secondary",
  size = "md",
  block,
  className,
  type = "button",
  ...rest
}: ButtonProps) {
  const classes = ["btn", VARIANTS[variant], SIZES[size], block ? "btn-block" : "", className ?? ""]
    .filter(Boolean)
    .join(" ");
  return <button type={type} className={classes} {...rest} />;
}
