// The student's Canvas settings page, where access tokens are made, from the
// address as typed on Connect. Null until it looks like a whole address.
export function canvasSettingsUrl(typed: string): string | null {
  const text = typed.trim();
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    // A dot and an ending of two letters or more: not "school." or "school.i".
    if (!/[^.]\.[a-z]{2,}$/i.test(url.hostname)) return null;
    return `${url.origin}/profile/settings`;
  } catch {
    return null;
  }
}
