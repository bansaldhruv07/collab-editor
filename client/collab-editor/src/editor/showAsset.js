import { assetUrl } from "../services/assetService";

const RETRY_MS = 2500;

/**
 * Puts a stored picture into an <img>. Retries once: someone who pasted it from another document may still be telling
 * the server that it belongs here too.
 */
export function showAsset(img, id, retry = true) {
  assetUrl(id).then(
    (url) => {
      img.removeAttribute("data-missing");
      img.setAttribute("src", url);
    },
    () => {
      img.setAttribute("data-missing", "");
      if (retry) window.setTimeout(() => showAsset(img, id, false), RETRY_MS);
    },
  );
}

export function showAssetsIn(node) {
  for (const img of node?.querySelectorAll("img[data-asset]") ?? []) {
    showAsset(img, img.getAttribute("data-asset"));
  }
}
