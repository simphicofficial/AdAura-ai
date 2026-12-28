"use client";

import { useEffect, useRef, useState } from "react";
import { finishUpload, readImageChecks, startUpload, type UploadKind } from "./image-actions";
import type { SavedImage } from "./load-product-images";

/** The API keeps JPG and PNG. A WebP is turned into one of them here before it is sent. */
export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_BYTES = 10 * 1024 * 1024;
const CHECK_EVERY_MS = 2_000;

/**
 * One image on the screen. `key` is stable from the moment a file is chosen; `assetId` arrives
 * with the upload link. `failed` can be tried again; `rejected` needs a different file.
 */
export type ScreenImage = {
  key: string;
  name: string;
  src: string | null;
  status: "uploading" | "checking" | "ready" | "failed" | "rejected";
  assetId?: string;
  message?: string;
  file?: File;
};

/** Images that hold one of the campaign's places: everything that can still be saved. */
export const counts = (image: ScreenImage) => image.status !== "rejected";

async function accepted(file: File): Promise<Blob> {
  if (file.type !== "image/webp") return file;
  const picture = await createImageBitmap(file);
  const canvas = Object.assign(document.createElement("canvas"), { width: picture.width, height: picture.height });
  const pen = canvas.getContext("2d")!;
  pen.drawImage(picture, 0, 0);
  picture.close();
  const save = (type: string) => new Promise<Blob>((done, fail) => canvas.toBlob((blob) => (blob ? done(blob) : fail()), type, 0.95));
  const png = await save("image/png");
  if (png.size <= MAX_BYTES) return png;
  // JPG has no transparency, so what was see-through becomes white rather than black.
  pen.globalCompositeOperation = "destination-over";
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, canvas.width, canvas.height);
  return save("image/jpeg");
}

/**
 * Product image uploads (FR-040): ask for a link, send the file from the browser straight to
 * private storage, then follow the background check. The API trusts only that check, so the
 * type and size tests here just save the member a wasted upload.
 */
export function useImageUploads(saved: SavedImage[], maxImages: number, kind: UploadKind = "product") {
  const [images, setImages] = useState<ScreenImage[]>(() =>
    saved.map(({ id, src }, i) => ({ key: id, assetId: id, src, name: `Product image ${i + 1}`, status: "ready" })),
  );
  const [error, setError] = useState<string | null>(null);
  const nextKey = useRef(0);

  const patch = (key: string, change: Partial<ScreenImage>) =>
    setImages((all) => all.map((image) => (image.key === key ? { ...image, ...change } : image)));

  async function send(key: string, file: File) {
    patch(key, { status: "uploading", message: undefined });
    const fail = (message: string) => patch(key, { status: "failed", message });
    try {
      const body = await accepted(file);
      const ticket = await startUpload(body.type, body.size, kind);
      if ("error" in ticket) return fail(ticket.error);
      const stored = await fetch(ticket.url, { method: "PUT", headers: ticket.headers, body });
      if (!stored.ok) return fail("The upload did not finish.");
      const refusal = await finishUpload(ticket.assetId);
      if (refusal) return fail(refusal.error);
      patch(key, { status: "checking", assetId: ticket.assetId });
    } catch {
      fail("The upload did not finish.");
    }
  }

  function add(files: FileList | null) {
    if (!files) return;
    setError(null);
    let free = maxImages - images.filter(counts).length;
    const added: ScreenImage[] = [];
    for (const file of Array.from(files)) {
      if (!IMAGE_TYPES.includes(file.type)) {
        setError("Use a JPG, PNG or WebP image.");
      } else if (file.size > MAX_BYTES) {
        setError(`${file.name} is larger than 10 MB.`);
      } else if (free <= 0) {
        setError(`A campaign keeps up to ${maxImages} images. Remove one to add another.`);
        break;
      } else {
        free -= 1;
        added.push({ key: `new-${nextKey.current++}`, name: file.name, src: URL.createObjectURL(file), status: "uploading", file });
      }
    }
    setImages((all) => [...all, ...added]);
    for (const image of added) void send(image.key, image.file!);
  }

  function remove(key: string) {
    const gone = images.find((image) => image.key === key);
    if (gone?.file && gone.src) URL.revokeObjectURL(gone.src);
    setImages((all) => all.filter((image) => image.key !== key));
  }

  // One request follows every waiting check. The next starts only after the last one answered.
  const checking = images.some((image) => image.status === "checking");
  useEffect(() => {
    if (!checking) return;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    async function look() {
      const checks = await readImageChecks(kind).catch(() => null);
      if (stopped) return;
      const ended = new Map((checks ?? []).filter((check) => check.status !== "pending").map((check) => [check.id, check]));
      setImages((all) =>
        all.map((image) => {
          const check = image.status === "checking" && image.assetId ? ended.get(image.assetId) : undefined;
          if (!check) return image;
          return check.status === "ready"
            ? { ...image, status: "ready" }
            : { ...image, status: "rejected", message: check.message ?? "This image cannot be used." };
        }),
      );
      timer = setTimeout(look, CHECK_EVERY_MS);
    }
    timer = setTimeout(look, CHECK_EVERY_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [checking, kind]);

  return { images, error, add, remove, retry: (image: ScreenImage) => void (image.file && send(image.key, image.file)) };
}
