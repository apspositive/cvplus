import "@testing-library/jest-dom";

/**
 * jsdom does not implement matchMedia; the theme module and App header rely on
 * it. Default to dark (light query unmatched) and keep a per-test override via
 * `window.matchMedia = mockMatchMedia({ matches: true })`.
 */
export function mockMatchMedia(overrides: { matches?: boolean; media?: string } = {}) {
  const mql = {
    matches: overrides.matches ?? false,
    media: overrides.media ?? "(prefers-color-scheme: light)",
    onchange: null as (() => void) | null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  };
  return vi.fn(() => mql) as unknown as typeof window.matchMedia;
}

/**
 * jsdom does not implement PointerEvent (or pointer capture), so Testing
 * Library's fireEvent.pointer* would fall back to a bare Event and drop
 * clientX / button / pointerId. Provide a MouseEvent subclass so pointer-driven
 * interactions (e.g. the ResizeHandle splitter) behave in tests.
 */
class PointerEventStub extends MouseEvent {
  pointerId: number;
  pointerType: string;

  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 0;
    this.pointerType = init.pointerType ?? "mouse";
  }
}

window.PointerEvent = PointerEventStub as unknown as typeof PointerEvent;

/**
 * jsdom has no layout, so DOM geometry APIs are missing or useless — but
 * CodeMirror's measure cycle calls them (e.g. for widget decorations) and
 * crashes when they are absent, which stalls view updates. Provide empty
 * results so measurements complete harmlessly.
 */
function emptyRect() {
  return {
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: 0,
    height: 0,
    toJSON: () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }),
  };
}
function emptyRectList() {
  return {
    length: 0,
    item: () => null,
    [Symbol.iterator]: function* () {
      /* empty */
    },
  };
}

const rangeProto = window.Range ? window.Range.prototype : null;
if (rangeProto) {
  if (typeof (rangeProto as { getClientRects?: unknown }).getClientRects !== "function") {
    (rangeProto as { getClientRects: () => unknown }).getClientRects = () => emptyRectList();
  }
  if (typeof (rangeProto as { getBoundingClientRect?: unknown }).getBoundingClientRect !== "function") {
    (rangeProto as { getBoundingClientRect: () => unknown }).getBoundingClientRect = () => emptyRect();
  }
}
const textProto = window.Text ? window.Text.prototype : null;
if (textProto) {
  if (typeof (textProto as unknown as { getClientRects?: unknown }).getClientRects !== "function") {
    (textProto as unknown as { getClientRects: () => unknown }).getClientRects = () => emptyRectList();
  }
  if (typeof (textProto as unknown as { getBoundingClientRect?: unknown }).getBoundingClientRect !== "function") {
    (textProto as unknown as { getBoundingClientRect: () => unknown }).getBoundingClientRect = () => emptyRect();
  }
}

beforeAll(() => {
  window.matchMedia = mockMatchMedia();
});
