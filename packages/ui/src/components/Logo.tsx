/**
 * CV Plus logo — an accent tile with a document sheet and a checkmark (the
 * "CV" motif). Inline SVG so the tile follows the active theme via
 * `var(--accent)` (works in both light and dark palettes).
 */
export default function Logo({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      className={className}
      role="img"
      aria-label="CV Plus logo"
    >
      <rect width="32" height="32" rx="7" fill="var(--accent)" />
      {/* document sheet */}
      <path
        d="M10.5 8.5h7.2l3.8 3.8v11.4a1.8 1.8 0 0 1-1.8 1.8h-9.2a1.8 1.8 0 0 1-1.8-1.8V10.3a1.8 1.8 0 0 1 1.8-1.8z"
        fill="#fff"
      />
      {/* folded corner */}
      <path d="M17.7 8.5v3.8h3.8" fill="none" stroke="var(--accent)" strokeWidth="1.8" />
      {/* checkmark */}
      <path
        d="M12.6 17.6l2.4 2.4 4.4-4.8"
        fill="none"
        stroke="var(--accent)"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
