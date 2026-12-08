// Adapted from pi-ask (MIT, Gagan Devagiri)
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { convertToPng } from "@earendil-works/pi-coding-agent";
import { getNativeClipboard, type NativeClipboard } from "@earendil-works/pi-tui";

/** Pi's paste key; it also pastes files and images, not only text. */
export const PASTE_KEY = "app.clipboard.pasteImage";

/**
 * Clipboard contents as text for an answer: copied file paths, an image saved to a temp file
 * (its path), or plain text. Undefined when there is nothing to paste.
 */
export async function readClipboardPaste(
  clipboard: NativeClipboard | null | undefined = getNativeClipboard(),
): Promise<string | undefined> {
  if (!clipboard) return undefined;
  const paths = await clipboard.getFilePaths?.();
  if (paths?.length) {
    if (paths.some((path) => /\p{Cc}/u.test(path))) throw new Error("a copied file path contains control characters");
    return paths.join(" ");
  }
  const bytes = await clipboard.getImage();
  if (bytes?.length) {
    let image = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const ext = imageExtension(image);
    if (!ext) {
      const png = await convertToPng(image.toString("base64"), "application/octet-stream");
      if (!png) throw new Error("the clipboard image format is not supported");
      image = Buffer.from(png.data, "base64");
    }
    const path = join(tmpdir(), `pi-clipboard-${randomUUID()}.${ext ?? "png"}`);
    await writeFile(path, image, { flag: "wx", mode: 0o600 });
    return path;
  }
  const text = await clipboard.getText();
  return text || undefined;
}

function imageExtension(bytes: Buffer): string | undefined {
  const header = bytes.toString("latin1", 0, 12);
  const signatures = [
    ["\x89PNG\r\n\x1a\n", "png"],
    ["\xff\xd8\xff", "jpg"],
    ["GIF87a", "gif"],
    ["GIF89a", "gif"],
  ];
  return header.startsWith("RIFF") && header.slice(8) === "WEBP"
    ? "webp"
    : signatures.find(([signature]) => header.startsWith(signature as string))?.[1];
}
