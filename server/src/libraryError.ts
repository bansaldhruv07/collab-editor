/** A request the library refuses. The error handler answers with `status` and the message. */
export class LibraryError extends Error {
  override readonly name = "LibraryError";
  constructor(
    readonly status: 400 | 404 | 409,
    message: string,
  ) {
    super(message);
  }
}
