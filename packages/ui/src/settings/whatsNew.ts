/**
 * The "What's new" list in Settings, newest version first. It ships with the app, so it reads
 * offline. Add an entry when you bump the root package.json version: a test checks that the first
 * one matches.
 */
export const WHATS_NEW: readonly { version: string; changes: readonly string[] }[] = [
  {
    version: '0.1.0',
    changes: [
      'Eight more themes to pick from, such as Celadon, Sakura and Dancheong.',
      'Buttons are easier to read in the dark themes.',
      'Settings shows the version you have and can check for a newer one.',
    ],
  },
];
