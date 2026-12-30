// The document a new user can create with one click. It explains the product by being a document you can edit.
const line = (text, format) => [
  { insert: text },
  { insert: "\n", ...(format ? { attributes: format } : {}) },
];

const ops = [
  ...line("Welcome to Converge", { header: 1 }),
  ...line("This is a real document. Edit anything here; nothing you do can break it."),
  ...line("Try it with another person", { header: 2 }),
  ...line("Open Share, invite someone as an editor or a viewer, or create an invite link.", {
    list: "bullet",
  }),
  ...line("Type at the same time. Both edits are kept, in the right place.", { list: "bullet" }),
  ...line("Go offline (turn off wifi) and keep typing. Your words merge back when you return.", {
    list: "bullet",
  }),
  ...line("Look around", { header: 2 }),
  ...line("Press Ctrl+K (Cmd+K on a Mac) to jump anywhere or open a document.", {
    list: "bullet",
  }),
  ...line("Open Version history, name this moment, then change the text and compare.", {
    list: "bullet",
  }),
  ...line("Ctrl+Z undoes only your own typing, never a collaborator's.", { list: "bullet" }),
  ...line("See how it works", { header: 2 }),
  ...line("The Network playground shows two editors through a network you can break on purpose."),
];

const sampleDocument = {
  id: "sample",
  name: "Welcome to Converge",
  content: JSON.stringify({ ops }),
  htmlContent: "",
};

export default sampleDocument;
