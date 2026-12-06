import type { LinkedInImage } from "./WritingPublish";

/*
 * Images and clips for posts: reading them for upload, and handing the one a post shows to
 * LinkedIn by copying or saving it.
 */

const IMAGE_TYPES: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/gif": "gif",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "video/mp4": "mp4",
};
const IMAGE_MAX_BYTES = 15 * 1024 * 1024;

/** The file types a post's image may be, for file inputs. */
export const IMAGE_ACCEPT = Object.keys(IMAGE_TYPES).join(",");

function base64Of(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      const result = String(reader.result);
      resolve(result.slice(result.indexOf(",") + 1));
    });
    reader.addEventListener("error", () => reject(new Error("The file could not be read.")));
    reader.readAsDataURL(file);
  });
}

/** Reads an image file for upload: its type, extension and contents. */
export async function readImageFile(file: Blob) {
  const extension = IMAGE_TYPES[file.type];
  if (!extension) throw new Error("Use a GIF, PNG, JPEG, WebP or MP4 file.");
  if (file.size > IMAGE_MAX_BYTES) throw new Error("Images and clips can be at most 15 MB.");
  return { extension, base64: await base64Of(file) };
}

/** The first image or clip a post can take among pasted or dropped files. */
export function postImageFileIn(data: DataTransfer | null): File | null {
  return [...(data?.files ?? [])].find((file) => file.type in IMAGE_TYPES) ?? null;
}

/** The first image on the clipboard, read when the author presses Paste. */
export async function clipboardImage(): Promise<Blob> {
  if (!navigator.clipboard?.read) throw new Error("This browser can't read pictures. Use ⌘V.");
  for (const item of await navigator.clipboard.read()) {
    const type = item.types.find((candidate) => candidate in IMAGE_TYPES);
    if (type) return item.getType(type);
  }
  throw new Error("There is no picture on the clipboard. Copy one first, then paste it here.");
}

/**
 * Whether the clipboard can carry this file. Clipboards hold still pictures, so a GIF would lose
 * its motion and a clip can't go at all; those are saved and uploaded instead.
 */
export function canCopyImage(mimeType: string): boolean {
  return mimeType === "image/png" || mimeType === "image/jpeg" || mimeType === "image/webp";
}

async function pngOf(blob: Blob): Promise<Blob> {
  if (blob.type === "image/png") return blob;
  const bitmap = await createImageBitmap(blob);
  const canvas = window.document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("The picture could not be drawn.");
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (png) => (png ? resolve(png) : reject(new Error("The picture could not be drawn."))),
      "image/png",
    ),
  );
}

/** Copies a still picture as PNG, the one type every browser's clipboard takes. */
export async function copyImage(image: LinkedInImage): Promise<void> {
  if (!canCopyImage(image.mimeType))
    throw new Error("GIFs and clips can't be copied. Save the file and upload it instead.");
  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write)
    throw new Error("This browser can't copy pictures.");
  // A promise keeps Safari's permission to write, which ends when the click handler returns.
  const png = fetch(image.url)
    .then((response) => response.blob())
    .then(pngOf);
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
}

/** Saves the file under its name in the project folder. */
export function saveImage(image: LinkedInImage, path: string): void {
  const link = window.document.createElement("a");
  link.href = image.url;
  link.download = path.split("/").pop() || "image";
  link.click();
}

/** What to call a file in buttons: a GIF, a clip, or a picture. */
export function imageNoun(mimeType: string): "GIF" | "clip" | "image" {
  if (mimeType === "image/gif") return "GIF";
  if (mimeType.startsWith("video/")) return "clip";
  return "image";
}
