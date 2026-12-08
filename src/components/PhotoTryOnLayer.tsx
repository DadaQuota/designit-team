"use client";

import { useEffect, useRef, useState } from "react";
import type { RGBAImage } from "../lib/photoTryOn";
import { getPersonPhotoSource } from "../lib/personPhotoAnalysis";

type LayerKind = "arms" | "shirtCleanup";

const layerDetails = {
  arms: {
    loading: "Checking for forearms and hands across the shirt…",
    empty: null,
    failed: "Arm detection failed. Turn the combined option off and on to retry.",
    zIndex: 3,
    messageTop: 48,
  },
  shirtCleanup: {
    loading: "Finding and cleaning up the original shirt…",
    empty: "No original shirt could be cleaned up in this photo.",
    failed: "Shirt cleanup failed. Turn the combined option off and on to retry.",
    zIndex: 1,
    messageTop: 8,
  },
};

// Keep successful layers available when the same photo is shown again.
const photoLayers = {
  arms: new WeakMap<HTMLImageElement, Promise<RGBAImage | null>>(),
  shirtCleanup: new WeakMap<HTMLImageElement, Promise<RGBAImage | null>>(),
};

async function loadPhotoLayer(photo: HTMLImageElement, kind: LayerKind) {
  const cache = photoLayers[kind];
  const cached = cache.get(photo);
  if (cached) return cached;

  const request = (async () => {
    const [parser, photoTryOn] = await Promise.all([
      import("../lib/photoTryOnParsing"),
      import("../lib/photoTryOn"),
    ]);
    const source = await getPersonPhotoSource(photo);
    if (kind === "shirtCleanup") {
      const person = await parser.parsePhoto(source.canvas, source.person);
      const cleaned = photoTryOn.cleanOriginalShirt(person);
      if (!cleaned) return null;
      // The cleanup model runs below source resolution. Only its reconstructed pixels belong in this
      // overlay; redrawing the unchanged person/background would blur the entire HD preview.
      for (let i = 0; i < cleaned.data.length; i += 4) {
        if (cleaned.data[i] === person.image.data[i] && cleaned.data[i + 1] === person.image.data[i + 1] && cleaned.data[i + 2] === person.image.data[i + 2]) cleaned.data[i + 3] = 0;
      }
      return cleaned;
    }
    const person = await source.person;
    return photoTryOn.getVisibleArmLayer(person, { torsoOnly: true });
  })();
  cache.set(photo, request);

  try {
    return await request;
  } catch (error) {
    cache.delete(photo);
    throw error;
  }
}

export default function PhotoTryOnLayer({ photo, kind }: { photo: HTMLImageElement; kind: LayerKind }) {
  const details = layerDetails[kind];
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [layer, setLayer] = useState<RGBAImage | null>(null);
  const [message, setMessage] = useState<string | null>(details.loading);

  useEffect(() => {
    let cancelled = false;
    void loadPhotoLayer(photo, kind).then((result) => {
      if (cancelled) return;
      setLayer(result);
      if (!result) setMessage(details.empty);
    }).catch(() => {
      if (!cancelled) setMessage(details.failed);
    });
    return () => { cancelled = true; };
  }, [photo, kind, details]);

  useEffect(() => {
    const canvas = canvasRef.current, context = canvas?.getContext("2d");
    if (!context || !canvas || !layer) return;
    const pixels = context.createImageData(layer.width, layer.height);
    pixels.data.set(layer.data);
    if (kind === "arms") {
      const scale = Math.min(1, 3840 / Math.max(photo.naturalWidth, photo.naturalHeight));
      canvas.width = Math.round(photo.naturalWidth * scale); canvas.height = Math.round(photo.naturalHeight * scale);
      const matte = document.createElement("canvas"); matte.width = layer.width; matte.height = layer.height;
      matte.getContext("2d")?.putImageData(pixels, 0, 0);
      context.drawImage(photo, 0, 0, canvas.width, canvas.height); context.globalCompositeOperation = "destination-in";
      context.drawImage(matte, 0, 0, canvas.width, canvas.height); context.globalCompositeOperation = "source-over";
    } else context.putImageData(pixels, 0, 0);
  }, [layer, kind, photo]);

  return layer ? (
    <canvas
      ref={canvasRef}
      width={layer.width}
      height={layer.height}
      aria-hidden="true"
      data-photo-layer={kind}
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none", zIndex: details.zIndex }}
    />
  ) : message ? (
    <p role="status" style={{ position: "absolute", top: details.messageTop, left: 8, right: 8, zIndex: 5, width: "fit-content", margin: 0, padding: "5px 8px", borderRadius: 4, background: "#fff" }}>
      {message}
    </p>
  ) : null;
}
