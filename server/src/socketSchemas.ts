import { z } from "zod";

// Every payload is untrusted. These schemas are the only way data gets into the socket handlers.
export const documentIdSchema = z.string().regex(/^[a-f\d]{24}$/i);

const rangeSchema = z
  .object({ index: z.number().int().min(0), length: z.number().int().min(0) })
  .nullable();

const forDocument = { documentId: documentIdSchema };

export const documentOnlySchema = z.object(forDocument);
export const rangeEventSchema = z.object({ ...forDocument, range: rangeSchema });
export const sectionFocusSchema = z.object({
  ...forDocument,
  lineIndex: z.number().int().min(0),
  lineText: z.string().max(500).optional(),
});
export const sectionBlurSchema = z.object({
  ...forDocument,
  lineIndex: z.number().int().min(0),
});

const sessionIdSchema = z.string().min(1).max(64);

// `op` is deliberately unknown here: the sync engine validates it in depth (shape, limits, fit).
export const syncOpSchema = z.object({
  ...forDocument,
  sessionId: sessionIdSchema,
  op: z.unknown(),
});

export const catchUpSchema = z.object({
  ...forDocument,
  sessionId: sessionIdSchema,
  revision: z.number().int().min(0),
});

export const recoverSchema = z.object({
  ...forDocument,
  sessionId: sessionIdSchema,
  clientId: z.string().min(1).max(128),
});

export const syncHtmlSchema = z.object({
  ...forDocument,
  sessionId: sessionIdSchema,
  revision: z.number().int().min(0),
  html: z.string().max(900_000),
});
