export const imageUploadLimit = 10 * 1024 * 1024;
export const imageFormats = {
  "image/jpeg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
} as const;

export function isProductImageType(type: string): type is keyof typeof imageFormats {
  return Object.hasOwn(imageFormats, type);
}
