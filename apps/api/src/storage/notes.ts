import fs from "node:fs";
import path from "node:path";
import type { HrNote } from "@cvgood/shared";
import { HttpError } from "../utils/errors";
import { newId } from "../utils/ids";
import { projectDir } from "./storage";

/**
 * HR notes attached to a candidate's CV. Notes are strictly per-author: each
 * HR sees and manages only their own notes, and notes are never exposed to the
 * candidate.
 */

function notesDir(projectId: string): string {
  return path.join(projectDir(projectId), "notes");
}

function notesFile(projectId: string, authorId: string): string {
  return path.join(notesDir(projectId), `${authorId}.jsonl`);
}

export function addNote(projectId: string, authorId: string, text: string): HrNote {
  const clean = (text ?? "").trim();
  if (!clean) throw new HttpError(400, "Note text is required");
  const note: HrNote = {
    id: newId(),
    projectId,
    text: clean,
    authorId,
    createdAt: new Date().toISOString(),
  };
  const file = notesFile(projectId, authorId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(note)}\n`);
  return note;
}

export function listNotes(projectId: string, authorId: string): HrNote[] {
  const file = notesFile(projectId, authorId);
  if (!fs.existsSync(file)) return [];
  const notes: HrNote[] = [];
  for (const line of fs.readFileSync(file, "utf8").split("\n").filter(Boolean)) {
    try {
      notes.push(JSON.parse(line) as HrNote);
    } catch {
      // skip corrupt lines
    }
  }
  return notes.reverse();
}

export function countNotes(projectId: string, authorId: string): number {
  return listNotes(projectId, authorId).length;
}

export function deleteNote(projectId: string, authorId: string, noteId: string): void {
  const file = notesFile(projectId, authorId);
  if (!fs.existsSync(file)) throw new HttpError(404, "Note not found");
  const lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
  const kept = lines.filter((line) => {
    try {
      return (JSON.parse(line) as HrNote).id !== noteId;
    } catch {
      return true;
    }
  });
  if (kept.length === lines.length) throw new HttpError(404, "Note not found");
  fs.writeFileSync(file, kept.length ? `${kept.join("\n")}\n` : "");
}
