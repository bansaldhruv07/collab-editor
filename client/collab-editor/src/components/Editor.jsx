import { useEffect, useRef, useState, forwardRef, useImperativeHandle } from "react";
import Quill from "quill";
import "quill/dist/quill.snow.css";
import "../styles/editor.css";
import "../editor/formats";
import { addTable, insertDivider } from "../editor/commands";
import { guardTables } from "../editor/tableKeys";
import TableBar from "./editor/TableBar";
import { addImages, chooseImages, connectImages } from "../editor/images";
import { assetIds } from "../editor/assetRefs";
import { IMAGE_TYPES } from "../services/assetService";
import ImagePanel from "./editor/ImagePanel";
import { bindShortcuts } from "../editor/shortcuts";
import { RemoteCursorLayer } from "./remoteCursors";
import SelectionBar from "./editor/SelectionBar";
import SlashMenu from "./editor/SlashMenu";
import { labelToolbar } from "./toolbarLabels";
import { TOO_LARGE_MESSAGE, isTooLargeToSync } from "../utils/editLimits";
const TOOLBAR_OPTIONS = [
  [{ header: [1, 2, 3, false] }],
  ["bold", "italic", "underline", "strike", "code"],
  [{ list: "ordered" }, { list: "bullet" }, { list: "check" }],
  [{ indent: "-1" }, { indent: "+1" }, { align: [] }],
  ["blockquote", "code-block", "divider", "table"],
  [{ color: [] }, { background: [] }],
  ["link", "image"],
  ["clean"],
];
const Editor = forwardRef(function Editor(
  { onChange, onCursorMove, onSelectionChange, onRejected, images },
  ref,
) {
  const editorRef = useRef(null);
  const quillRef = useRef(null);
  const cursorsRef = useRef(null);
  const [quillInstance, setQuillInstance] = useState(null);
  // Quill's listeners are registered once, so they read the newest handlers from here instead of capturing old ones.
  const handlers = useRef({});
  handlers.current = { onChange, onCursorMove, onSelectionChange, onRejected, images };
  useImperativeHandle(ref, () => ({
    getContent: () => {
      if (!quillRef.current) return { delta: "", html: "" };
      return {
        delta: JSON.stringify(quillRef.current.getContents()),
        html: quillRef.current.root.innerHTML,
      };
    },
    setContent: (deltaString) => {
      if (!quillRef.current) return;
      try {
        const delta = JSON.parse(deltaString);
        quillRef.current.setContents(delta, "api");
      } catch {
        quillRef.current.setText(deltaString, "api");
      }
      // A freshly loaded document has no history: undoing past the load would blank the editor.
      quillRef.current.history.clear();
    },
    // Quill moves the caret and selection to follow an API change, so we must not "restore" an old position.
    applyDelta: (delta) => {
      quillRef.current?.updateContents(delta, "api");
    },
    /** Read-only until the document has loaded, so nobody types into a blank editor. */
    enable: (enabled) => {
      quillRef.current?.enable(enabled);
    },
    getQuill: () => quillRef.current,
    focus: () => {
      if (quillRef.current) {
        quillRef.current.focus();
      }
    },
    setCursor: (userId, range, color, name) => {
      cursorsRef.current?.setCursor(userId, range, color, name);
    },
    setSelection: (userId, range, color, name) => {
      cursorsRef.current?.setSelection(userId, range, color, name);
    },
  }));
  useEffect(() => {
    if (quillRef.current) return;
    const quill = new Quill(editorRef.current, {
      theme: "snow",
      modules: {
        table: true,
        toolbar: {
          container: TOOLBAR_OPTIONS,
          handlers: {
            divider() {
              insertDivider(this.quill);
            },
            image() {
              chooseImages(this.quill);
            },
            table() {
              addTable(this.quill);
            },
          },
        },
        // Undo only what THIS person typed. Without `userOnly`, other people's edits (applied as "api" changes) land on
        // the undo stack too, and Ctrl+Z would remove their words. With it, Quill also shifts the stack past every
        // remote edit, so an undo still hits the right place in a document that changed under it.
        history: { userOnly: true, delay: 1000, maxStack: 200 },
        // Pasted and dropped pictures are uploaded, not written into the document.
        uploader: {
          mimetypes: IMAGE_TYPES,
          handler(range, files) {
            addImages(this.quill, files, range);
          },
        },
      },
      placeholder: "Write, or type / for blocks",
    });
    quillRef.current = quill;
    quill.root.setAttribute("role", "textbox");
    quill.root.setAttribute("aria-multiline", "true");
    quill.root.setAttribute("aria-label", "Document text");
    setQuillInstance(quill);
    labelToolbar(quill.getModule("toolbar").container);
    cursorsRef.current = new RemoteCursorLayer(quill);
    bindShortcuts(quill);
    guardTables(quill);
    connectImages(quill, {
      upload: (file) => handlers.current.images.upload(file),
      onError: (message) => handlers.current.onRejected?.(message),
    });
    quill.enable(false); // the sync session enables it once the document has loaded
    quill.on("text-change", (delta, oldDelta, source) => {
      // Every change, ours or remote, moves other people's carets with the text.
      cursorsRef.current?.follow(delta);
      if (source !== "user") return;
      // Taken straight back out, before the sync session hears of it: it could never be sent.
      if (isTooLargeToSync(delta)) {
        quill.updateContents(delta.invert(oldDelta), "api");
        handlers.current.onRejected?.(TOO_LARGE_MESSAGE);
        return;
      }
      handlers.current.onChange?.(delta, quill.root.innerHTML);
      // A picture that arrived with a paste may belong to another document: its readers need it here too.
      for (const id of assetIds(delta.ops)) handlers.current.images?.link(id).catch(() => {});
    });
    quill.on("selection-change", (range, oldRange, source) => {
      if (source !== "user") return;
      handlers.current.onCursorMove?.(range);
      handlers.current.onSelectionChange?.(range);
    });
  }, []);
  return (
    <div className="document-sheet">
      <div ref={editorRef} style={{ flex: 1, display: "flex", flexDirection: "column" }} />
      {quillInstance && (
        <>
          <SelectionBar quill={quillInstance} />
          <SlashMenu quill={quillInstance} />
          <ImagePanel quill={quillInstance} />
          <TableBar quill={quillInstance} />
        </>
      )}
    </div>
  );
});
export default Editor;
