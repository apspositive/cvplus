import { useEffect, useRef, useState } from "react";
import type { HTMLAttributes, KeyboardEvent, PointerEvent as ReactPointerEvent } from "react";

export interface ResizeHandleProps extends Omit<HTMLAttributes<HTMLDivElement>, "onDrag"> {
  /** vertical resizes a column width; horizontal a row height. */
  orientation?: "vertical" | "horizontal";
  /** Accessibility label for the separator (e.g. "Resize explorer column"). */
  label?: string;
  /** Called when a drag begins (pointer down, left button). */
  onResizeStart?: () => void;
  /** Called on every pointer move while dragging, with the delta from the start. */
  onResize?: (delta: number) => void;
  /** Called once when the drag ends (pointer up / cancel / unmount mid-drag). */
  onResizeEnd?: () => void;
  /** Keyboard stepping: boundary moves one step (+1 right/down, -1 left/up). */
  onStep?: (dir: 1 | -1) => void;
}

/**
 * Splitter between two panes. It is intentionally dumb: it reports drag deltas
 * (pointer) or step directions (keyboard) to the parent, which applies and
 * persists the resulting width. Styling comes from `@cvgood/ui/styles.css`
 * (`.resize-handle`); the `.resizing` class is toggled while dragging so the
 * grip can be highlighted and the document text is not selected mid-drag.
 */
export default function ResizeHandle({
  orientation = "vertical",
  label = "Resize",
  onResizeStart,
  onResize,
  onResizeEnd,
  onStep,
  className,
  ...rest
}: ResizeHandleProps) {
  const dragging = useRef(false);
  const origin = useRef(0);
  const [active, setActive] = useState(false);

  const axis = orientation === "vertical" ? "clientX" : "clientY";

  const begin = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    dragging.current = true;
    origin.current = e[axis];
    setActive(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Some engines / test environments don't implement pointer capture —
      // the drag still works while the pointer stays over the handle.
    }
    document.body.classList.add("resizing");
    onResizeStart?.();
  };

  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    onResize?.(e[axis] - origin.current);
  };

  const end = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    dragging.current = false;
    setActive(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // same as begin — pointer capture is optional
    }
    document.body.classList.remove("resizing");
    onResizeEnd?.();
  };

  /* If the handle unmounts mid-drag, release the global drag state. */
  useEffect(() => {
    return () => {
      if (dragging.current) {
        document.body.classList.remove("resizing");
        onResizeEnd?.();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!onStep) return;
    let dir: 1 | -1 | null = null;
    if (orientation === "vertical") {
      if (e.key === "ArrowRight") dir = 1;
      else if (e.key === "ArrowLeft") dir = -1;
    } else {
      if (e.key === "ArrowDown") dir = 1;
      else if (e.key === "ArrowUp") dir = -1;
    }
    if (dir === null) return;
    e.preventDefault();
    onStep(dir);
  };

  const classes = [
    "resize-handle",
    orientation === "horizontal" ? "resize-handle-h" : "",
    active ? "resizing" : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      role="separator"
      aria-orientation={orientation}
      aria-label={label}
      tabIndex={0}
      className={classes}
      onPointerDown={begin}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={onKeyDown}
      {...rest}
    />
  );
}
