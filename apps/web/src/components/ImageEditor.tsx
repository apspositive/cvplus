import { useCallback, useEffect, useRef, useState } from "react";
import { useStore } from "../store/useStore";
import { imageRawUrl, overwriteFile } from "../api/client";
import { t } from "../i18n";

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Filter presets — each maps to a CSS filter string applied on the canvas. */
const FILTERS: Record<string, string> = {
  original: "",
  grayscale: "grayscale(1)",
  sepia: "sepia(0.85)",
  vivid: "saturate(1.5) contrast(1.08)",
  fade: "contrast(0.85) brightness(1.12) saturate(0.8)",
  warm: "sepia(0.25) saturate(1.3) hue-rotate(-10deg)",
  cool: "saturate(1.1) hue-rotate(15deg) brightness(0.95)",
};
const FILTER_NAMES = Object.keys(FILTERS);

/** Display labels for the filter presets. */
function filterLabel(key: string): string {
  switch (key) {
    case "original":
      return t("Original");
    case "grayscale":
      return t("Grayscale");
    case "sepia":
      return t("Sepia");
    case "vivid":
      return t("Vivid");
    case "fade":
      return t("Fade");
    case "warm":
      return t("Warm");
    case "cool":
      return t("Cool");
    default:
      return key;
  }
}

/** Largest preview dimension (the saved image keeps its full resolution). */
const MAX_DISP = 520;

function mimeForPath(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  return "image/png";
}

/** Size of the image after `rotation` (90° steps). */
function rotatedSize(img: { naturalWidth: number; naturalHeight: number }, rotation: number): { w: number; h: number } {
  return rotation % 180 === 0
    ? { w: img.naturalWidth, h: img.naturalHeight }
    : { w: img.naturalHeight, h: img.naturalWidth };
}

/** Draw the image rotated by `rotation` degrees into a `boxW × boxH` canvas. */
function drawRotated(
  ctx: CanvasRenderingContext2D,
  img: CanvasImageSource,
  rotation: number,
  boxW: number,
  boxH: number,
): void {
  const rot = rotation % 360;
  if (rot === 0) {
    ctx.drawImage(img, 0, 0, boxW, boxH);
    return;
  }
  ctx.save();
  ctx.translate(boxW / 2, boxH / 2);
  ctx.rotate((rot * Math.PI) / 180);
  const dw = rot % 180 === 0 ? boxW : boxH;
  const dh = rot % 180 === 0 ? boxH : boxW;
  ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
  ctx.restore();
}

interface Props {
  projectId: string;
  /** Stored file path, e.g. "assets/photo.png". */
  path: string;
  name: string;
  /** Called after a successful apply so callers can bust image caches. */
  onApply?: () => void;
  /** Cache-busting value appended to the raw URL (bump after each apply). */
  cacheKey?: number;
}

/**
 * Inline image editor shown in the editor window whenever an image asset is
 * opened (no popup): rotate (90° steps), crop (drag a rectangle), resize
 * (width/height, aspect lock) and filter presets. Edits are rendered on a
 * canvas and written back over the original file (`overwriteFile`), so
 * document references keep working. Every apply is recorded in version
 * history, and the editor stays open — the applied result becomes the new
 * base for the next edit.
 */
