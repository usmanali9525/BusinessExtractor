# Business Extractor

Chrome extension that collects business details from Google Maps search results and exports them to CSV, for finding businesses that need a website. Missing values are written as `-`.

## CSV columns

| Column | Notes |
|---|---|
| Business Name, Category, Phone, Address, Website | From the business's Maps listing |
| Website Type | `None`, `Social media only` (Facebook, Instagram, Linktree…), `Free/basic site builder` (Wix subdomain, business.site, Square Site…), `Listing/booking/ordering page` (Yelp, DoorDash, Booksy…), `Own website` |
| Needs Website | `Yes` for every type except `Own website` |
| Rating, Reviews | Star rating and number of reviews |
| Business Status | `Operational`, `Temporarily closed` or `Permanently closed` |
| Google Maps Link, Search Query, Collected On | Where and when it was found |

## Duplicates

A business is skipped if it matches one already collected by **Google place id**, **phone number** (last 10 digits, so `+1 512-555-1234` = `(512) 555-1234`), or **name + address**. Branches of a chain that share one phone number count as one lead.

## Install

1. Open `chrome://extensions`
2. Turn on **Developer mode** (top right)
3. Click **Load unpacked** and select this folder

## Use

1. Go to Google Maps and search, e.g. `restaurants in Lahore` or `plumbers in Austin`.
2. Keep the browser window wide so the results list stays visible on the left.
3. Click the extension icon → **Start**. It opens each result, reads its details, and keeps scrolling for more.
4. Click **Stop** whenever you want (you can close the popup while it runs). It also stops on its own at the end of the list.
5. Pick the export options (all businesses / only ones needing a website / only ones with no website / only ones with their own website, for reviewing their sites yourself; leave out closed businesses) and click **Download CSV**.

Results build up across searches and duplicates are skipped (see above), so you can run several searches and export them together. **Clear** wipes the list.

## Notes

- Google changes Maps' page structure from time to time. If fields stop coming through, the selectors in `content.js` (`openAndExtract`) need updating.
- If you reload the extension, reload the Maps tab too.
