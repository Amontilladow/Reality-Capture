# Crawler policy verification against official documentation

Verified 2026-12-03 from vendor pages surfaced by search. Page text was read through search excerpts, not full fetches, so each row is "documented" or "not documented in what was read". Re-verify before production.

| Token | Operator | Vendor-documented role | Policy in robots.txt | Notes |
|---|---|---|---|---|
| Googlebot | Google | Search indexing; always obeys robots.txt | Allow public pages | Confirmed |
| Google-Extended | Google | Control token only, no separate user agent; crawling uses existing Google agents | Disallow | Google added a standalone page for it on 2026-11-24. Blocking does not affect Search |
| Bingbot | Microsoft | Search indexing | Allow public pages | Not re-read this round; unchanged from earlier |
| OAI-SearchBot | OpenAI | ChatGPT search results; independent of GPTBot | Allow public pages | Confirmed; OpenAI says robots.txt changes can take about 24h |
| GPTBot | OpenAI | Training of foundation models | Disallow | Confirmed |
| ChatGPT-User | OpenAI | User-initiated actions | Allow public pages | OpenAI states robots.txt rules may not apply. Do not rely on robots.txt to restrict it |
| ClaudeBot | Anthropic | Training data collection | Disallow | Confirmed |
| Claude-SearchBot | Anthropic | Search result quality | Allow public pages | Confirmed |
| Claude-User | Anthropic | User-initiated retrieval | Allow public pages | Confirmed |
| CCBot | Common Crawl | Open dataset crawler; honors `User-agent: CCBot / Disallow: /` | Disallow | Confirmed |
| Meta-ExternalAgent | Meta | AI training / indexing | Disallow | Confirmed. Meta-ExternalFetcher is user-initiated and may bypass robots.txt (not listed; cannot be blocked this way) |
| Applebot-Extended | Apple | Secondary token that controls training use; does not crawl | Disallow | Confirmed. Plain Applebot is not listed; Apple says it follows Googlebot rules when Applebot is unmentioned, so it gets the public-page allow |
| AI2Bot | Allen Institute | Open model dataset crawler | Disallow | Official page confirms user-agent only; robots handling is not documented there |
| Amazonbot | Amazon | Documented to honor robots.txt, host-level | Disallow | Amazon also documents Amzn-SearchBot and Amzn-User; neither is listed. Decision needed if Alexa visibility matters |
| Bytespider | ByteDance | ByteDance says it honors robots.txt; independent reports dispute that | Disallow | Do not rely on robots.txt; enforcement would need edge rules (not authorized) |

## Findings that change expectations
1. ChatGPT-User and Meta-ExternalFetcher can ignore robots.txt by vendor statement. The three-policy model stays valid, but "user-directed retrieval" cannot be enforced through robots.txt. Public marketing pages are the only content intended for it; private routes rely on authentication, not robots.txt.
2. Anthropic now documents a machine-readable AI-training preference signal (effective 2026-10-30, based on the IETF aipref draft) and Google states intent to support a shared one. Not implemented. Recommended as a later decision, separate from this release.
3. OpenAI also documents OAI-AdsBot (ad landing-page validation only). Not relevant unless ChatGPT ads are used; not listed.

Result: no change to the token lists in `seo.ts` is required. Two optional additions for owner decision: Amzn-SearchBot / Amzn-User (allow or ignore), and the AI-training preference signal.
