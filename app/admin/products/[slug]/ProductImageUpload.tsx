"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { beginProductImageUpload, finalizeProductImageUpload } from "../actions-images";
import { imageUploadLimit, isProductImageType } from "@/lib/image-upload";
import { createClient } from "@/lib/supabase/client";

export default function ProductImageUpload({ productId }: { productId: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const uploading = useRef(false);
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (uploading.current) return;
    const file = input.current?.files?.[0];
    if (!path && (!file || !isProductImageType(file.type) || file.size < 1 || file.size > imageUploadLimit)) {
      setError("Choose a JPG, PNG, or WebP image no larger than 10 MB.");
      return;
    }

    uploading.current = true;
    setBusy(true);
    setError("");
    setStatus("Uploading image?");
    let uploadedPath = path;

    try {
      if (!uploadedPath && file) {
        const signed = await beginProductImageUpload(productId, file.type, file.size);
        const { error: uploadError } = await createClient().storage.from("products")
          .uploadToSignedUrl(signed.path, signed.token, file, { contentType: file.type });
        if (uploadError) throw new Error("Upload failed. Try again.");
        uploadedPath = signed.path;
        setPath(uploadedPath);
      }

      setStatus("Saving image?");
      const result = await finalizeProductImageUpload(productId, uploadedPath);
      setPath("");
      if (input.current) input.current.value = "";
      if (result?.rejected) {
        setStatus("");
        setError("The file is not a supported image, or its dimensions or size are too large.");
        return;
      }
      setStatus("Image saved.");
      router.refresh();
    } catch {
      setStatus("");
      setError(uploadedPath ? "The image was uploaded. Select Retry saving to finish." : "Upload failed. Check the file and try again.");
    } finally {
      uploading.current = false;
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
        <label className="flex-1 font-medium">
          Choose image
          <input ref={input} type="file" accept="image/jpeg,image/png,image/webp"
            disabled={busy || !!path} required={!path}
            className="mt-2 block w-full rounded-lg border border-neutral-300 bg-white px-4 py-3" />
        </label>
        <button disabled={busy} className="rounded-lg bg-black px-6 py-3 font-semibold text-white hover:bg-neutral-800 disabled:opacity-50">
          {busy ? "Please wait" : path ? "Retry saving" : "Upload image"}
        </button>
        {path && !busy && (
          <button type="button" className="rounded-lg border px-4 py-3 text-sm font-semibold"
            onClick={() => { setPath(""); setError(""); if (input.current) input.current.value = ""; }}>
            Choose another file
          </button>
        )}
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {status && <p role="status" className="text-sm text-neutral-600">{status}</p>}
    </form>
  );
}
