import type { Op } from "quill-delta";

/** Wire format of a Quill Delta: plain JSON, safe to send over a socket or store in a database. */
export interface DeltaJSON {
  ops: Op[];
}

/** An edit as sent by a client. `seq` counts that client's edits from 1. */
export interface ClientOp {
  clientId: string;
  seq: number;
  /** The server revision the client had seen when it made this edit. */
  baseRevision: number;
  delta: DeltaJSON;
}

/** An edit after the server has ordered it. `revision` is the document revision it produced. */
export interface ServerOp {
  revision: number;
  clientId: string;
  seq: number;
  delta: DeltaJSON;
}

export type RejectReason =
  "malformed" | "gap" | "invalid-base" | "invalid-delta" | "resync-required" | "too-large";

export type ReceiveResult =
  | { status: "applied"; op: ServerOp }
  /** Same `seq` seen again: nothing applied. `revision` is where the original landed (re-send it). */
  | { status: "duplicate"; revision: number }
  | { status: "stale" }
  | { status: "rejected"; reason: RejectReason };

export type ClientState = "synced" | "awaiting-ack" | "awaiting-ack-with-buffer";
