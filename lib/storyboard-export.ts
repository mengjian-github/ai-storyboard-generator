import type { Project, Shot } from "./storyboard";
import { artSvg } from "./shot-art";
import { formatTime, totalSeconds } from "./storyboard";

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("image")); i.src = src; });
}
async function drawShot(ctx: CanvasRenderingContext2D, shot: Shot, x: number, y: number, w: number, h: number, index: number) {
  const artH = h * 0.62;
  try {
    if (shot.image) { const img = await loadImage(shot.image); ctx.drawImage(img, x, y, w, artH); }
    else { const svg = artSvg(shot, Math.round(w), Math.round(artH)); const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" })); const img = await loadImage(url); ctx.drawImage(img, x, y, w, artH); URL.revokeObjectURL(url); }
    if (shot.sketch) { const sk = await loadImage(shot.sketch); ctx.drawImage(sk, x, y, w, artH); }
  } catch { ctx.fillStyle = "#fff2bc"; ctx.fillRect(x, y, w, artH); }
  ctx.strokeStyle = "#172c35"; ctx.lineWidth = 2; ctx.strokeRect(x, y, w, artH);
  ctx.fillStyle = "#172c35"; ctx.font = "bold 18px sans-serif";
  ctx.fillText(`Shot ${index + 1} · ${shot.duration}s · ${shot.camera}`, x + 8, y + artH + 24);
  ctx.font = "14px sans-serif";
  const text = shot.action || shot.dialogue || shot.title;
  wrap(ctx, text, x + 8, y + artH + 46, w - 16, 18, 3);
  if (shot.dialogue && shot.action) { ctx.font = "italic 13px sans-serif"; wrap(ctx, `${shot.speaker ? shot.speaker + ": " : ""}${shot.dialogue}`, x + 8, y + artH + 104, w - 16, 16, 2); }
}
function wrap(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, lh: number, maxLines: number) {
  const words = text.split(/\s+/); let line = ""; let lines = 0;
  for (const w of words) {
    const test = line ? line + " " + w : w;
    if (ctx.measureText(test).width > maxW && line) { ctx.fillText(line, x, y + lines * lh); lines++; line = w; if (lines >= maxLines) return; }
    else line = test;
  }
  if (line && lines < maxLines) ctx.fillText(line, x, y + lines * lh);
}
export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
}
export async function exportPng(project: Project): Promise<Blob> {
  const shots = project.shots; if (!shots.length) throw new Error("no shots");
  const cols = Math.min(3, shots.length); const rows = Math.ceil(shots.length / cols);
  const cw = 520, ch = 420, pad = 24, header = 70;
  const canvas = document.createElement("canvas"); canvas.width = cols * cw + pad * 2; canvas.height = rows * ch + pad * 2 + header;
  const ctx = canvas.getContext("2d")!; ctx.fillStyle = "#fffef9"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#172c35"; ctx.font = "bold 28px sans-serif"; ctx.fillText(project.title || "Storyboard", pad, 40);
  ctx.font = "16px sans-serif"; ctx.fillText(`${shots.length} shots · ${formatTime(totalSeconds(shots))}`, pad, 62);
  for (let i = 0; i < shots.length; i++) { const c = i % cols, r = Math.floor(i / cols); await drawShot(ctx, shots[i], pad + c * cw, header + pad + r * ch, cw - pad, ch - pad, i); }
  return new Promise((res, rej) => canvas.toBlob(b => b ? res(b) : rej(new Error("png")), "image/png"));
}
export async function exportPdf(project: Project): Promise<Blob> {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const doc = await PDFDocument.create(); const font = await doc.embedFont(StandardFonts.Helvetica); const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const shots = project.shots; if (!shots.length) throw new Error("no shots");
  const pw = 842, ph = 595, margin = 36, cols = 2, rows = 2, per = cols * rows;
  const cw = (pw - margin * 2) / cols, ch = (ph - margin * 2 - 30) / rows;
  for (let p = 0; p < Math.ceil(shots.length / per); p++) {
    const page = doc.addPage([pw, ph]);
    page.drawText(project.title || "Storyboard", { x: margin, y: ph - 24, size: 14, font: bold, color: rgb(0.09, 0.17, 0.21) });
    page.drawText(`${shots.length} shots · ${formatTime(totalSeconds(shots))}`, { x: pw - margin - 160, y: ph - 24, size: 10, font, color: rgb(0.38, 0.45, 0.47) });
    for (let k = 0; k < per; k++) {
      const i = p * per + k; if (i >= shots.length) break;
      const s = shots[i]; const c = k % cols, r = Math.floor(k / cols);
      const x = margin + c * cw, y = ph - 40 - (r + 1) * ch;
      const artH = ch * 0.6;
      try {
        let bytes: Uint8Array; let isPng = false;
        if (s.image) { const res = await fetch(s.image); bytes = new Uint8Array(await res.arrayBuffer()); isPng = s.image.startsWith("data:image/png"); }
        else { const canvas = document.createElement("canvas"); canvas.width = 480; canvas.height = 300; const ctx = canvas.getContext("2d")!; const svg = artSvg(s, 480, 300); const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" })); const img = await loadImage(url); ctx.drawImage(img, 0, 0, 480, 300); URL.revokeObjectURL(url); if (s.sketch) { const sk = await loadImage(s.sketch); ctx.drawImage(sk, 0, 0, 480, 300); } const blob = await new Promise<Blob>((res2, rej2) => canvas.toBlob(b => b ? res2(b) : rej2(new Error("png")), "image/png")); bytes = new Uint8Array(await blob.arrayBuffer()); isPng = true; }
        const img = isPng ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
        page.drawImage(img, { x: x + 4, y: y + ch - artH, width: cw - 8, height: artH });
      } catch { page.drawRectangle({ x: x + 4, y: y + ch - artH, width: cw - 8, height: artH, color: rgb(1, 0.95, 0.74) }); }
      page.drawText(`Shot ${i + 1} · ${s.duration}s · ${s.camera} · ${s.movement}`, { x: x + 6, y: y + ch - artH - 16, size: 10, font: bold, color: rgb(0.09, 0.17, 0.21) });
      const text = (s.action || s.dialogue || s.title).slice(0, 180);
      page.drawText(text, { x: x + 6, y: y + ch - artH - 32, size: 9, font, color: rgb(0.09, 0.17, 0.21), maxWidth: cw - 12, lineHeight: 11 });
      if (s.dialogue && s.action) page.drawText(`${s.speaker ? s.speaker + ": " : ""}${s.dialogue}`.slice(0, 120), { x: x + 6, y: y + 14, size: 8, font, color: rgb(0.38, 0.45, 0.47), maxWidth: cw - 12 });
    }
  }
  const bytes = await doc.save(); return new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
}
export function exportCsv(project: Project): Blob {
  const head = ["shot", "title", "scene", "action", "speaker", "dialogue", "camera", "movement", "duration_s", "source"];
  const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
  const rows = project.shots.map((s, i) => [i + 1, s.title, s.scene, s.action, s.speaker, s.dialogue, s.camera, s.movement, s.duration, s.source].map(esc).join(","));
  return new Blob([head.join(",") + "\n" + rows.join("\n")], { type: "text/csv" });
}
export function exportJson(project: Project): Blob { return new Blob([JSON.stringify(project, null, 2)], { type: "application/json" }); }
