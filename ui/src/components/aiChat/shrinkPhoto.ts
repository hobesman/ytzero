// Photos of worksheets come off phone cameras at 12+ megapixels. A vision model
// reads text fine at about 1600 px on the long side, and a smaller JPEG keeps
// the request (and the model's image tokens) manageable.
const MAX_SIDE = 1600;
const QUALITY = 0.85;

/** Returns the photo as a JPEG data URL no larger than MAX_SIDE on its long side. */
export async function shrinkPhoto(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No canvas context");
    // JPEG has no transparency: put a transparent PNG on white, like paper.
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", QUALITY);
  } finally {
    bitmap.close();
  }
}
