import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import Quill from "quill";
import "quill/dist/quill.snow.css";

/**
 * A small Quill editor for the playground: no toolbar, no network knowledge. The page connects it to a SyncSession the
 * same way the real editor page does (local typing out through `onUserChange`, remote edits in through `applyDelta`).
 */
const PlaygroundEditor = forwardRef(function PlaygroundEditor({ label, onUserChange }, ref) {
  const hostRef = useRef(null);
  const quillRef = useRef(null);
  const handlerRef = useRef(onUserChange);
  handlerRef.current = onUserChange;

  useImperativeHandle(ref, () => ({
    setContent: (content) => {
      quillRef.current?.setContents(content, "api");
      quillRef.current?.history.clear();
    },
    applyDelta: (delta) => quillRef.current?.updateContents(delta, "api"),
    enable: (enabled) => quillRef.current?.enable(enabled),
    getQuill: () => quillRef.current,
    /** Types text at a position as if the person had typed it. */
    typeAt: (index, text) => quillRef.current?.insertText(index, text, "user"),
  }));

  useEffect(() => {
    if (quillRef.current) return;
    const quill = new Quill(hostRef.current, {
      theme: "snow",
      modules: { toolbar: false, history: { userOnly: true, delay: 1000, maxStack: 100 } },
      placeholder: "Type here...",
    });
    quill.root.setAttribute("aria-label", label);
    quill.enable(false); // enabled once the session has joined
    quill.on("text-change", (delta, _old, source) => {
      if (source === "user") handlerRef.current?.(delta);
    });
    quillRef.current = quill;
  }, [label]);

  return <div ref={hostRef} className="playground-quill" />;
});

export default PlaygroundEditor;
