// Which ad brought the person: the ad link carries fbclid (Meta) and utm_campaign. Kept in this
// browser for 28 days and sent with the sign-up form only; no cookie and no Meta script on the site.
const KEY = 'bm-origem';
const TTL_MS = 28 * 86_400_000;

export type AdSource = { fbc?: string; campaign?: string };

export function saveAdSource(search: string, now = Date.now()) {
  const q = new URLSearchParams(search);
  const fbclid = q.get('fbclid');
  const campaign = q.get('utm_campaign');
  if (!fbclid && !campaign) return;
  const old = readAdSource(now);
  try {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        fbc: fbclid ? `fb.1.${now}.${fbclid}`.slice(0, 300) : old.fbc,
        campaign: campaign ? campaign.slice(0, 60) : old.campaign,
        at: now,
      }),
    );
  } catch {
    // Storage blocked: the sign-up works the same, without the ad.
  }
}

export function readAdSource(now = Date.now()): AdSource {
  try {
    const o = JSON.parse(localStorage.getItem(KEY) ?? 'null') as
      (AdSource & { at?: number }) | null;
    if (!o?.at || now - o.at > TTL_MS) return {};
    return { ...(o.fbc && { fbc: o.fbc }), ...(o.campaign && { campaign: o.campaign }) };
  } catch {
    return {};
  }
}
