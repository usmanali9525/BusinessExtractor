// Helpers shared by the popup and the content script (both load this file first).
(() => {
  // Domain lists. "name.*" matches any TLD (yelp.com, yelp.ca, yelp.co.uk ...).
  const SOCIAL = [
    'facebook.*', 'fb.com', 'fb.me', 'instagram.*', 'twitter.com', 'x.com', 'tiktok.com',
    'youtube.com', 'youtu.be', 'linkedin.com', 'pinterest.*', 'linktr.ee', 'wa.me',
    'whatsapp.com', 't.me', 'snapchat.com', 'threads.net', 'bio.link', 'beacons.ai',
  ];
  const BUILDER = [
    'business.site', 'wixsite.com', 'square.site', 'godaddysites.com', 'weebly.com',
    'wordpress.com', 'blogspot.*', 'sites.google.com', 'carrd.co', 'webnode.*', 'jimdosite.com',
    'site123.me', 'ueniweb.com', 'mystrikingly.com', 'strikingly.com', 'yolasite.com',
    'webflow.io', 'framer.website', 'netlify.app', 'vercel.app', 'github.io', 'myshopify.com',
    'wix.com', 'squarespace.com', 'canva.site', 'google.com', 'g.page',
  ];
  const PLATFORM = [
    'yelp.*', 'doordash.com', 'ubereats.com', 'grubhub.com', 'toasttab.com', 'order.online',
    'opentable.*', 'resy.com', 'sevenrooms.com', 'booksy.com', 'vagaro.com', 'fresha.com',
    'mindbodyonline.com', 'schedulicity.com', 'squareup.com', 'clover.com', 'setmore.com',
    'calendly.com', 'acuityscheduling.com', 'thumbtack.com', 'houzz.*', 'angi.com',
    'homeadvisor.com', 'nextdoor.com', 'foodpanda.*', 'zomato.com', 'swiggy.com', 'talabat.com',
    'deliveroo.*', 'just-eat.*', 'justeat.*', 'menufy.com', 'chownow.com', 'slicelife.com',
    'beyondmenu.com', 'tripadvisor.*', 'booking.com', 'airbnb.*', 'gloriafood.com',
    'restaurantji.com', 'yellowpages.*', 'zocdoc.com', 'healthgrades.com', 'treatwell.*',
    'styleseat.com', 'glossgenius.com', 'square.online',
  ];

  const toMatchers = (list) =>
    list.map((d) =>
      d.endsWith('.*')
        ? new RegExp('(^|\\.)' + d.slice(0, -2).replace(/\./g, '\\.') + '\\.[a-z]{2,3}(\\.[a-z]{2})?$')
        : new RegExp('(^|\\.)' + d.replace(/\./g, '\\.') + '$')
    );
  const SOCIAL_RE = toMatchers(SOCIAL);
  const BUILDER_RE = toMatchers(BUILDER);
  const PLATFORM_RE = toMatchers(PLATFORM);

  const WEBSITE_TYPES = {
    NONE: 'None',
    SOCIAL: 'Social media only',
    BUILDER: 'Free/basic site builder',
    PLATFORM: 'Listing/booking/ordering page',
    OWN: 'Own website',
  };

  function websiteType(url) {
    if (!url) return WEBSITE_TYPES.NONE;
    let host;
    try {
      host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    } catch (_) {
      return WEBSITE_TYPES.OWN;
    }
    if (SOCIAL_RE.some((re) => re.test(host))) return WEBSITE_TYPES.SOCIAL;
    if (PLATFORM_RE.some((re) => re.test(host))) return WEBSITE_TYPES.PLATFORM;
    if (BUILDER_RE.some((re) => re.test(host))) return WEBSITE_TYPES.BUILDER;
    return WEBSITE_TYPES.OWN;
  }

  const needsWebsite = (url) => websiteType(url) !== WEBSITE_TYPES.OWN;


  // ---- Duplicate detection ----
  // Two records are the same business if they share any of:
  //   the Google place id, the phone number (last 10 digits), or name + address.
  const norm = (s) =>
    (s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

  function dupKeys(r) {
    const keys = [];
    if (r.key) keys.push('id:' + r.key);
    const digits = (r.phone || '').replace(/\D/g, '');
    if (digits.length >= 7) keys.push('ph:' + digits.slice(-10));
    const name = norm(r.name);
    const addr = norm(r.address);
    if (name && addr) keys.push('na:' + name + '|' + addr);
    return keys;
  }

  function makeIndex(records = []) {
    const seen = new Set();
    const index = {
      has: (r) => dupKeys(r).some((k) => seen.has(k)),
      add: (r) => dupKeys(r).forEach((k) => seen.add(k)),
    };
    records.forEach(index.add);
    return index;
  }

  function dedupe(records = []) {
    const index = makeIndex();
    const out = [];
    for (const r of records) {
      if (index.has(r)) continue;
      index.add(r);
      out.push(r);
    }
    return out;
  }

  globalThis.BX = { websiteType, needsWebsite, WEBSITE_TYPES, makeIndex, dedupe };
})();
