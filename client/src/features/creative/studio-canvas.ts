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

/** The text in two lines, broken at the space nearest its middle. */
function halves(text: string): string[] {
  const spaces = Array.from(text.matchAll(/ /g), (space) => space.index);
  if (!spaces.length) return [text];
  const middle = spaces.reduce((best, at) => (Math.abs(at - text.length / 2) < Math.abs(best - text.length / 2) ? at : best));
  return [text.slice(0, middle), text.slice(middle + 1)];
}

/** Black or white, whichever reads better on the colour. */
function inkOn(colour: string): string {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const part = parseInt(colour.slice(at, at + 2), 16) / 255;
    return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "black" : "white";
}

/** Shows the text where and how the API draws it into the picture (image_processing.py `render`). */
function drawOverlay(ctx: CanvasRenderingContext2D, { spot, text, colour }: Overlay, w: number, h: number) {
  const fill = /^#[0-9a-f]{6}$/i.test(colour ?? "") ? colour! : "#111111";
  const margin = Math.round(w * 0.04);
  const height = Math.round(h * 0.14) / 2;
  const room = w - 2 * margin;
  let size = height * 0.56;
  let lines = [text];
  const widest = () => {
    ctx.font = `700 ${size}px Inter, Arial, sans-serif`;
    return Math.max(...lines.map((line) => ctx.measureText(line).width));
  };
  if (widest() > room * 0.88) lines = halves(text);
  while (widest() > room * 0.88 && size > 12) size -= 2;
  const width = Math.min(room, widest() + height * 0.8);
  const tall = height * lines.length;
  const x = spot === "Centre" ? (w - width) / 2 : margin;
  const top = spot === "Top left" ? margin : spot === "Centre" ? (h - tall) / 2 : h - margin - tall;
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.roundRect(x, top, width, tall, height / 4);
  ctx.fill();
  ctx.fillStyle = inkOn(fill);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  lines.forEach((line, index) => ctx.fillText(line, x + width / 2, top + tall / 2 + (index - (lines.length - 1) / 2) * height * 0.8));
}

/** Text shown over the picture before it is part of it. */
export type Overlay = { spot: Exclude<Spot, "None">; text: string; colour?: string | null };

export type Scene = {
  /** A finished picture, shown as it is. Without one, the photo is laid out on the backdrop. */
  finished?: string;
  photo?: string;
  model?: string;
  backdrop: Backdrop;
  overlay?: Overlay;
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
  if (overlay) drawOverlay(ctx, overlay, w, h);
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
