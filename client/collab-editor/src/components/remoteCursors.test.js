import Delta from "quill-delta";
import { describe, expect, it } from "vitest";
import { transformRange } from "./remoteCursors";

// A remote person's caret or selection must follow the text as other people edit around it.
describe("transformRange", () => {
  it("moves a caret to the right when text is inserted before it", () => {
    const edit = new Delta().retain(2).insert("abc");
    expect(transformRange({ index: 5, length: 0 }, edit)).toEqual({ index: 8, length: 0 });
  });

  it("leaves a caret alone when text is inserted after it", () => {
    const edit = new Delta().retain(9).insert("abc");
    expect(transformRange({ index: 5, length: 0 }, edit)).toEqual({ index: 5, length: 0 });
  });

  it("moves a caret left when text before it is deleted", () => {
    const edit = new Delta().retain(1).delete(3);
    expect(transformRange({ index: 5, length: 0 }, edit)).toEqual({ index: 2, length: 0 });
  });

  it("collapses a caret to the start of a deleted range that contained it", () => {
    const edit = new Delta().retain(2).delete(6);
    expect(transformRange({ index: 5, length: 0 }, edit)).toEqual({ index: 2, length: 0 });
  });

  it("grows a selection when text is inserted inside it", () => {
    const edit = new Delta().retain(6).insert("XX");
    expect(transformRange({ index: 4, length: 5 }, edit)).toEqual({ index: 4, length: 7 });
  });

  it("shrinks a selection when part of it is deleted", () => {
    const edit = new Delta().retain(5).delete(2);
    expect(transformRange({ index: 4, length: 5 }, edit)).toEqual({ index: 4, length: 3 });
  });

  it("shifts a whole selection when text is inserted before it", () => {
    const edit = new Delta().insert("12345");
    expect(transformRange({ index: 4, length: 5 }, edit)).toEqual({ index: 9, length: 5 });
  });

  it("never returns a negative index or length", () => {
    const edit = new Delta().delete(20);
    const moved = transformRange({ index: 4, length: 5 }, edit);
    expect(moved.index).toBeGreaterThanOrEqual(0);
    expect(moved.length).toBeGreaterThanOrEqual(0);
  });
});
