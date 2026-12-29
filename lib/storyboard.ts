export type Camera = "wide" | "medium" | "close";
export type Movement = "static" | "pan" | "track";
export type Pose = "stand" | "run" | "reach" | "sit";
export type Shot = {
  id: string;
  title: string;
  action: string;
  dialogue: string;
  speaker: string;
  source: string;
  scene: string;
  camera: Camera;
  movement: Movement;
  duration: number;
  pose: Pose;
  image?: string;
  sketch?: string;
  /** 1-based lines in the original script that produced this shot. */
  sourceStartLine?: number;
  sourceEndLine?: number;
};
export type Project = {
  version: 1;
  id: string;
  title: string;
  mode: "board" | "script" | "maker";
  shots: Shot[];
  updatedAt: string;
};

const HEADING = /^(INT\.|EXT\.|INT\/EXT\.|I\/E\.|EST\.)/i;
const SPEAKER = /^[A-Z][A-Z0-9 .'-]{1,28}$/;
const CAMERAS: Camera[] = ["wide", "medium", "close"];
const MOVEMENTS: Movement[] = ["static", "pan", "track"];
const POSES: Pose[] = ["stand", "run", "reach", "sit"];

export function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}
export function clampDuration(n: number): number {
  return Math.min(60, Math.max(0.5, Math.round(n * 2) / 2));
}
export function words(text: string): number {
  return (text.trim().match(/\S+/g) ?? []).length;
}
export function estimateDuration(action: string, dialogue: string): number {
  const w = words(action) + words(dialogue);
  return clampDuration(Math.max(1.5, w / 2.4 + 0.8));
}
export function cameraFor(text: string, index: number): Camera {
  const t = text.toLowerCase();
  if (/(eye|face|hand|lamp|letter|coin|close|whisper|tear)/.test(t)) return "close";
  if (/(street|platform|city|room|shop|station|crowd|train|wide|landscape)/.test(t)) return "wide";
  return CAMERAS[index % 3];
}
export function movementFor(text: string, index: number): Movement {
  const t = text.toLowerCase();
  if (/(run|walk|chase|track|follow|move|train|car)/.test(t)) return "track";
  if (/(look|pan|scan|turn|search)/.test(t)) return "pan";
  return MOVEMENTS[index % 3];
}
export function poseFor(text: string): Pose {
  const t = text.toLowerCase();
  if (/(run|rush|hurry|chase)/.test(t)) return "run";
  if (/(lift|reach|hold|open|give|take|hand|lamp)/.test(t)) return "reach";
  if (/(sit|sat|chair|table|desk)/.test(t)) return "sit";
  return "stand";
}
export function titleFor(action: string, dialogue: string, scene: string, n: number): string {
  const base = action || dialogue || scene || "Untitled shot";
  const first = base.split(/(?<=[.!?])\s+/)[0] ?? base;
  return first.length > 58 ? first.slice(0, 55).trimEnd() + "…" : first;
}

