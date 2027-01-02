// jsdom does no layout, and Quill asks where the caret is whenever it scrolls it into view.
const nowhere = () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 });
Range.prototype.getBoundingClientRect ??= nowhere;
Range.prototype.getClientRects ??= () => [];
