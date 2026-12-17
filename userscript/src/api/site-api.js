// Site API wrapper for pvzhtbot.com — ONLY confirmed endpoints.
// Mirrors ../../site-research/scripts/site-api-wrapper.js (kept in sync
// manually; that copy is the source of truth for what's been verified
// against docs/api.md in site-research/).

import { pageFetch } from '../core/page-network.js';

// Requests go through the page's (hooked) fetch so the mod's own calls
// share the api-cache plugin with the site instead of re-downloading.
const SITE_API_BASE = 'https://api.pvzhtbot.com/tbotapp';

class PvzhtbotApiError extends Error {
  constructor(message, { status, url, body } = {}) {
    super(message);
    this.name = 'PvzhtbotApiError';
    this.status = status;
    this.url = url;
    this.body = body;
  }
}

class PvzhtbotApi {
  constructor({ baseUrl = SITE_API_BASE } = {}) {
    this.baseUrl = baseUrl;
    this._csrfToken = null;
  }

  async _get(path) {
    const url = `${this.baseUrl}${path}`;
    const res = await pageFetch(url, {
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new PvzhtbotApiError(`GET ${path} failed with ${res.status}`, {
        status: res.status,
        url,
        body: await res.text().catch(() => null),
      });
    }
    return res.json();
  }

  async _getCsrfToken({ forceRefresh = false } = {}) {
    if (this._csrfToken && !forceRefresh) return this._csrfToken;
    const data = await this._get('/csrf/');
    this._csrfToken = data.csrfToken;
    if (!this._csrfToken) {
      throw new PvzhtbotApiError('CSRF endpoint did not return a csrfToken', {
        url: `${this.baseUrl}/csrf/`,
        body: data,
      });
    }
    return this._csrfToken;
  }

  async _write(method, path, body) {
    const url = `${this.baseUrl}${path}`;
    const token = await this._getCsrfToken();
    const doFetch = (csrfToken) =>
      pageFetch(url, {
        method,
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-CSRFToken': csrfToken,
        },
        body: JSON.stringify(body),
      });

    let res = await doFetch(token);
    if (!res.ok && res.status === 403) {
      const freshToken = await this._getCsrfToken({ forceRefresh: true });
      res = await doFetch(freshToken);
    }
    if (!res.ok) {
      throw new PvzhtbotApiError(`${method} ${path} failed with ${res.status}`, {
        status: res.status,
        url,
        body: await res.text().catch(() => null),
      });
    }
    return res.json();
  }

  // ---- Identity / session ----
  async getDiscordIdentity() {
    return this._get('/auth/discord/me/');
  }

  async getMyProfile() {
    return this._get('/profile/me/');
  }

  // ---- Profiles ----
  async getProfile(username) {
    return this._get(`/profile/${encodeURIComponent(username)}/`);
  }

  async getProfileDecks(username) {
    return this._get(`/profile/${encodeURIComponent(username)}/decks/`);
  }

  async getProfileCards(username) {
    return this._get(`/profile/${encodeURIComponent(username)}/cards/`);
  }

  // ---- Cards ----
  /**
   * CONFIRMED 2026-12-16 (live): GET /cards/ — bare array of card objects
   * (cardid, card_name, card_type, side, set_rarity, ability, thumbnail…).
   * Renamed from /cardinfo/ server-side (old path now 404s).
   */
  async getAllCardInfo() {
    return this._get('/cards/');
  }

  async getCardCount() {
    return this._get('/card-count/');
  }

  /**
   * CONFIRMED 2026-12-16 (live): GET /collection/ — renamed from
   * /user-cards/ (old path now 404s). Returns
   * {authenticated, profile_id, cards, catalog, missing_cards} where
   * `cards` is [{id, card_name, quantity, card:{…full card…}}]. Consumers
   * that read `res.cards[].card_name` / `.quantity` keep working unchanged.
   */
  async getMyCards() {
    return this._get('/collection/');
  }

  async getClasses(side) {
    return this._get(`/user-cards/classes/?side=${encodeURIComponent(side)}`);
  }

  async getAvailableCards(side, cardClass) {
    return this._get(
      `/user-cards/available/?side=${encodeURIComponent(side)}&class=${encodeURIComponent(cardClass)}`
    );
  }

