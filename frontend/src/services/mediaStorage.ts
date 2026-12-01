/**
 * Free Media Storage Adapter (Zero Firebase Blaze Storage Needed)
 * ===============================================================
 * Firebase Cloud Storage requires the Blaze plan (as of Feb 2026).
 * Instead, IntelliCross stores training images and consented audio clips via:
 *   1. Cloudinary Free Tier (unsigned upload preset via VITE_CLOUDINARY_*)
 *   2. Local Browser IndexedDB fallback (with object URL / data URL) when Cloudinary is not configured.
 * Only lightweight metadata + URLs are stored in Cloud Firestore.
 */

const DB_NAME = 'intellicross_media_v1';
const STORE_NAME = 'blobs';

function openMediaDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveBlobToIndexedDb(id: string, blob: Blob): Promise<string> {
  const db = await openMediaDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(blob, id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  return URL.createObjectURL(blob);
}

export async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export interface StoredMediaResult {
  url: string;
  provider: 'cloudinary' | 'indexeddb';
  publicId?: string;
}

export function isCloudinaryConfigured(): boolean {
  const cloudName = import.meta.env?.VITE_CLOUDINARY_CLOUD_NAME || '';
  const preset = import.meta.env?.VITE_CLOUDINARY_UPLOAD_PRESET || '';
  return Boolean(
    cloudName &&
      preset &&
      !cloudName.includes('your_') &&
      !preset.includes('your_')
  );
}

export async function uploadMediaFile(
  file: Blob,
  filename: string,
  resourceType: 'image' | 'video' | 'raw' = 'image'
): Promise<StoredMediaResult> {
  if (isCloudinaryConfigured()) {
    const cloudName = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME;
    const preset = import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET;
    const formData = new FormData();
    formData.append('file', file, filename);
    formData.append('upload_preset', preset);

    const endpoint = `https://api.cloudinary.com/v1_1/${cloudName}/${resourceType}/upload`;
    const response = await fetch(endpoint, { method: 'POST', body: formData });
    if (response.ok) {
      const json = await response.json();
      return {
        url: json.secure_url,
        provider: 'cloudinary',
        publicId: json.public_id,
      };
    }
    console.warn('[IntelliCross] Cloudinary upload failed, falling back to IndexedDB.');
  }

  const key = `${Date.now()}-${filename}`;
  try {
    await saveBlobToIndexedDb(key, file);
  } catch {
    // IndexedDB unavailable (e.g. private browsing) — data URL still works
  }
  const url = await blobToDataUrl(file);
  return {
    url,
    provider: 'indexeddb',
  };
}
