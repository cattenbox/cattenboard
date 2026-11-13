export const ALLOWED_IMAGE_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/gif',
  'image/webp',
];

export const ALLOWED_VIDEO_MIME_TYPES = [
  'video/mp4',
  'video/webm',
  'video/ogg',
  'video/quicktime',
];

export const MIME_TO_EXTENSIONS: Record<string, string[]> = {
  'image/png': ['.png'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/jpg': ['.jpg', '.jpeg'],
  'image/gif': ['.gif'],
  'image/webp': ['.webp'],
  'video/mp4': ['.mp4'],
  'video/webm': ['.webm'],
  'video/ogg': ['.ogg'],
  'video/quicktime': ['.mov', '.qt'],
};

// SVG is deliberately absent: it can carry scripts, and uploads are served
// from a public URL. Keep these lists in sync with server/assetTypes.ts.
export const IMAGE_ACCEPT = ALLOWED_IMAGE_MIME_TYPES.join(',');
export const ASSET_ACCEPT = [...ALLOWED_IMAGE_MIME_TYPES, ...ALLOWED_VIDEO_MIME_TYPES].join(',');

export const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB

export interface FileValidationResult {
  isValid: boolean;
  errorKey?: 'fileTooLarge' | 'unsupportedAssetType' | 'invalidFileExtension';
}

export function validateFile(file: File, allowedKinds: ('image' | 'video')[] = ['image', 'video']): FileValidationResult {
  // 1. Size check
  if (file.size > MAX_FILE_SIZE) {
    return {
      isValid: false,
      errorKey: 'fileTooLarge',
    };
  }

  // 2. MIME type check
  const mimeType = file.type.toLowerCase();
  const isImage = ALLOWED_IMAGE_MIME_TYPES.includes(mimeType);
  const isVideo = ALLOWED_VIDEO_MIME_TYPES.includes(mimeType);

  if (!isImage && !isVideo) {
    return {
      isValid: false,
      errorKey: 'unsupportedAssetType',
    };
  }

  const kind = isImage ? 'image' : 'video';
  if (!allowedKinds.includes(kind)) {
    return {
      isValid: false,
      errorKey: 'unsupportedAssetType',
    };
  }

  // 3. Extension check
  const fileName = file.name.toLowerCase();
  const allowedExtensions = MIME_TO_EXTENSIONS[mimeType];
  if (!allowedExtensions) {
    return {
      isValid: false,
      errorKey: 'unsupportedAssetType',
    };
  }

  const hasValidExtension = allowedExtensions.some((ext) => fileName.endsWith(ext));
  if (!hasValidExtension) {
    return {
      isValid: false,
      errorKey: 'invalidFileExtension',
    };
  }

  return { isValid: true };
}
