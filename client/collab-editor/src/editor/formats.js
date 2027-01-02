// The formats this app adds to Quill. Import it before creating any Quill instance that shows a document.
import Quill from "quill";

const BlockEmbed = Quill.import("blots/block/embed");

/** A horizontal rule. Stored as the embed { divider: true }, on a line of its own. */
class Divider extends BlockEmbed {
  static blotName = "divider";
  static tagName = "HR";

  static value() {
    return true;
  }
}

Quill.register(Divider, true);
Quill.import("ui/icons").divider =
  '<svg viewBox="0 0 18 18"><line class="ql-stroke" x1="2" x2="16" y1="9" y2="9"></line></svg>';
