"use client";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { Camera, ImageUp } from "lucide-react";
import { uploadSnap } from "@/app/(app)/snaps/actions";

/** Longest side of the photo sent to Lunga: plenty for small print, and keeps uploads quick on a phone. */
const MAX_SIDE = 2000;

/**
 * Shrinks the photo in the browser and re-encodes it as JPEG. Besides making it small, this drops the
 * photo's hidden details (location, camera), so only the picture itself leaves her phone.
 */
async function shrink(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("encode"))), "image/jpeg", 0.85));
}

/**
 * Take or choose a photo; Lunga reads it and opens it for filing. `variant` "round" is the top-bar button,
 * "panel" the big drop area on the Snaps page.
 */
export function SnapButton({ variant = "round" }: { variant?: "round" | "panel" }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [over, setOver] = useState(false);

  function read(file: File | undefined) {
    if (!file) return;
    setError(null);
    if (!file.type.startsWith("image/")) return setError("That isn’t a photo. Choose a picture (JPEG, PNG or WebP).");
    dialog.current?.showModal();
    start(async () => {
      try {
        const blob = await shrink(file);
        setPreview(URL.createObjectURL(blob));
        const form = new FormData();
        form.set("photo", blob, "snap.jpg");
        const r = await uploadSnap(form);
        if ("error" in r) {
          setError(r.error);
          return;
        }
        dialog.current?.close();
        router.push(`/snaps/${r.id}`);
      } catch {
        setError("Couldn’t open that photo. Try another one, or take it again.");
      }
    });
  }

  const picker = (
    <input
      ref={input}
      type="file"
      accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
      className="sr-only"
      tabIndex={-1}
      aria-hidden
      onChange={(e) => {
        read(e.target.files?.[0]);
        e.target.value = "";
      }}
    />
  );

  const sheet = (
    <dialog ref={dialog} className="voice-sheet snap-sheet" aria-labelledby="snap-title" onCancel={(e) => pending && e.preventDefault()}>
      <div className="voice-inner">
        <h2 id="snap-title">{error ? "Couldn’t read it" : "Reading your photo"}</h2>
        <div className={`snap-preview ${pending ? "scanning" : ""}`}>
          {preview ? <img src={preview} alt="" /> : <Camera aria-hidden />}
          {pending && <span className="snap-scan" aria-hidden />}
        </div>
        <p className="voice-state" role="status" aria-live="polite">
          {error ? "" : pending ? "Lunga is reading it and working out where it goes…" : ""}
        </p>
        {error && <p className="notice notice-bad" role="alert"><span className="notice-text">{error}</span></p>}
        {!pending && (
          <div className="flex gap-2 justify-end flex-wrap">
            <button type="button" className="btn-g" onClick={() => dialog.current?.close()}>Close</button>
            <button type="button" className="btn-p" onClick={() => { dialog.current?.close(); input.current?.click(); }}><Camera aria-hidden />Try another</button>
          </div>
        )}
      </div>
    </dialog>
  );

  if (variant === "panel") {
    return (
      <>
        <button
          type="button"
          className={`snap-drop ${over ? "over" : ""}`}
          onClick={() => input.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); read(e.dataTransfer.files?.[0]); }}
        >
          <span className="mini-icon"><ImageUp aria-hidden /></span>
          <span className="t">Take or choose a photo</span>
          <span className="xs">A business card, receipt, letter or whiteboard. On a computer you can drop a picture here.</span>
        </button>
        {picker}
        {sheet}
      </>
    );
  }
  return (
    <>
      <button type="button" className="round" onClick={() => input.current?.click()} aria-label="Snap a photo for Lunga" title="Snap it (card, receipt, letter, whiteboard)">
        <Camera aria-hidden />
      </button>
      {picker}
      {sheet}
    </>
  );
}
