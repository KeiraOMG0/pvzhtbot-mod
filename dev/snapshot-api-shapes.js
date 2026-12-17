// dev/snapshot-api-shapes.js
// Paste into the browser console on any pvzhtbot.com page while logged in.
// Read-only. Hits every confirmed endpoint once and prints a compact
// summary of each response's shape, so a site-side change can be spotted
// in seconds by comparing this output against site-research/docs/.

(async () => {
  const BASE = 'https://api.pvzhtbot.com/tbotapp';
  const get = async (path) => {
    const res = await fetch(`${BASE}${path}`, { credentials: 'include' });
    let body;
    try { body = await res.json(); } catch { body = '<non-JSON body>'; }
    return { status: res.status, body };
  };

  const shapeOf = (body) => {
    if (Array.isArray(body)) return `array[${body.length}]`;
    if (body && typeof body === 'object') return `object{${Object.keys(body).join(',')}}`;
    return typeof body;
  };

  // NOTE: endpoint names changed server-side on 2026-12-16 (Tbone renamed
  // several list routes). Old -> new, with old paths that now 404:
  //   /cardinfo/     -> /cards/          (bare array)
  //   /heroinfo/     -> /heroes/         ({count, results})
  //   /keeporscrap/  -> /keep-or-scrap/  (count stayed /keeporscrap/count/)
  //   /user-cards/   -> /collection/     ({authenticated,profile_id,cards,catalog,missing_cards})
  // (/user-cards/ sub-routes create|count|classes|available|<id> are unchanged.)
  const endpoints = [
    '/profile/me/',
    '/collection/',
    '/user-cards/count/',
    '/user-cards/classes/?side=Plants',
    '/user-cards/classes/?side=Zombie',
    '/cards/',
    '/card-count/',
    '/decklists/',
    '/decklist-count/',
    '/heroes/',
    '/keep-or-scrap/',
    '/profiles/',
    '/profiles/count/',
    '/user-decks/',
    '/legacy-decklists/',
    '/public-decks/',
  ];

  // Routes that MUST be gone now (so a future snapshot catches it if Tbone
  // ever restores or re-renames them, instead of us silently guessing).
  const shouldBe404 = ['/cardinfo/', '/heroinfo/', '/keeporscrap/', '/user-cards/'];

  console.log('--- pvzhtbot.com API shape snapshot ---');
  for (const path of endpoints) {
    try {
      const { status, body } = await get(path);
      console.log(`${status} ${path}\n  shape: ${shapeOf(body)}`);
      const arr = Array.isArray(body) ? body : body?.cards || body?.results || body?.decks || body?.profiles;
      if (Array.isArray(arr) && arr.length) {
        console.log(`  sample[0]:`, arr[0]);
      }
    } catch (err) {
      console.log(`ERROR ${path}: ${err.message}`);
    }
  }

  // available/ needs a real side+class; use whatever this account's
  // first class actually is instead of hardcoding one that might not exist.
  try {
    const { body: classesBody } = await get('/user-cards/classes/?side=Plants');
    const firstClass = classesBody.classes?.[0];
    if (firstClass) {
      const { status, body } = await get(`/user-cards/available/?side=Plants&class=${firstClass}`);
      console.log(`${status} /user-cards/available/?side=Plants&class=${firstClass}\n  shape: ${shapeOf(body)}`);
      if (body?.cards?.length) console.log('  sample[0]:', body.cards[0]);
      else console.log('  (0 cards returned for this combo - try a different class if you need a sample)');
    }
  } catch (err) {
    console.log(`ERROR available/: ${err.message}`);
  }

  // Drift check: confirm the old renamed paths really are gone. If one of
  // these starts returning 200 again, the mapping above needs revisiting.
  console.log('--- drift check (these should all be 404) ---');
  for (const path of shouldBe404) {
    try {
      const { status } = await get(path);
      const flag = status === 404 ? 'ok (gone)' : `!! UNEXPECTED ${status} — endpoint map may be stale`;
      console.log(`${status} ${path}  ${flag}`);
    } catch (err) {
      console.log(`ERROR ${path}: ${err.message}`);
    }
  }

  console.log('--- done ---');
})();
