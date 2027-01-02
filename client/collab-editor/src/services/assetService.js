// Pictures live on the server, and only people who can open their document may fetch them. So they cannot be plain
// <img src> links: they are fetched with the person's token and shown from memory.
import api from "./api";

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

const files = new Map(); // id -> Promise<Blob>
const urls = new Map(); // id -> Promise<object URL>

/** Remembers what a request gave, but not a failure, so that it can be tried again. */
function remember(cache, id, make) {
  if (!cache.has(id)) {
    const made = make();
    cache.set(id, made);
    made.catch(() => cache.delete(id));
  }
  return cache.get(id);
}

const blobOf = (id) =>
  remember(files, id, () =>
    api.get(`/assets/${id}`, { responseType: "blob" }).then((response) => response.data),
  );

export const assetUrl = (id) =>
  remember(urls, id, () => blobOf(id).then((blob) => URL.createObjectURL(blob)));

/** The picture written out in full, for a file that has to stand on its own. */
export const assetDataUrl = (id) =>
  blobOf(id).then(
    (blob) =>
      new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      }),
  );

/** Returns the new picture's id. Throws an Error whose message can be shown to the person. */
export async function uploadImage(documentId, file) {
  if (!IMAGE_TYPES.includes(file.type)) {
    throw new Error("Only PNG, JPEG, GIF and WebP images can be added.");
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error("That image is too large. The limit is 5 MB.");
  }
  try {
    const { data } = await api.post(`/documents/${documentId}/assets`, file, {
      headers: { "Content-Type": file.type },
    });
    files.set(data._id, Promise.resolve(file));
    return data._id;
  } catch (error) {
    throw new Error(error.response?.data?.message || "The image could not be uploaded.", {
      cause: error,
    });
  }
}

/** For a picture pasted from elsewhere: lets this document's readers see it too. */
export const linkImage = (documentId, id) => api.put(`/documents/${documentId}/assets/${id}`);

/** On signing out: the next person in this tab must not find the last one's pictures in memory. */
export function forgetImages() {
  for (const url of urls.values()) url.then((value) => URL.revokeObjectURL(value)).catch(() => {});
  urls.clear();
  files.clear();
}