export function parseScript(source: string, mode: Project["mode"] = "board"): Shot[] {
  const text = source.replace(/\r\n?/g, "\n");
  if (!text.trim()) return [];
  const lines = text.split("\n");
  const shots: Shot[] = [];
  let scene = "";
  let speaker = "";
  let actionBuf: string[] = [];
  let dialogueBuf: string[] = [];
  let sourceBuf: string[] = [];
  let sourceLineBuf: number[] = [];
  let pendingSpeaker = "";
  const recordSource = (line: string, lineNumber: number) => {
    sourceBuf.push(line);
    sourceLineBuf.push(lineNumber);
  };
  const flush = () => {
    // Scene context persists across beats. Only newly read lines can create another shot.
    if (!sourceLineBuf.length) return;
    const dialogue = dialogueBuf.join(" ").trim();
    const action = actionBuf.join(" ").trim() || (dialogue ? "" : pendingSpeaker);
    const src = sourceBuf.join("\n").trim();
    const body = action || dialogue;
    const n = shots.length;
    shots.push({
      id: uid(),
      title: body ? titleFor(action, dialogue, scene, n + 1) : scene,
      action,
      dialogue,
      speaker: dialogue ? speaker || pendingSpeaker : "",
      source: src,
      sourceStartLine: sourceLineBuf[0],
      sourceEndLine: sourceLineBuf[sourceLineBuf.length - 1],
      scene,
      camera: cameraFor(body + " " + scene, n),
      movement: movementFor(body, n),
      duration: estimateDuration(action, dialogue),
      pose: poseFor(body),
    });
    actionBuf = []; dialogueBuf = []; sourceBuf = []; sourceLineBuf = []; speaker = ""; pendingSpeaker = "";
  };
  for (const [lineIndex, raw] of lines.entries()) {
    const lineNumber = lineIndex + 1;
    const line = raw.trim();
    if (!line) {
      // A blank after the slug line belongs to the next beat, not a separate shot.
      if (actionBuf.length || dialogueBuf.length || pendingSpeaker) flush();
      continue;
    }
    if (HEADING.test(line)) { flush(); scene = line; recordSource(line, lineNumber); continue; }
    if (SPEAKER.test(line) && !/[.!?]$/.test(line) && line.length <= 30) {
      if (actionBuf.length || dialogueBuf.length) flush();
      pendingSpeaker = line; speaker = line; recordSource(line, lineNumber); continue;
    }
    const quoted = line.match(/[“"]([^”"]+)[”"]/);
    if (quoted && mode !== "maker") {
      if (actionBuf.length) flush();
      dialogueBuf.push(quoted[1]);
      const before = line.slice(0, line.indexOf(quoted[0])).trim();
      if (before) actionBuf.push(before);
      recordSource(line, lineNumber);
      const after = line.slice(line.indexOf(quoted[0]) + quoted[0].length).trim();
      if (after) actionBuf.push(after);
      flush();
      continue;
    }
    if (pendingSpeaker && !actionBuf.length) { dialogueBuf.push(line); recordSource(line, lineNumber); continue; }
    actionBuf.push(line); recordSource(line, lineNumber);
  }
  flush();
  // Plain prose: each paragraph is a beat; split very long paragraphs into sentences.
  if (!shots.length) {
    const paras = text.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);
    for (const p of paras) {
      const sentences = p.match(/[^.!?]+[.!?]+["”']?|[^.!?]+$/g) ?? [p];
      for (const s of sentences) {
        const a = s.trim(); if (!a) continue;
        const n = shots.length;
        shots.push({ id: uid(), title: titleFor(a, "", "", n + 1), action: a, dialogue: "", speaker: "", source: a, scene: "", camera: cameraFor(a, n), movement: movementFor(a, n), duration: estimateDuration(a, ""), pose: poseFor(a) });
      }
    }
  }
  return shots;
}

export function blankShot(action = "", n = 1): Shot {
  return { id: uid(), title: action ? titleFor(action, "", "", n) : "Blank shot", action, dialogue: "", speaker: "", source: action, scene: "", camera: "medium", movement: "static", duration: action ? estimateDuration(action, "") : 2, pose: poseFor(action) };
}
export function makeProject(mode: Project["mode"], shots: Shot[], title = "Untitled board"): Project {
  return { version: 1, id: uid(), title, mode, shots, updatedAt: new Date().toISOString() };
}
export function isProject(v: unknown): v is Project {
  if (!v || typeof v !== "object") return false;
  const p = v as Project;
  return p.version === 1 && typeof p.title === 'string' && typeof p.id === 'string' && ['board','script','maker'].includes(p.mode) && Array.isArray(p.shots) && p.shots.length > 0 && new Set(p.shots.map(s=>s?.id)).size===p.shots.length && p.shots.every(s => s && [s.id,s.title,s.action,s.dialogue,s.source,s.speaker,s.scene].every(k=>typeof k==='string') && CAMERAS.includes(s.camera) && ['static','pan','track'].includes(s.movement) && ['stand','run','reach','sit'].includes(s.pose) && [s.image,s.sketch].every(a=>a===undefined || typeof a==='string' && /^data:image\/(?:png|jpeg|webp);base64,/.test(a)) && Number.isFinite(s.duration) && s.duration>0 && s.duration<=600);
}
export function normalizeProject(p: Project): Project {
  return { ...p, shots: p.shots.map(s => ({ ...s, duration: clampDuration(s.duration), camera: CAMERAS.includes(s.camera) ? s.camera : "medium", movement: MOVEMENTS.includes(s.movement) ? s.movement : "static", pose: POSES.includes(s.pose) ? s.pose : "stand", title: s.title || "Untitled shot", dialogue: s.dialogue ?? "", speaker: s.speaker ?? "", source: s.source ?? "", scene: s.scene ?? "" })) };
}
export function totalSeconds(shots: Shot[]): number { return shots.reduce((a, s) => a + s.duration, 0); }
export function formatTime(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
export function shotAt(shots: Shot[], elapsed: number): number {
  let acc = 0;
  for (let i = 0; i < shots.length; i++) { acc += shots[i].duration; if (elapsed < acc) return i; }
  return Math.max(0, shots.length - 1);
}
export const SAMPLE_LANTERN = `INT. LANTERN SHOP - NIGHT

Ada lifts a lamp.

ADA
Come inside.

She runs to the door.

EXT. PLATFORM - NIGHT

The train stops.

A door opens.`;
export const SAMPLE_SCRIPT = `INT. SHOP - DAY

ADA
Come inside.

She lifts a lamp.

EXT. STREET - DAY

Ada walks away.`;
