// Tracks the public_ids of tests this browser ran, for the "Mine" history filter.

const KEY = 'speedtest:my-tests';
const MAX = 1000; // hard cap on stored IDs

export function getMyTests(): string[] {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

export function addMyTest(publicId: string): void {
  const ids = getMyTests();
  if (ids.includes(publicId)) return;
  ids.unshift(publicId);
  if (ids.length > MAX) ids.length = MAX;
  localStorage.setItem(KEY, JSON.stringify(ids));
}

export function removeMyTest(publicId: string): void {
  const ids = getMyTests().filter((id) => id !== publicId);
  localStorage.setItem(KEY, JSON.stringify(ids));
}
