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

beforeAll(() => {
  window.matchMedia = mockMatchMedia();
});