  async setCardQuantity(userCardId, quantity) {
    if (!Number.isInteger(quantity) || quantity < 0) {
      throw new PvzhtbotApiError('quantity must be a non-negative integer', { body: { quantity } });
    }
    return this._write('PATCH', `/user-cards/${userCardId}/`, { quantity });
  }

  /**
   * CONFIRMED: POST /user-cards/create/  body {cards: [{card_name, quantity}]}
   * Live-tested with a single new card (201, `{success, created, cards}`).
   * Multi-card-in-one-call and already-owned-conflict behavior are
   * UNCONFIRMED — see site-research/docs/cards.md. This wrapper method
   * only accepts a single card per call by design, to avoid silently
   * enabling bulk writes through an unverified code path. A caller that
   * needs to add several cards must call this once per card and should
   * add its own delay between calls (see addCardsWithRateLimit below).
   */
  async addCard(cardName, quantity) {
    if (typeof cardName !== 'string' || !cardName) {
      throw new PvzhtbotApiError('cardName must be a non-empty string', { body: { cardName } });
    }
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw new PvzhtbotApiError('quantity must be a positive integer', { body: { quantity } });
    }
    return this._write('POST', '/user-cards/create/', { cards: [{ card_name: cardName, quantity }] });
  }

  /**
   * Adds multiple cards one request at a time with a delay between each
   * call, instead of one large batched request. Exists so any future
   * "add several missing cards" feature is rate-limited by construction
   * rather than relying on the caller to remember to throttle.
   * `delayMs` defaults to 1000ms between requests.
   */
  async addCardsWithRateLimit(items, { delayMs = 1000, onProgress } = {}) {
    const results = [];
    for (let i = 0; i < items.length; i++) {
      const { cardName, quantity } = items[i];
      const result = await this.addCard(cardName, quantity);
      results.push(result);
      if (onProgress) onProgress(i + 1, items.length, result);
      if (i < items.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
    return results;
  }

  // deleteCard() intentionally omitted: that endpoint is only INFERRED,
  // not confirmed. See site-research/docs/api.md.

  // ---- Decklists ----
  async getAllDecklists() {
    return this._get('/decklists/');
  }

  async getDecklistCount() {
    return this._get('/decklist-count/');
  }

  /** CONFIRMED: GET /user-decks/ - {success, decks: []} - this account's own decks */
  async getMyDecks() {
    return this._get('/user-decks/');
  }

  // createDeck() intentionally omitted: POST .../user-decks/create/ is
  // only INFERRED from bundled-JS string matches, never independently
  // triggered/confirmed. See site-research/docs/decklists.md.

  /** CONFIRMED 2026-11-03: GET /legacy-decklists/ - bare array, decklists/ shape + inspiration/optimization/dates/deck_doc. Read by /legacydecks. */
  async getLegacyDecklists() {
    return this._get('/legacy-decklists/');
  }

  /** CONFIRMED 2026-11-03: GET /public-decks/ - {success, decks: [...], count}. Public user-made decks, read by /publicdecks. */
  async getPublicUserDecks() {
    return this._get('/public-decks/');
  }

  // ---- Heroes ----
  /**
   * CONFIRMED 2026-12-16 (live): GET /heroes/ — renamed from /heroinfo/
   * (old path now 404s). Returns {count, results:[…]} (still the shape
   * hero-reference destructures as `{ results }`).
   */
  async getAllHeroInfo() {
    return this._get('/heroes/');
  }

  // ---- Guides / misc ----
  /**
   * CONFIRMED 2026-11-03: GET /keeporscrap/ - bare array, one entry per
   * side/class (+ one "Intro/Explanation" entry): {tierid, side,
   * card_class, image, reasoning, creator, faq}. `reasoning` is text with
   * `Craft:`/`Use:`/`Hold:`/`Usable:`/`Niche:` section lines and
   * **bold** card names. Read by /keeporscrap.
   *
   * CONFIRMED 2026-12-16 (live): the LIST path was renamed to
   * /keep-or-scrap/ (old /keeporscrap/ now 404s); the count path stayed
   * /keeporscrap/count/.
   */
  async getKeepOrScrap() {
    return this._get('/keep-or-scrap/');
  }

  /** CONFIRMED 2026-11-03: GET /site-updates/ - bare array of {id, title, page_url, content, category, published, ...}. Read by /updates. */
  async getSiteUpdates() {
    return this._get('/site-updates/');
  }
}

export { PvzhtbotApi, PvzhtbotApiError, SITE_API_BASE };
