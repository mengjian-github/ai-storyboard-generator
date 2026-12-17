import type { Shot } from "./storyboard";

const P = { sky: "#ffdb56", ground: "#fff2bc", ink: "#172c35", teal: "#123846", mid: "#627377", paper: "#fffef9", lamp: "#ffb703" };
function esc(s: string) { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
export function artSvg(shot: Shot, w = 480, h = 300): string {
  const t = (shot.action + " " + shot.scene + " " + shot.title).toLowerCase();
  const night = /night|dark|lamp|lantern/.test(t);
  const sky = night ? P.teal : P.sky;
  const ground = night ? "#0b2a36" : P.ground;
  const scale = shot.camera === "close" ? 1.7 : shot.camera === "medium" ? 1.25 : 0.9;
  const cx = w / 2, cy = h * 0.62;
  const parts: string[] = [];
  parts.push(`<rect width="${w}" height="${h}" fill="${sky}"/>`);
  parts.push(`<rect y="${h * 0.7}" width="${w}" height="${h * 0.3}" fill="${ground}"/>`);
  if (/shop|room|int\.|interior|window|door/.test(t)) {
    parts.push(`<rect x="${w * 0.08}" y="${h * 0.12}" width="${w * 0.3}" height="${h * 0.42}" fill="${P.paper}" stroke="${P.ink}" stroke-width="3"/>`);
    parts.push(`<line x1="${w * 0.23}" y1="${h * 0.12}" x2="${w * 0.23}" y2="${h * 0.54}" stroke="${P.ink}" stroke-width="3"/>`);
    parts.push(`<rect x="${w * 0.7}" y="${h * 0.2}" width="${w * 0.18}" height="${h * 0.5}" fill="${P.mid}" stroke="${P.ink}" stroke-width="3"/>`);
  }
  if (/train|platform|station/.test(t)) {
    parts.push(`<rect x="${w * 0.1}" y="${h * 0.35}" width="${w * 0.8}" height="${h * 0.3}" rx="10" fill="${P.paper}" stroke="${P.ink}" stroke-width="3"/>`);
    for (let i = 0; i < 4; i++) parts.push(`<rect x="${w * (0.16 + i * 0.18)}" y="${h * 0.4}" width="${w * 0.1}" height="${h * 0.12}" fill="${sky}" stroke="${P.ink}" stroke-width="2"/>`);
    parts.push(`<line x1="0" y1="${h * 0.72}" x2="${w}" y2="${h * 0.72}" stroke="${P.ink}" stroke-width="4"/>`);
  }
  if (/street|city|ext\.|outdoor/.test(t)) {
    for (let i = 0; i < 3; i++) parts.push(`<rect x="${w * (0.1 + i * 0.3)}" y="${h * (0.2 + i * 0.05)}" width="${w * 0.18}" height="${h * 0.5}" fill="${P.paper}" stroke="${P.ink}" stroke-width="3"/>`);
  }
  // character
  const s = scale;
  const headR = 14 * s;
  const bodyH = 46 * s;
  const hx = cx, hy = cy - bodyH - headR;
  parts.push(`<circle cx="${hx}" cy="${hy}" r="${headR}" fill="${P.paper}" stroke="${P.ink}" stroke-width="3"/>`);
  parts.push(`<line x1="${hx}" y1="${hy + headR}" x2="${hx}" y2="${cy}" stroke="${P.ink}" stroke-width="${5 * s}" stroke-linecap="round"/>`);
  const armY = hy + headR + 12 * s;
  if (shot.pose === "reach") {
    parts.push(`<line x1="${hx}" y1="${armY}" x2="${hx + 30 * s}" y2="${armY - 22 * s}" stroke="${P.ink}" stroke-width="${4 * s}" stroke-linecap="round"/>`);
    parts.push(`<line x1="${hx}" y1="${armY}" x2="${hx - 22 * s}" y2="${armY + 18 * s}" stroke="${P.ink}" stroke-width="${4 * s}" stroke-linecap="round"/>`);
  } else if (shot.pose === "run") {
    parts.push(`<line x1="${hx}" y1="${armY}" x2="${hx + 26 * s}" y2="${armY - 10 * s}" stroke="${P.ink}" stroke-width="${4 * s}" stroke-linecap="round"/>`);
    parts.push(`<line x1="${hx}" y1="${armY}" x2="${hx - 26 * s}" y2="${armY + 14 * s}" stroke="${P.ink}" stroke-width="${4 * s}" stroke-linecap="round"/>`);
  } else {
    parts.push(`<line x1="${hx}" y1="${armY}" x2="${hx - 20 * s}" y2="${armY + 24 * s}" stroke="${P.ink}" stroke-width="${4 * s}" stroke-linecap="round"/>`);
    parts.push(`<line x1="${hx}" y1="${armY}" x2="${hx + 20 * s}" y2="${armY + 24 * s}" stroke="${P.ink}" stroke-width="${4 * s}" stroke-linecap="round"/>`);
  }
  const legY = cy;
  if (shot.pose === "run") {
    parts.push(`<line x1="${hx}" y1="${legY}" x2="${hx + 24 * s}" y2="${legY + 30 * s}" stroke="${P.ink}" stroke-width="${5 * s}" stroke-linecap="round"/>`);
    parts.push(`<line x1="${hx}" y1="${legY}" x2="${hx - 20 * s}" y2="${legY + 32 * s}" stroke="${P.ink}" stroke-width="${5 * s}" stroke-linecap="round"/>`);
  } else if (shot.pose === "sit") {
    parts.push(`<line x1="${hx}" y1="${legY}" x2="${hx + 26 * s}" y2="${legY}" stroke="${P.ink}" stroke-width="${5 * s}" stroke-linecap="round"/>`);
    parts.push(`<line x1="${hx + 26 * s}" y1="${legY}" x2="${hx + 26 * s}" y2="${legY + 28 * s}" stroke="${P.ink}" stroke-width="${5 * s}" stroke-linecap="round"/>`);
  } else {
    parts.push(`<line x1="${hx}" y1="${legY}" x2="${hx - 14 * s}" y2="${legY + 34 * s}" stroke="${P.ink}" stroke-width="${5 * s}" stroke-linecap="round"/>`);
    parts.push(`<line x1="${hx}" y1="${legY}" x2="${hx + 14 * s}" y2="${legY + 34 * s}" stroke="${P.ink}" stroke-width="${5 * s}" stroke-linecap="round"/>`);
  }
  if (/lamp|lantern|light/.test(t)) {
    const lx = hx + 34 * s, ly = armY - 26 * s;
    parts.push(`<rect x="${lx - 8}" y="${ly - 12}" width="16" height="22" rx="3" fill="${P.lamp}" stroke="${P.ink}" stroke-width="2"/>`);
    parts.push(`<line x1="${lx}" y1="${ly - 12}" x2="${lx}" y2="${ly - 20}" stroke="${P.ink}" stroke-width="2"/>`);
  }
  if (/letter|coin|watch|chain/.test(t)) parts.push(`<rect x="${hx + 28 * s}" y="${armY - 30 * s}" width="18" height="12" fill="${P.paper}" stroke="${P.ink}" stroke-width="2"/>`);
  parts.push(`<rect x="1.5" y="1.5" width="${w - 3}" height="${h - 3}" fill="none" stroke="${P.ink}" stroke-width="3"/>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${esc(shot.title || "Storyboard frame")}">${parts.join("")}</svg>`;
}
