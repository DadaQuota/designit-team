import type { GarmentKind } from "./schema";
import type { PreparedGarment } from "./garmentCv";

export function loadImage(src: string, signal?: AbortSignal): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    const cleanup = () => { image.onload = null; image.onerror = null; signal?.removeEventListener("abort", abort); };
    const abort = () => { cleanup(); image.removeAttribute("src"); reject(new Error("Image loading cancelled.")); };
    image.onload = () => {
      cleanup();
      if (image.naturalWidth < 16 || image.naturalHeight < 16 || image.naturalWidth * image.naturalHeight > 30_000_000) reject(new Error("Use an image between 16 pixels and 30 megapixels."));
      else resolve(image);
    };
    image.onerror = () => { cleanup(); reject(new Error("Image could not be loaded. Use a local PNG, JPEG or WebP, or a URL with CORS permission.")); };
    if (signal?.aborted) { abort(); return; }
    signal?.addEventListener("abort", abort, { once: true });
    image.src = src;
  });
}

export async function prepareGarmentAsset(src: string, maskSrc: string | null, kind: GarmentKind, removeBackground: boolean, signal: AbortSignal): Promise<PreparedGarment> {
  const image = await loadImage(src, signal);
  const scale = Math.min(1, 1024 / Math.max(image.naturalWidth, image.naturalHeight));
  const width = Math.round(image.naturalWidth * scale), height = Math.round(image.naturalHeight * scale);
  const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("A 2D canvas is required for garment preparation.");
  context.drawImage(image, 0, 0, width, height);
  const rgba = context.getImageData(0, 0, width, height).data;
  let parts: Uint8ClampedArray | undefined;
  if (maskSrc) {
    const mask = await loadImage(maskSrc, signal);
    if (Math.abs(mask.naturalWidth / mask.naturalHeight - image.naturalWidth / image.naturalHeight) > 0.01) throw new Error("The saved garment mask has different proportions. Repaint the regions for this garment.");
    context.clearRect(0, 0, width, height); context.drawImage(mask, 0, 0, width, height);
    parts = context.getImageData(0, 0, width, height).data;
  }
  if (signal.aborted) throw new Error("Garment preparation cancelled.");
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./garment.worker.ts", import.meta.url), { type: "module" });
    const finish = () => { clearTimeout(timeout); signal.removeEventListener("abort", abort); worker.terminate(); };
    const abort = () => { finish(); reject(new Error("Garment preparation cancelled.")); };
    const timeout = setTimeout(() => { finish(); reject(new Error("Garment preparation timed out. Use a transparent PNG or painted regions.")); }, 90000);
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = (event: MessageEvent<{ result?: PreparedGarment; error?: string }>) => {
      finish();
      if (event.data.error || !event.data.result) reject(new Error(event.data.error || "No garment result."));
      else resolve(event.data.result);
    };
    worker.onerror = (event) => { finish(); reject(new Error(event.message || "OpenCV worker failed. Run npm run sync:opencv, restart the server and retry.")); };
    worker.onmessageerror = () => { finish(); reject(new Error("Could not read the prepared garment.")); };
    try {
      worker.postMessage({ id: 1, width, height, rgba, parts, kind, removeBackground }, [rgba.buffer, ...(parts ? [parts.buffer] : [])]);
    } catch (error) { finish(); reject(error instanceof Error ? error : new Error("Could not send garment pixels.")); }
  });
}

export function downloadJson(value: unknown, filename: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }));
  const link = document.createElement("a"); link.href = url; link.download = filename; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadPixels(data: Uint8ClampedArray, width: number, height: number, filename: string) {
  const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not create the export canvas.");
  const pixels = context.createImageData(width, height); pixels.data.set(data); context.putImageData(pixels, 0, 0);
  canvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob), link = document.createElement("a");
    link.href = url; link.download = filename; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, "image/png");
}