export default function ImageEditor({ projectId, path, name, onApply, cacheKey }: Props) {
  const addToast = useStore((s) => s.addToast);
  const refreshFiles = useStore((s) => s.refreshFiles);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  /* Crop-drag anchor (canvas draw coords) while the pointer is down. */
  const dragRef = useRef<{ x: number; y: number } | null>(null);

  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [loadError, setLoadError] = useState("");
  const [rotation, setRotation] = useState(0);
  const [crop, setCrop] = useState<Rect | null>(null);
  const [cropMode, setCropMode] = useState(false);
  /* Selection being dragged (canvas draw coords). */
  const [selRect, setSelRect] = useState<Rect | null>(null);
  const [outW, setOutW] = useState(0);
  const [outH, setOutH] = useState(0);
  const [lockAspect, setLockAspect] = useState(true);
  const [filter, setFilter] = useState("original");
  const [saving, setSaving] = useState(false);

  /* Load the current bytes of the file. */
  useEffect(() => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => {
      setImg(image);
      setOutW(image.naturalWidth);
      setOutH(image.naturalHeight);
    };
    image.onerror = () => setLoadError(t("Failed to load image"));
    image.src = `${imageRawUrl(projectId, path)}${cacheKey ? `?v=${cacheKey}` : ""}`;
    return () => {
      image.onload = null;
      image.onerror = null;
    };
  }, [projectId, path, t, cacheKey]);

  /* Re-render the preview whenever any editing state changes. */
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || !img) return;
    const { w: baseW, h: baseH } = rotatedSize(img, rotation);
    const area = cropMode ? { x: 0, y: 0, w: baseW, h: baseH } : (crop ?? { x: 0, y: 0, w: baseW, h: baseH });
    const scale = Math.min(1, MAX_DISP / area.w, MAX_DISP / area.h);
    canvas.width = Math.max(1, Math.round(area.w * scale));
    canvas.height = Math.max(1, Math.round(area.h * scale));
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.filter = FILTERS[filter] ?? "";
    ctx.save();
    ctx.scale(scale, scale);
    ctx.translate(-area.x, -area.y);
    drawRotated(ctx, img, rotation, baseW, baseH);
    ctx.restore();
    ctx.filter = "none";
    // Crop selection overlay (drawn while dragging in crop mode).
    if (cropMode && selRect && selRect.w > 1 && selRect.h > 1) {
      ctx.fillStyle = "rgba(0,0,0,0.35)";
      ctx.fillRect(0, 0, canvas.width, selRect.y);
      ctx.fillRect(0, selRect.y + selRect.h, canvas.width, canvas.height - selRect.y - selRect.h);
      ctx.fillRect(0, selRect.y, selRect.x, selRect.h);
      ctx.fillRect(selRect.x + selRect.w, selRect.y, canvas.width - selRect.x - selRect.w, selRect.h);
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 1;
      ctx.strokeRect(selRect.x + 0.5, selRect.y + 0.5, selRect.w - 1, selRect.h - 1);
    }
  }, [img, rotation, crop, cropMode, selRect, filter]);

  const resetAll = useCallback(() => {
    setRotation(0);
    setCrop(null);
    setCropMode(false);
    setSelRect(null);
    setFilter("original");
    if (img) {
      setOutW(img.naturalWidth);
      setOutH(img.naturalHeight);
    }
  }, [img]);

  /* Crop selection: drag on the canvas in crop mode. */
  const canvasToDraw = (e: React.MouseEvent<HTMLCanvasElement>): { x: number; y: number } => {
    const canvas = canvasRef.current;
    const rect = canvas!.getBoundingClientRect();
    const k = canvas!.width / Math.max(1, rect.width);
    return { x: (e.clientX - rect.left) * k, y: (e.clientY - rect.top) * k };
  };
  const onCanvasMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!cropMode || !canvasRef.current) return;
    const p = canvasToDraw(e);
    dragRef.current = p;
    setSelRect({ x: p.x, y: p.y, w: 0, h: 0 });
  };
  const onCanvasMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const anchor = dragRef.current;
    if (!cropMode || !anchor || !canvasRef.current) return;
    const p = canvasToDraw(e);
    setSelRect({
      x: Math.min(anchor.x, p.x),
      y: Math.min(anchor.y, p.y),
      w: Math.abs(p.x - anchor.x),
      h: Math.abs(p.y - anchor.y),
    });
  };
  const onCanvasMouseUp = () => {
    if (!cropMode || !dragRef.current || !canvasRef.current || !img) return;
    dragRef.current = null;
    const canvas = canvasRef.current;
    if (!selRect || selRect.w < 4 || selRect.h < 4) {
      setSelRect(null);
      return; // a click without a real drag keeps the current crop
    }
    const { w: baseW, h: baseH } = rotatedSize(img, rotation);
    const k = canvas.width / baseW; // display → source scale (crop mode shows the full image)
    const clamp = (v: number, max: number) => Math.max(0, Math.min(max, v));
    const src = {
      x: clamp(Math.round(selRect.x / k), baseW - 1),
      y: clamp(Math.round(selRect.y / k), baseH - 1),
      w: clamp(Math.round(selRect.w / k), baseW),
      h: clamp(Math.round(selRect.h / k), baseH),
    };
    src.w = Math.min(src.w, baseW - src.x);
    src.h = Math.min(src.h, baseH - src.y);
    if (src.w > 0 && src.h > 0) {
      setCrop(src);
      setOutW(src.w);
      setOutH(src.h);
    }
    setCropMode(false);
    setSelRect(null);
  };

  const changeWidth = (raw: string) => {
    const w = Math.max(1, Number(raw) || 1);
    setOutW(w);
    if (lockAspect && img) {
      const { w: baseW, h: baseH } = rotatedSize(img, rotation);
      const areaH = crop ? crop.h : baseH;
      const areaW = crop ? crop.w : baseW;
      setOutH(Math.max(1, Math.round((w * areaH) / areaW)));
    }
  };
  const changeHeight = (raw: string) => {
    const h = Math.max(1, Number(raw) || 1);
    setOutH(h);
    if (lockAspect && img) {
      const { w: baseW, h: baseH } = rotatedSize(img, rotation);
      const areaH = crop ? crop.h : baseH;
      const areaW = crop ? crop.w : baseW;
      setOutW(Math.max(1, Math.round((h * areaW) / areaH)));
    }
  };

  const onApplyEdit = async () => {
    if (!img) return;
    const { w: baseW, h: baseH } = rotatedSize(img, rotation);
    const area = crop ?? { x: 0, y: 0, w: baseW, h: baseH };
    const w = Math.max(1, Math.round(outW || area.w));
    const h = Math.max(1, Math.round(outH || area.h));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");
    ctx.filter = FILTERS[filter] ?? "";
    ctx.save();
    ctx.scale(w / area.w, h / area.h);
    ctx.translate(-area.x, -area.y);
    drawRotated(ctx, img, rotation, baseW, baseH);
    ctx.restore();
    setSaving(true);
    try {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mimeForPath(name), 0.92));
      if (!blob) throw new Error(t("Failed to save the edited image"));
      await overwriteFile(projectId, path, blob, name);
      await refreshFiles();
      addToast("success", t("Image edited — {name}", { name }));
      // The applied result becomes the new base: reset the edit state so the
      // next edit starts fresh from the stored file (the caller may also
      // remount us via `key` to reload the new bytes).
      resetAll();
      onApply?.();
    } catch (err) {
      addToast("error", err instanceof Error ? err.message : t("Failed to save the edited image"));
    } finally {
      setSaving(false);
    }
  };

  const hasCrop = crop !== null;

  return (
    <div className="image-editor">
      <div className="image-editor-preview">
        {loadError ? (
          <p className="empty-hint">{loadError}</p>
        ) : img ? (
          <canvas
            ref={canvasRef}
            className={`image-editor-canvas ${cropMode ? "image-editor-cropping" : ""}`}
            onMouseDown={onCanvasMouseDown}
            onMouseMove={onCanvasMouseMove}
            onMouseUp={onCanvasMouseUp}
            onMouseLeave={() => {
              dragRef.current = null;
            }}
          />
        ) : (
          <p className="empty-hint">{t("Loading…")}</p>
        )}
        {img && cropMode && <p className="image-editor-hint">{t("Drag to select the crop area")}</p>}
      </div>

      {img && (
        <div className="image-editor-tools">
          <div className="image-editor-toolbar">
            <button
              className="btn btn-sm"
              onClick={() => setRotation((r) => (r + 270) % 360)}
              title={t("Rotate left")}
              aria-label={t("Rotate left")}
            >
              ⟲
            </button>
            <button
              className="btn btn-sm"
              onClick={() => setRotation((r) => (r + 90) % 360)}
              title={t("Rotate right")}
              aria-label={t("Rotate right")}
            >
              ⟳
            </button>
            <button
              className={`btn btn-sm ${cropMode ? "btn-active" : ""}`}
              onClick={() => {
                setCropMode((v) => !v);
                setSelRect(null);
              }}
            >
              {t("Crop")}
            </button>
            <button className="btn btn-sm" onClick={() => setCrop(null)} disabled={!hasCrop}>
              {t("Clear crop")}
            </button>
            <button className="btn btn-sm" onClick={resetAll}>
              {t("Reset")}
            </button>
          </div>

          <div className="image-editor-row">
            <label className="image-editor-field">
              {t("Width")}
              <input type="number" min={1} value={outW || ""} onChange={(e) => changeWidth(e.target.value)} />
            </label>
            <label className="image-editor-field">
              {t("Height")}
              <input type="number" min={1} value={outH || ""} onChange={(e) => changeHeight(e.target.value)} />
            </label>
            <label className="image-editor-check">
              <input type="checkbox" checked={lockAspect} onChange={(e) => setLockAspect(e.target.checked)} />
              {t("Lock aspect ratio")}
            </label>
          </div>

          <div className="image-editor-row image-editor-filters">
            <span className="image-editor-label">{t("Filters")}</span>
            <div className="chips">
              {FILTER_NAMES.map((key) => (
                <button
                  key={key}
                  className={`chip ${filter === key ? "chip-active" : ""}`}
                  onClick={() => setFilter(key)}
                  aria-pressed={filter === key}
                >
                  {filterLabel(key)}
                </button>
              ))}
            </div>
          </div>

          <div className="modal-actions">
            <button className="btn btn-primary" onClick={() => void onApplyEdit()} disabled={saving}>
              {saving ? t("Applying…") : t("Apply")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
