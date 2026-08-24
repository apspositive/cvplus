/**
 * Central zustand store for the CVgood web app.
 *
 * The store is decomposed into per-domain slices in `./slices/*` (one file per
 * domain: auth, projects, current, editor, preview, sections, versioning,
 * source control, publishing, messaging, ai, cloud, ui). This file only merges
 * them; `./slices/types.ts` owns the shared types and the full `CVgoodStore`
 * shape. Every slice's `set`/`get` are typed against that full shape, so
 * slices can cross-call each other (e.g. the editor slice reloads the working
 * tree after a save) — the merge completes before any action can run.
 *
 * All server communication goes through src/api/client.ts.
 */
import { create } from "zustand";
import { authSlice } from "./slices/auth";
import { projectsSlice } from "./slices/projects";
import { currentSlice } from "./slices/current";
import { editorSlice } from "./slices/editor";
import { previewSlice } from "./slices/preview";
import { sectionsSlice } from "./slices/sections";
import { versioningSlice } from "./slices/versioning";
import { sourceControlSlice } from "./slices/sourceControl";
import { publishingSlice } from "./slices/publishing";
import { messagingSlice } from "./slices/messaging";
import { aiSlice } from "./slices/ai";
import { cloudSlice } from "./slices/cloud";
import { uiSlice } from "./slices/ui";
import type { CVgoodStore } from "./slices/types";

export type {
  ConfirmState,
  CVgoodStore,
  FileDiff,
  PublishedView,
  SaveStatus,
  ToastItem,
} from "./slices/types";

export const useStore = create<CVgoodStore>()((...args) => ({
  ...authSlice(...args),
  ...projectsSlice(...args),
  ...currentSlice(...args),
  ...editorSlice(...args),
  ...previewSlice(...args),
  ...sectionsSlice(...args),
  ...versioningSlice(...args),
  ...sourceControlSlice(...args),
  ...publishingSlice(...args),
  ...messagingSlice(...args),
  ...aiSlice(...args),
  ...cloudSlice(...args),
  ...uiSlice(...args),
}));
