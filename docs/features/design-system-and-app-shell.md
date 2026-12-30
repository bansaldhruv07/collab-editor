# Feature: design system, app shell and writing aids

## What it is (plain English)

The whole interface now shares one look: warm "paper and ink" colours, a single vermilion accent, serif headings and a serif reading face inside documents, and a coral-on-charcoal dark mode. Around it:

- **A sidebar shell** (Library: All, Mine, Shared with me, Starred, Recycle bin; Explore: the network playground; your account menu). On a phone it becomes a slide-out drawer. The editor page keeps its own toolbar.
- **A dashboard** with a greeting, three count-up stat cards, tabs (All, Mine, Shared with me, Starred) with a sliding highlight, search (press `/`), sort, a grid or list layout that is remembered, and document cards drawn as coloured paper (one colour per document, chosen from its id). Hover lifts and tilts a card; the star pops when pressed.
- **Writing aids in the editor:** a live **Outline** of headings (click to jump), **Focus mode** (Ctrl/Cmd+Shift+F, Esc to leave), a **page width** switch (narrow, normal, wide, remembered) and a floating **status bar** with words, characters, reading time and how many other people are here.
- **Motion with a purpose:** pages ease in on navigation, cards enter one after another, toasts slide in with a countdown bar, the theme icon spins, the logo draws itself. Everything animated is switched off for people who prefer reduced motion.

## Why we need it (what breaks without it)

Before, the app looked like a template: indigo on slate, inline styles in every component, no way to see "what is shared with me", no outline for long documents, and nothing to make the product feel like a place to work in.

## How it works

- **Tokens, not colours.** `client/collab-editor/src/index.css` defines every colour, radius, shadow and timing as a CSS variable, once for light and once for dark (`[data-theme="dark"]`). Components only read variables, so the look changes in one file. White text on the accent is at least 4.5:1 in both themes.
- **Shared styles** live in `styles/app.css` (shell, dashboard, cards, toasts, editor extras). Landing, playground and editor styles use the same tokens.
- **Views are client-side filters** over the loaded documents (up to 60 per page): Mine = you are the owner, Shared = you are not, Starred = in your starred set. The sidebar links set `?view=`.
- **Stars are a convenience, not shared data.** They live in `localStorage` per person (`useStarred`), so another device does not see them.
- **The outline** is computed from the editor's Delta (`utils/outline.js`): a heading's level is on the newline that ends the line, so text is collected until a newline arrives. It updates 200 ms after any change, including other people's edits.
- **Optimistic rename:** the dashboard shows the new title at once and puts the old one back if the server refuses.

## Where in the code

| Concern | File |
|---|---|
| Tokens, base styles, keyframes | `client/collab-editor/src/index.css` |
| Shell, dashboard, card, toast, editor-extras styles | `src/styles/app.css` |
| Sidebar shell | `src/components/Layout.jsx` |
| Dashboard and card | `src/pages/DashboardPage.jsx`, `src/components/DocumentCard.jsx` |
| Outline, status bar, focus mode | `src/components/OutlinePanel.jsx`, `StatusBar.jsx`, `src/pages/EditorPage.jsx` |
| Small pure helpers | `src/utils/outline.js`, `relativeTime.js`, `docColor.js`; `src/hooks/useStarred.js` |
| Icons and logo | `src/components/Icons.jsx`, `Logo.jsx` |

## Why this design, and what we rejected

- **A CSS-variable design system** over a component library: the app already used variables everywhere, and a palette change is one file. A library would have been a larger rewrite for the same look.
- **Warm paper and ink with a serif** instead of the default indigo-on-slate. The product is about writing, and the interface should look like it belongs next to a document.
- **System font stacks** (including Palatino/Georgia for the serif) instead of web fonts: no download, no layout shift, works offline. The cost is that the serif differs a little per operating system.
- **Client-side view filters** rather than new server queries: enough for one page of documents, with no API change. See the limits.

## Trade-offs and limits

- "Mine", "Shared with me" and "Starred" filter only the documents on the current page (up to 60). With more documents than that, a document on another page does not show in the filtered view until you page to it. A server-side filter is the proper fix.
- Stars are per browser.
- The stat cards count the loaded page, except the total, which is the server's count.
- Dark-mode document thumbnails are dimmed with a CSS filter; they are decorative.
- Focus mode hides the page chrome but does not go full-screen.

## How I can test it myself

```bash
npm test -w collab-editor -- redesign design   # card, outline, status bar, stars, helpers
npm run e2e                                    # the real pages in a browser
npm run dev                                    # sign in, then open /dashboard, a document, /playground
```

By hand: star a document, switch to Starred, switch layout, open a document, press the outline button and Ctrl+Shift+F, toggle dark mode, then shrink the window under 880 px wide.
