/** Draws the Photos & ads preview in the browser: the prototype's studio-views.js `draw()`. Nothing here is sent anywhere. */

export type Backdrop = { name: string; from: string; to: string; turn?: number; picture?: string };
export type Spot = "None" | "Top left" | "Centre" | "Bottom left";

export const backdrops: Backdrop[] = [
  { name: "Sandstone", from: "#ffefd8", to: "#b78058" },
  { name: "Daylight", from: "#fbfaf7", to: "#c9c5ba" },
  { name: "Olive", from: "#edeeda", to: "#6c775d" },
  { name: "Midnight", from: "#4b535f", to: "#141520" },
];

export function paintBackdrop(ctx: CanvasRenderingContext2D, { from, to, turn = 0 }: Backdrop, w: number, h: number) {
  const gradient = ctx.createLinearGradient(0, 0, w, h);
  gradient.addColorStop(0, from);
  gradient.addColorStop(1, to);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, w, h);
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate(-0.5 + (turn % 5) * 0.18);
  ctx.fillStyle = "#ffffff35";
  for (let i = -3; i <= 3; i++) ctx.fillRect(w * i * 0.35, -h, w * 0.24, h * 2);
  ctx.restore();
}

const cache = new Map<string, Promise<HTMLImageElement>>();

function load(src: string): Promise<HTMLImageElement> {
  const read = async (crossOrigin: string | null) => {
    const image = new Image();
    image.crossOrigin = crossOrigin;
    image.src = src;
    await image.decode();
    return image;
  };
  let found = cache.get(src);
  if (!found) {
    // Asked for with permission to export. A store without it still shows, but cannot be downloaded.
    found = read("anonymous").catch(() => read(null));
    found.catch(() => cache.delete(src));
    cache.set(src, found);
  }
  return found;
}

function cover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, width: number, height: number, across = 0.5, down = 0.5) {
  const scale = Math.max(width / img.width, height / img.height);
  const sw = width / scale;
  const sh = height / scale;
  ctx.drawImage(img, (img.width - sw) * across, (img.height - sh) * down, sw, sh, x, y, width, height);
}

function drawOverlay(ctx: CanvasRenderingContext2D, text: string, spot: Spot, w: number, h: number) {
  ctx.font = "600 60px Arial";
  const lines: string[] = [];
  let line = "";
  for (const char of text) {
    if (ctx.measureText(line + char).width > w - 190) {
      const split = line.lastIndexOf(" ") > 6 ? line.lastIndexOf(" ") : line.length;
      lines.push(line.slice(0, split));
      line = line.slice(split).trimStart();
    }
    line += char;
  }
  lines.push(line);
  const centred = spot === "Centre";
  const height = lines.length * 72 + 42;
  const top = spot === "Top left" ? 46 : centred ? (h - height) / 2 : h - height - 46;
  const width = Math.max(...lines.map((each) => ctx.measureText(each).width)) + 74;
  const x = centred ? (w - width) / 2 : 46;
  ctx.fillStyle = "rgba(22,22,26,.88)";
  ctx.beginPath();
  ctx.roundRect(x, top, width, height, 20);
  ctx.fill();
  ctx.fillStyle = "white";
  ctx.textAlign = centred ? "center" : "left";
  lines.forEach((each, i) => ctx.fillText(each, centred ? w / 2 : x + 37, top + 78 + i * 72));
}

export type Scene = {
  /** A finished picture, shown as it is. Without one, the photo is laid out on the backdrop. */
  finished?: string;
  photo?: string;
  model?: string;
  backdrop: Backdrop;
  overlay: { spot: Spot; text: string };
};

/** `stale` says whether a newer drawing has begun, so a slow picture never replaces a later one. */
export async function drawScene(canvas: HTMLCanvasElement, scene: Scene, stale: () => boolean) {
  const { finished, photo, model, backdrop, overlay } = scene;
  if (!finished && !photo) return;
  const [main, portrait, behind] = await Promise.all([finished ?? photo!, finished ? null : model, finished ? null : backdrop.picture].map((src) => (src ? load(src) : null)));
  if (stale() || !main) return;
  const w = (canvas.width = 1080);
  const h = (canvas.height = finished && Math.abs(main.width / main.height - 1) < 0.02 ? 1080 : 1350);
  const ctx = canvas.getContext("2d")!;
  if (finished) cover(ctx, main, 0, 0, w, h);
  else {
    if (behind) cover(ctx, behind, 0, 0, w, h);
    else paintBackdrop(ctx, backdrop, w, h);
    const margin = 65;
    const heroWidth = portrait ? Math.round((w - margin * 2) * 0.64) : w - margin * 2;
    const heroHeight = Math.min(h - 2 * margin, heroWidth * 1.65);
    const scale = Math.min(heroWidth / main.width, heroHeight / main.height);
    const pw = main.width * scale;
    const ph = main.height * scale;
    ctx.save();
    ctx.shadowColor = "#16161a29";
    ctx.shadowBlur = 32;
    ctx.shadowOffsetY = 14;
    ctx.drawImage(main, margin + (heroWidth - pw) / 2, (h - ph) / 2, pw, ph);
    ctx.restore();
    if (portrait) {
      const mw = w - margin * 2 - heroWidth - 18;
      const mh = Math.min(heroHeight, mw * 1.68);
      cover(ctx, portrait, w - margin - mw, (h - mh) / 2, mw, mh, 0.5, 0.22);
    }
  }
  if (overlay.spot !== "None" && overlay.text.trim()) drawOverlay(ctx, overlay.text.trim(), overlay.spot, w, h);
}

/** A small copy of an uploaded background, light enough to keep in this browser. */
export async function shrink(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = 720;
    canvas.height = 900;
    cover(canvas.getContext("2d")!, image, 0, 0, 720, 900);
    return canvas.toDataURL("image/jpeg", 0.72);
  } finally {
    URL.revokeObjectURL(url);
  }
}
