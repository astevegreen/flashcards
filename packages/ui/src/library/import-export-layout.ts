/**
 * Height cap of the Decks "Import / Export / Create" panel, shared by the lazy panel and its
 * Suspense fallback in LibraryScreen. The panel is as tall as its content, up to this cap (a fixed
 * height left a large empty block under the short Import and Create tabs); past the cap the body
 * inside scrolls, so a long import route or summary never pushes the deck list away.
 */
export const IMPORT_EXPORT_PANEL_HEIGHT = 'max-h-[36rem]';
