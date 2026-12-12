// Injected into the Google Maps tab by the popup (after shared.js). Clicks through every
// result in the left-hand results list, reads the details panel, then scrolls the list to
// load more. Runs until the user presses Stop or the list ends. Every listing is saved:
// there is no duplicate checking.
(() => {
  let running = false; // false once Stop is pressed
  let generation = 0; // bumped on every Start; an older run sees the change and ends
  let loop = null; // the active run, until it has fully finished

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const jitter = (min, max) => sleep(min + Math.random() * (max - min));

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.cmd === 'start') {
      if (!running) {
        running = true;
        const gen = ++generation;
        // If a stopped run is still finishing its last business, wait for it first.
        const done = (loop || Promise.resolve()).then(() => run(gen));
        loop = done;
        done.finally(() => {
          if (loop === done) loop = null;
        });
      }
      sendResponse({ running: true });
    } else if (msg.cmd === 'stop') {
      running = false;
      sendResponse({ running: false });
    } else if (msg.cmd === 'status') {
      sendResponse({ running });
    }
  });

  const setState = (state) => chrome.storage.local.set(state);

  // Append to the saved list. It is re-read each time so a Clear made meanwhile is respected.
  async function saveRecord(record) {
    const { results = [] } = await chrome.storage.local.get('results');
    results.push(record);
    await setState({ results });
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

  const sameName = (a, b) => cleanText(a).normalize('NFC').toLowerCase() === cleanText(b).normalize('NFC').toLowerCase();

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

  const isGoogleHost = (host) => /(^|\.)(google\.[a-z.]+|gstatic\.com|googleadservices\.com)$/i.test(host);

  // Website links are sometimes wrapped in a google.com/url?q=... redirect, or an
  // ad click link (/aclk?...&adurl=...) for sponsored listings.
  function unwrapUrl(href) {
    try {
      const u = new URL(href);
      if (isGoogleHost(u.hostname) && /^\/(url|aclk|pagead\/aclk)$/.test(u.pathname)) {
        return u.searchParams.get('q') || u.searchParams.get('url') || u.searchParams.get('adurl') || href;
      }
    } catch (_) {}
    return href;
  }

  // A bare domain as Google shows it in the website row, e.g. "pvplumbingwater.com".
  const DOMAIN_RE = /^(?:https?:\/\/)?(?:www\.)?(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?:[/?#]\S*)?$/i;

  // The website for one row: its link if that points off Google, else the domain it shows.
  function websiteUrl(el) {
    const a = el.closest('a[href]') || el.querySelector('a[href]');
    if (a) {
      const href = unwrapUrl(a.href);
      try {
        if (/^https?:$/.test(new URL(href).protocol) && !isGoogleHost(new URL(href).hostname)) return href;
      } catch (_) {}
    }
    const text = rowText(el);
    if (DOMAIN_RE.test(text)) return /^https?:\/\//i.test(text) ? text : 'https://' + text;
    return '';
  }

  // The business website in a details panel or results card. Google doesn't always mark the
  // row the same way, so try the known markers, then any info row (.AeaXub) showing a domain.
  function websiteFrom(root) {
    if (!root) return '';
    const marked = root.querySelectorAll(
      '[data-item-id="authority"], a[aria-label^="Website" i], [data-tooltip="Open website"], a[data-value="Website"], a.lcr4fd'
    );
    for (const el of marked) {
      const url = websiteUrl(el);
      if (url) return url;
    }
    for (const row of root.querySelectorAll('.AeaXub')) {
      // Skip rows that belong to something else: address, phone, plus code, menu, booking...
      const owner = row.closest('[data-item-id]');
      if (owner && owner.getAttribute('data-item-id') !== 'authority') continue;
      const url = websiteUrl(row);
      if (url) return url;
    }
    return '';
  }

  // The details panel for this business: matched on its label or its heading.
  function findPanel(name) {
    return [...document.querySelectorAll('div[role="main"]')].find(
      (el) =>
        !el.querySelector('div[role="feed"]') &&
        (sameName(el.getAttribute('aria-label'), name) || sameName(el.querySelector('h1')?.textContent, name))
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
    const box = panel?.querySelector('.F7nice');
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

  function businessStatus(el) {
    const hit = [...el.querySelectorAll('span, div')].find((e) =>
      /^(permanently|temporarily) closed$/i.test(e.textContent.trim())
    );
    if (!hit) return 'Operational';
    return /permanently/i.test(hit.textContent) ? 'Permanently closed' : 'Temporarily closed';
  }

  // Whatever the results-list card itself shows, used when the details panel doesn't load.
  function fromCard(link, card, name) {
    return {
      name: cleanText(name),
      category: '',
      phone: cleanText(card?.querySelector('.UsdlK')?.textContent),
      address: '',
      website: websiteFrom(card),
      ...ratingInfo(null, card),
      status: card ? businessStatus(card) : '',
      mapsUrl: link.href.split('?')[0],
      note: 'Partial: details panel did not load',
    };
  }

  async function openAndExtract(link, name) {
    const before = location.href;
    const card = link.closest('.Nv2PK') || link.parentElement;
    link.scrollIntoView({ block: 'center' });
    link.click();

    // Wait for the URL to change (guards against two branches with the same name),
    // then for the details panel of this business to appear.
    await waitFor(() => location.href !== before, 5000);
    const panel = await waitFor(() => findPanel(name), 10000);
    if (!panel) return fromCard(link, card, name);

    // Give the info rows a moment to render.
    await waitFor(
      () => panel.querySelector('[data-item-id="address"], [data-item-id^="phone:tel:"], [data-item-id="authority"], .AeaXub'),
      2500
    );
    await sleep(300);

    const phoneEl = panel.querySelector('[data-item-id^="phone:tel:"]');
    let phone = rowText(phoneEl);
    if (!phone && phoneEl) phone = phoneEl.getAttribute('data-item-id').replace('phone:tel:', '');

    // The website row can render a little after the others: give it a short extra wait.
    const website = websiteFrom(panel) || (await waitFor(() => websiteFrom(panel), 1500)) || '';
    const categoryEl = panel.querySelector('button[jsaction*="category"]') || panel.querySelector('.DkEaL');

    return {
      name: cleanText(panel.querySelector('h1')?.textContent) || cleanText(name),
      category: cleanText(categoryEl?.textContent),
      phone,
      address: rowText(panel.querySelector('[data-item-id="address"]')),
      website,
      ...ratingInfo(panel, card),
      status: businessStatus(panel),
      mapsUrl: link.href.split('?')[0],
      note: '',
    };
  }

  function reachedEnd(feed) {
    return !!feed.querySelector('.HlvSq') || /reached the end of the list/i.test(feed.innerText);
  }

  async function run(gen) {
    const alive = () => running && gen === generation;
    if (!alive()) return; // Stop (or a newer Start) came while waiting for the previous run

    // Listings already opened in THIS run, only so the loop moves on down the list.
    // Not compared with previously saved data. Starts empty on every Start.
    const opened = new Set();
    const linkId = (a) => a.href.split('?')[0];
    let idleScrolls = 0;
    let finalStatus = 'Stopped.';

    const queryMatch = location.pathname.match(/\/maps\/search\/([^/]+)/);
    const query = queryMatch ? decodeURIComponent(queryMatch[1].replace(/\+/g, ' ')) : '';
    await setState({ running: true, status: 'Running…', ...(query ? { query } : {}) });

    try {
      while (alive()) {
        const feed = document.querySelector('div[role="feed"]');
        if (!feed) {
          finalStatus = 'No results list found. Search Google Maps first (e.g. "plumbers in Austin") and keep the list visible.';
          break;
        }

        const links = [...feed.querySelectorAll('a[href*="/maps/place/"]')].filter((a) => !opened.has(linkId(a)));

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
          if (!alive()) break;
          opened.add(linkId(link));
          const name = link.getAttribute('aria-label') || '';
          await setState({ status: `Reading: ${name}` });
          const data = await openAndExtract(link, name);
          if (!alive()) break; // stopped mid-read: don't save
          await saveRecord({ ...data, query, collectedAt: new Date().toISOString().slice(0, 10) });
          await jitter(600, 1200);
        }
      }
    } catch (e) {
      finalStatus = 'Error: ' + e.message;
    }

    if (gen !== generation) return; // a newer run has taken over; leave the state to it
    running = false;
    try {
      await setState({ running: false, status: finalStatus });
    } catch (_) {
      // Extension was reloaded; nothing to report to.
    }
  }
})();
