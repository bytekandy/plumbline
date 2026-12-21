import api, { route } from '@forge/api';
import { allowsUpdate } from './permissions.js';
import { htmlToText } from './text.js';

/**
 * Confluence calls: read a page's text, and check whether the current user may edit it.
 */

// Page ids are numbers. Refuse anything else before it goes anywhere near a URL.
export const isPageId = (value) => /^\d{1,20}$/.test(String(value ?? ''));

/**
 * Read the page body as plain text. Used by the runner (as the app) to check that the
 * approved sentence is still on the page.
 * Returns { status: 'ok', text, title } or { status: 'missing' } when the page was deleted.
 */
export const fetchPage = async (pageId) => {
  if (!isPageId(pageId)) throw new Error('Invalid page id.');
  const res = await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}?body-format=storage`, {
    headers: { Accept: 'application/json' },
  });
  if (res.status === 404) return { status: 'missing' };
  if (!res.ok) throw new Error(`Page read failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
  const page = await res.json();
  const html = page.body?.storage?.value ?? '';
  return { status: 'ok', title: page.title, text: htmlToText(html), html };
};

/**
 * When was the page last edited (the date of its current version, by anyone)? Used for the macro's
 * "Last edited" line. No body is requested, so this is a small call. Returns null if it cannot be read,
 * and the macro then simply leaves the date out.
 */
export const fetchPageEditedAt = async (pageId) => {
  if (!isPageId(pageId)) return null;
  try {
    const res = await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}`, { headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    return (await res.json()).version?.createdAt ?? null;
  } catch {
    return null;
  }
};

/**
 * May the person who clicked this button edit the page?
 * Uses `asUser()`, so Confluence itself answers with that person's permissions.
 * We use it to protect actions that create, pause or delete rules.
 */
export const canEditPage = async (pageId) => {
  if (!isPageId(pageId)) return false;
  // The old v1 endpoint (/wiki/rest/api/content/{id}?expand=operations) was removed (HTTP 410), so use v2.
  const res = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${pageId}/operations`, {
    headers: { Accept: 'application/json' },
  });
  // No access to the page at all means no edit access either.
  if (res.status === 403 || res.status === 404) return false;
  if (!res.ok) throw new Error(`Permission check failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
  return allowsUpdate(await res.json());
};

/**
 * May the person making this request open the page? Used before telling anyone about its rules.
 * 403 and 404 both mean no (Confluence hides pages from people who cannot see them).
 * Any other failure throws, so "Confluence is down" is never mistaken for "yes".
 */
export const canViewPage = async (pageId) => {
  const res = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${pageId}`, { headers: { Accept: 'application/json' } });
  if (res.status === 403 || res.status === 404) return false;
  if (!res.ok) throw new Error(`Checking page access failed (${res.status})`);
  return true;
};
