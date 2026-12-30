import DOMPurify from "dompurify";

/**
 * Stored document HTML is untrusted: any collaborator can save any string into it.
 * Always run it through this before putting it into the page.
 */
export function sanitizeHtml(html) {
  return DOMPurify.sanitize(html ?? "", { USE_PROFILES: { html: true } });
}
