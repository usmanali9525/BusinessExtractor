// Injected into the Google Maps tab by the popup (after shared.js). Clicks through every
// result in the left-hand results list, reads the details panel, then scrolls the list to
// load more. Runs until the user presses Stop or the list ends.
(() => {
  let running = false;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const jitter = (min, max) => sleep(min + Math.random() * (max - min));

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.cmd === 'start') {
      if (!running) run();
      sendResponse({ running: true });
    } else if (msg.cmd === 'stop') {
      running = false;
      sendResponse({ running: false });
    } else if (msg.cmd === 'status') {
      sendResponse({ running });
    }
  });

  const setState = (state) => chrome.storage.local.set(state);

  // Stable id for a listing, taken from its place link (the "!1s0x...:0x..." feature id).
  function keyOf(a) {
    const href = a.href || '';
    const m = href.match(/!1s([^!?]+)/);
    return m ? m[1] : href.split('?')[0];
  }

  async function waitFor(fn, timeout = 8000, interval = 150) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const v = fn();
      if (v) return v;
      await sleep(interval);
    }
    return null;
  }

  // Strip Google's icon-font glyphs (Unicode private use area) and tidy whitespace.
  function cleanText(s) {
    return (s || '').replace(/[-]/g, '').replace(/\s+/g, ' ').trim();
  }

  // Visible text of an info row (address/phone), falling back to its aria-label "Label: value".
  function rowText(el) {
    if (!el) return '';
    const inner = el.querySelector('.Io6YTe');
    let text = cleanText(inner ? inner.textContent : '');
    if (!text) {
      const label = el.getAttribute('aria-label') || '';
      text = cleanText(label.includes(':') ? label.slice(label.indexOf(':') + 1) : label);
    }
    return text;
  }

  // Website links are sometimes wrapped in a google.com/url?q=... redirect.
  function unwrapUrl(href) {
    try {
      const u = new URL(href);
      if (/(^|\.)google\./.test(u.hostname) && u.pathname === '/url') {
        return u.searchParams.get('q') || u.searchParams.get('url') || href;
      }
    } catch (_) {}
    return href;
  }

  function findPanel(name) {
    return [...document.querySelectorAll('div[role="main"][aria-label]')].find(
      (el) => el.getAttribute('aria-label') === name
    );
  }

  const parseRating = (s) => {
    const m = (s || '').match(/\b([0-5][.,]\d)\b/);
    return m ? m[1].replace(',', '.') : '';
  };
  const parseCount = (s) => (s || '').replace(/\D/g, '');

  // Rating and review count: details panel first, results-list card as fallback.
  function ratingInfo(panel, card) {
    let rating = '';
    let reviews = '';
    const box = panel.querySelector('.F7nice');
    if (box) {
      rating = parseRating(box.querySelector('span[aria-hidden="true"]')?.textContent);
      const m = box.textContent.match(/\(([\d.,\s  ]+)\)/);
      if (m) reviews = parseCount(m[1]);
    }
    if (card) {
      if (!rating) rating = parseRating(card.querySelector('.MW4etd')?.textContent);
      if (!reviews) reviews = parseCount(card.querySelector('.UY7F9')?.textContent);
      if (!rating || !reviews) {
        const label = card.querySelector('span[role="img"][aria-label]')?.getAttribute('aria-label') || '';
        if (!rating) rating = parseRating(label);
        // e.g. "4.6 stars 1,234 Reviews": the second number is the review count.
        const nums = label.match(/\d[\d.,  ]*/g) || [];
        if (!reviews && nums.length >= 2) reviews = parseCount(nums[1]);
      }
    }
    return { rating, reviews };
  }

  function businessStatus(panel) {
    const el = [...panel.querySelectorAll('span, div')].find((e) =>
      /^(permanently|temporarily) closed$/i.test(e.textContent.trim())
    );
    if (!el) return 'Operational';
    return /permanently/i.test(el.textContent) ? 'Permanently closed' : 'Temporarily closed';
  }

  async function openAndExtract(link, name) {
    const before = location.href;
    const card = link.closest('.Nv2PK') || link.parentElement;
    link.scrollIntoView({ block: 'center' });
    link.click();

    // Wait for the URL to change (guards against two branches with the same name),
    // then for the details panel of this business to appear.
    await waitFor(() => location.href !== before, 5000);
    const panel = await waitFor(() => findPanel(name), 8000);
    if (!panel) return null;

    // Give the info rows a moment to render.
    await waitFor(
      () => panel.querySelector('[data-item-id="address"], [data-item-id^="phone:tel:"], a[data-item-id="authority"]'),
      2500
    );
    await sleep(300);

    const phoneEl = panel.querySelector('[data-item-id^="phone:tel:"]');
    let phone = rowText(phoneEl);
    if (!phone && phoneEl) phone = phoneEl.getAttribute('data-item-id').replace('phone:tel:', '');

    const webEl = panel.querySelector('a[data-item-id="authority"]');
    const categoryEl = panel.querySelector('button[jsaction*="category"]') || panel.querySelector('.DkEaL');

    return {
      name: cleanText(panel.querySelector('h1')?.textContent) || name,
      category: cleanText(categoryEl?.textContent),
      phone,
      address: rowText(panel.querySelector('[data-item-id="address"]')),
      website: webEl ? unwrapUrl(webEl.href) : '',
      ...ratingInfo(panel, card),
      status: businessStatus(panel),
      mapsUrl: link.href.split('?')[0],
    };
  }

  function reachedEnd(feed) {
    return !!feed.querySelector('.HlvSq') || /reached the end of the list/i.test(feed.innerText);
  }

  async function run() {
    running = true;
    const stored = await chrome.storage.local.get(['results', 'skipped']);
    const results = BX.dedupe(stored.results || []);
    let skipped = stored.skipped || 0;
    const index = BX.makeIndex(results);
    // Place ids already opened (kept or skipped), so we never open the same listing twice.
    const opened = new Set(results.map((r) => r.key));
    let idleScrolls = 0;
    let finalStatus = 'Stopped.';

    const queryMatch = location.pathname.match(/\/maps\/search\/([^/]+)/);
    const query = queryMatch ? decodeURIComponent(queryMatch[1].replace(/\+/g, ' ')) : '';
    await setState({ running: true, status: 'Running…', results, ...(query ? { query } : {}) });

    try {
      while (running) {
        const feed = document.querySelector('div[role="feed"]');
        if (!feed) {
          finalStatus = 'No results list found. Search Google Maps first (e.g. "plumbers in Austin") and keep the list visible.';
          break;
        }

        const links = [...feed.querySelectorAll('a[href*="/maps/place/"]')].filter((a) => !opened.has(keyOf(a)));

        if (links.length === 0) {
          if (reachedEnd(feed)) {
            finalStatus = 'Finished: reached the end of the list.';
            break;
          }
          if (idleScrolls >= 10) {
            finalStatus = 'Finished: no more results are loading.';
            break;
          }
          feed.scrollTo(0, feed.scrollHeight);
          idleScrolls++;
          await setState({ status: 'Scrolling for more results…' });
          await jitter(1500, 2500);
          continue;
        }

        idleScrolls = 0;
        for (const link of links) {
          if (!running) break;
          const key = keyOf(link);
          opened.add(key);
          const name = link.getAttribute('aria-label') || '';
          await setState({ status: `Reading: ${name}` });
          const data = await openAndExtract(link, name);
          if (data) {
            const record = { key, ...data, query, collectedAt: new Date().toISOString().slice(0, 10) };
            if (index.has(record)) {
              skipped++;
              await setState({ skipped });
            } else {
              index.add(record);
              results.push(record);
              await setState({ results });
            }
          }
          await jitter(600, 1200);
        }
      }
    } catch (e) {
      finalStatus = 'Error: ' + e.message;
    }

    running = false;
    try {
      await setState({ running: false, status: finalStatus });
    } catch (_) {
      // Extension was reloaded; nothing to report to.
    }
  }
})();
