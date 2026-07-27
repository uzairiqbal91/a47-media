# Extraction fixtures (ENG-135 U1/U2)

Four page fixtures for `extractHtmlText` + `selectRelevantExcerpt` in
`src/lib/ai/verify-sources.ts`.

**They are SYNTHETIC reconstructions, not scraped markup.** Each one reproduces the *shape* of the
outlet page from the ENG-135 repro — chrome first (skip links, nav menus, promo rails, teaser
modules, byline blocks, subscribe gates), claims later, well past the first 4,000 characters — using
our own prose. That is deliberate, and it is the substitution the plan's Open Question 2 sanctions:
the assertions are about OUR extractor, never about the outlet, so committing (and having to
re-verify) real third-party HTML buys nothing and carries a licensing and staleness cost (risk R-F).

What each one is for:

| Fixture | Exercises |
|---|---|
| `espn-50-best.html` | Positive selection wins on `<article class="article-body">`; the skip link and the "Forget whether Germany need Klopp" teaser sit OUTSIDE the article in elements the remove-list does **not** match, so only the positive selector can exclude them. Ranking claim placed past char 4,000. |
| `nyt-top-50.html` | `[itemprop="articleBody"]` selection; byline/date/subscribe chrome excluded. |
| `fox-remaining.html` | `[class*="story-body"]` selection; `Sign In` / `my favs` chrome excluded. |
| `reuters-control.html` | **Negative control (AE4).** No `article` / `articleBody` / `article-body` / `story-body` / `main` anywhere, so every positive selector misses and the whole-body fallback must run — and must still return non-empty text despite menu/promo/related/newsletter siblings around the prose. |

Treat these as frozen shape fixtures. If a real page ever needs reproducing, trim it, strip scripts
and inline base64, and add it alongside these rather than editing them.
