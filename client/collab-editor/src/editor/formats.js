// The formats this app adds to Quill. Import it before creating any Quill instance that shows a document.
import Quill from "quill";
import { assetIdOf, assetRef } from "./assetRefs";
import { showAsset } from "./showAsset";

const BlockEmbed = Quill.import("blots/block/embed");

/** A horizontal rule. Stored as the embed { divider: true }, on a line of its own. */
class Divider extends BlockEmbed {
  static blotName = "divider";
  static tagName = "HR";

  static value() {
    return true;
  }
}

const QuillImage = Quill.import("formats/image");

/** An image that may be a stored one: kept as "asset:<id>" in the document, fetched and shown from memory. */
class AssetImage extends QuillImage {
  static create(value) {
    const id = assetIdOf(value);
    if (!id) return super.create(value);
    const node = super.create();
    node.setAttribute("data-asset", id);
    showAsset(node, id);
    return node;
  }

  static value(node) {
    const id = node.getAttribute("data-asset");
    return id ? assetRef(id) : node.getAttribute("src");
  }
}

const QuillTable = Quill.import("modules/table");

/**
 * Quill's table support, minus its habit of filling in missing cells on whichever screen notices first: two screens
 * doing that at once adds the cells twice. The server mends tables instead, once (`repairTables` in the sync engine).
 */
class SharedTable extends QuillTable {
  listenBalanceCells() {}
}

Quill.register("modules/table", SharedTable, true);

const QuillCell = Quill.import("formats/table");
const NOT_IN_CELLS = ["header", "list", "blockquote", "code-block"];

/** A heading or a list is a different kind of line, so making a cell one would take it out of the table. */
class SharedCell extends QuillCell {
  format(name, value) {
    if (value && NOT_IN_CELLS.includes(name)) return;
    super.format(name, value);
  }
}

// After the module, which registers Quill's own cell.
Quill.register(SharedCell, true);
Quill.register(Divider, true);
Quill.register(AssetImage, true);
Quill.import("ui/icons").divider =
  '<svg viewBox="0 0 18 18"><line class="ql-stroke" x1="2" x2="16" y1="9" y2="9"></line></svg>';
