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

Quill.register(Divider, true);
Quill.register(AssetImage, true);
Quill.import("ui/icons").divider =
  '<svg viewBox="0 0 18 18"><line class="ql-stroke" x1="2" x2="16" y1="9" y2="9"></line></svg>';
