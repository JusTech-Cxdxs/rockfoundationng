/** Job Card photos (pure): what may be uploaded, and the stages a photo belongs to. */

export const PHOTO_STAGES = [
  { key: 'CHECK_IN', label: 'At check-in' },
  { key: 'WORK', label: 'During the work' },
  { key: 'QUALITY', label: 'Quality check' },
  { key: 'COLLECTION', label: 'At collection' },
] as const;
export type PhotoStage = (typeof PHOTO_STAGES)[number]['key'];
export const isPhotoStage = (v: unknown): v is PhotoStage => PHOTO_STAGES.some((s) => s.key === v);
export const photoStageLabel = (v: string): string => PHOTO_STAGES.find((s) => s.key === v)?.label ?? 'Photo';

/**
 * A photo added by mistake can be taken off by the person who added it until
 * its stage is finished: check-in photos until the work starts, work photos
 * until the work is done, quality-check photos until the vehicle is ready for
 * collection, collection photos until it is collected. After that it is part
 * of the record. A cancelled job keeps every photo.
 */
const STAGE_OPEN: Record<PhotoStage, readonly string[]> = {
  CHECK_IN: ['CHECKED_IN', 'AWAITING_CUSTOMER_APPROVAL'],
  WORK: ['CHECKED_IN', 'AWAITING_CUSTOMER_APPROVAL', 'IN_PROGRESS', 'AWAITING_PARTS'],
  QUALITY: ['CHECKED_IN', 'AWAITING_CUSTOMER_APPROVAL', 'IN_PROGRESS', 'AWAITING_PARTS', 'QUALITY_CHECK', 'COMPLETED'],
  COLLECTION: ['CHECKED_IN', 'AWAITING_CUSTOMER_APPROVAL', 'IN_PROGRESS', 'AWAITING_PARTS', 'QUALITY_CHECK', 'COMPLETED', 'READY_FOR_COLLECTION', 'CLOSED'],
};
export function photoStageOpen(stage: string, jobStatus: string): boolean {
  return isPhotoStage(stage) && STAGE_OPEN[stage].includes(jobStatus);
}
/** The stage a new photo most likely belongs to, from where the job is now (the person can still pick another open one). */
export function photoStageFor(jobStatus: string): PhotoStage {
  if (['CHECKED_IN', 'AWAITING_CUSTOMER_APPROVAL'].includes(jobStatus)) return 'CHECK_IN';
  if (['IN_PROGRESS', 'AWAITING_PARTS'].includes(jobStatus)) return 'WORK';
  if (['QUALITY_CHECK', 'COMPLETED'].includes(jobStatus)) return 'QUALITY';
  return 'COLLECTION';
}
/** Who may remove a photo, and when (the server and the button read the same rule). */
export function mayRemovePhoto(photo: { stage: string; takenById: string | null }, viewerId: string | null | undefined, jobStatus: string): boolean {
  return Boolean(viewerId) && photo.takenById === viewerId && photoStageOpen(photo.stage, jobStatus);
}

/** Resized in the browser first (about 1280 px JPEG); this is the most the server takes. */
export const MAX_PHOTO_BYTES = 1_500_000;
export const MAX_PHOTOS_PER_JOB = 40;
/** The longest side the browser resizes a photo to before upload. */
export const RESIZE_TO = 1280;

/** What the bytes really are (from their first bytes), whatever the browser said: JPEG, PNG or WebP only. */
export function sniffImage(bytes: Uint8Array): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
  return null;
}
