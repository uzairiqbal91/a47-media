# Tier-1 outlet review sheet — ENG-466

*Generated 2026-08-31 16:07 UTC from production by `scripts/eng466-tier1-review-sheet.ts`. Read-only.*

## What you are deciding

Each client below has a **draft** list of the outlets we treat as most authoritative for
their beat. The draft was written by the seeder, **not by anyone who spoke to the client**.

Confirming a list makes it real: those outlets get ranked higher when we research that
client's stories. An unconfirmed list is ignored entirely, which is why nothing has changed yet.

**Please edit before confirming.** Every draft carries a line the seeder adds to all of them —
some version of *"Global wire services (always tier-1): Reuters, Associated Press, AFP,
Bloomberg"*. Confirming that unread tells the system this client chose the big global wires as
their top authorities. For a Gulf or South Asian publisher that quietly outranks the local
outlets who actually know the story. **If the client did choose them, keep the line — the flag
means "nobody has decided this yet", not "this is wrong".**

## Decisions taken on this sheet — Andre, 2026-09-01

Two ticks were ambiguous when this sheet came back. Both were ruled on, and the rulings are
recorded here so that whoever applies the sheet does not have to guess.

**1. berita ks — the section tick means the whole section.** The AM ticked only the heading
*"Malaysia tier-1 sources:"* and none of the outlets beneath it. Applied literally that declares
**nothing**, so the client with the strongest list on this sheet would gain nothing. Ruling: the
tick approves the ten Malaysian entries under that heading, and they have been ticked below and
marked with their provenance. The separate *"Regional tier-1 (Malaysia-China)"* heading was NOT
ticked, so Xinhua, Reuters Asia and Bloomberg Asia stay out.

**2. A47 News — the wire-service line is intentional.** A47 News ticked the seeder's template
line, declaring Reuters, Associated Press, AFP and Bloomberg. This is the one place across all six
clients where that line survived review, and it is a deliberate editorial choice: A47 News is our
own publication rather than a regional client, so ENG-335's rule — which exists to stop a
regional client's local outlets being outranked by global wires — does not bind here. Kept.

⚠ **A tick was never defined on this sheet.** It carried a checkbox on every row, including
section headings, and never said whether ticking meant *keep this line* or *approve this section*.
Reviewers read it both ways. The generator now states the rule at the top of every sheet.

## Verified against the real matcher, 2026-09-01

Every ticked set below was run through `confirmedTier1TokensFromPayload` and
`isClientDeclaredOutlet` — the same code the ranker uses — to check that a confirmation would
actually do what the reviewer intended.

| client | outlets it would declare |
| -- | -- |
| takaful emarat | Khaleej Times, Gulf News, The National, Arab News |
| South Era Network | Dawn, The Hindu, Hindustan Times, The Daily Star, Indian Express |
| A47 News | Khaleej Times, Gulf News, The National, Arab News, WAM, **Reuters, Bloomberg** |
| berita ks | Bernama, The Star, Malaysiakini, Free Malaysia Today |
| south asian desk | Dawn, The Hindu, Hindustan Times, The Daily Star, Indian Express |
| Daman Markets | WAM, IMF, EIA |

⚠ **One declared outlet will not be recognised: New Straits Times.** It is declared by name, which
tokenises to `newstraitstimes`, while its host `nst.com.my` tokenises to `nst`. The matcher compares
name tokens to host tokens on purpose — a curated name-to-domain table is a standing editorial
artefact that silently misses whatever nobody thought to add — so this is the documented cost of
that choice, not a bug. `client-tier1-outlets.ts` warns that a miss is indistinguishable from a
client not declaring the outlet, which is exactly what happens here. If NST matters to berita ks,
add its domain to the declared line as well as its name.

## 6 clients to review

### takaful emarat

*Marker: `INFERRED` · 19 pieces produced*

| ✔ | Line as drafted | Needs a decision |
| -- | -- | -- |
| ✔ | GCC / UAE tier-1 sources: Khaleej Times, Gulf News, The National (UAE), Arab News, Bloomberg Middle East, Reuters Middle East | **global: Reuters, Bloomberg** |
| ☐ | Global wire services (always tier-1): Reuters, Associated Press, Agence France-Presse, Bloomberg | **SEEDER TEMPLATE · global: Reuters, Associated Press, Agence France-Presse, Bloomberg** |
| ☐ | Islamic finance specialist sources: Islamic Finance News, Zawya (for Sharia-compliant finance coverage) |  |
| ☐ | UAE regulatory/official sources: UAE Central Bank, Dubai Health Authority, Insurance Authority (UAE) |  |

### South Era Network

*Marker: `INFERRED` · 49 pieces produced*

| ✔ | Line as drafted | Needs a decision |
| -- | -- | -- |
| ✔ | South Asia (India, Pakistan, Bangladesh, Sri Lanka): |  |
| ✔ | The Hindu, Indian Express, Mint, Business Standard, Reuters India, Bloomberg India, Press Trust of India, Hindustan Times, Dawn (Pakistan), The Daily Star (Bangladesh), Daily News (Sri Lanka) | **global: Reuters, Bloomberg** |
| ☐ | Middle East / GCC: |  |
| ☐ | Khaleej Times, Gulf News, The National, Arab News, Bloomberg Middle East, Reuters Middle East | **global: Reuters, Bloomberg** |
| ☐ | Global wire services (always tier-1): | **SEEDER TEMPLATE** |
| ☐ | Reuters, Associated Press, Agence France-Presse, Bloomberg | **global: Reuters, Associated Press, Agence France-Presse, Bloomberg** |
| ☐ | Conflict zones (use with attribution): |  |
| ☐ | UN agencies (OCHA, UNHCR, UNICEF), International Committee of the Red Cross, credible local journalists and stringers (verify independently) |  |

### A47 News (prod)

*Marker: `INFERRED` · 14 pieces produced*

| ✔ | Line as drafted | Needs a decision |
| -- | -- | -- |
| ✔ | UAE/GCC: Gulf News, Khaleej Times, The National, WAM (Emirates News Agency), Arab News, Bloomberg Middle East | **global: Bloomberg** |
| ✔ | Global wire services (always tier-1): Reuters, Associated Press, Agence France-Presse, Bloomberg | **SEEDER TEMPLATE · global: Reuters, Associated Press, Agence France-Presse, Bloomberg** |
| ☐ | India: The Hindu, Indian Express, Mint, Business Standard, Reuters India, Bloomberg India, Press Trust of India, Hindustan Times | **global: Reuters, Bloomberg** |
| ☐ | Pakistan: Dawn, The News International, Express Tribune |  |
| ☐ | Bangladesh: The Daily Star, Dhaka Tribune |  |
| ☐ | Philippines: Philippine Daily Inquirer, Rappler, Manila Bulletin |  |

### berita ks

*Marker: `INFERRED` · 40 pieces produced*

| ✔ | Line as drafted | Needs a decision |
| -- | -- | -- |
| ✔ | Malaysia tier-1 sources: |  |
| ✔ | - Bernama (Malaysian National News Agency) | *resolved from the section tick — Andre, 2026-09-01* |
| ✔ | - The Star | *resolved from the section tick — Andre, 2026-09-01* |
| ✔ | - New Straits Times | *resolved from the section tick — Andre, 2026-09-01* |
| ✔ | - Malaysiakini | *resolved from the section tick — Andre, 2026-09-01* |
| ✔ | - Free Malaysia Today | *resolved from the section tick — Andre, 2026-09-01* |
| ✔ | - Malay Mail | *resolved from the section tick — Andre, 2026-09-01* |
| ✔ | - Official government ministry statements and press releases | *resolved from the section tick — Andre, 2026-09-01* |
| ✔ | - Prime Minister's Office statements | *resolved from the section tick — Andre, 2026-09-01* |
| ✔ | - SPRM (Suruhanjaya Pencegahan Rasuah Malaysia) official statements | *resolved from the section tick — Andre, 2026-09-01* |
| ✔ | - State government official statements | *resolved from the section tick — Andre, 2026-09-01* |
| ☐ | Regional tier-1 (for Malaysia-China bilateral coverage): |  |
| ☐ | - Xinhua (China) |  |
| ☐ | - Reuters Asia | **global: Reuters** |
| ☐ | - Bloomberg Asia | **global: Bloomberg** |

### south asian desk (prod)

*Marker: `INFERRED` · 43 pieces produced*

| ✔ | Line as drafted | Needs a decision |
| -- | -- | -- |
| ✔ | Pakistan: Dawn, Reuters Pakistan, Geo News, Tribune, Press Trust of India (for Pakistan coverage), Bloomberg Pakistan | **global: Reuters, Bloomberg** |
| ✔ | India: The Hindu, Hindustan Times, Indian Express, Mint, Business Standard, Reuters India, Bloomberg India, Press Trust of India | **global: Reuters, Bloomberg** |
| ✔ | Bangladesh: Dhaka Tribune, The Daily Star, Reuters Bangladesh | **global: Reuters** |
| ☐ | Wire services (always tier-1 globally): Reuters, Associated Press, Agence France-Presse, Bloomberg | **SEEDER TEMPLATE · global: Reuters, Associated Press, Agence France-Presse, Bloomberg** |
| ☐ | International outlets for regional coverage: CNN (for South Asia coverage), BBC (for South Asia coverage) | **global: BBC, CNN** |
| ☐ | Note: Client currently sources from Dawn, Reuters, Dhaka Tribune, Geo News, Tribune, Hindustan Times, The Hindu, and CNN. Previous automation favored Pakistani sources (3-4 outlets) over Indian (2 outlets) and Bangladeshi (1 outlet). Client wants more balanced country distribution moving forward. | **global: Reuters, CNN** |

### Daman Markets (prod)

*Marker: `INFERRED` · 135 pieces produced*

| ✔ | Line as drafted | Needs a decision |
| -- | -- | -- |
| ✔ | UAE: WAM (Emirates News Agency), U.AE (Official Portal of the UAE Government), UAE Ministry of Investment, Federal Competitiveness and Statistics Centre, Central Bank of the UAE |  |
| ✔ | GCC/Regional: Government of Dubai (Invest Dubai), Aletihad News Center |  |
| ✔ | Global economic data: U.S. Energy Information Administration (EIA), International Monetary Fund (IMF), Federal Reserve (including regional banks: St. Louis Fed/FRED, New York Fed), U.S. Bureau of Economic Analysis, U.S. Bureau of Labor Statistics, World Gold Council |  |
| ☐ | Credit and markets: Moody's, S&P Global Ratings, Fitch Ratings, S&P Dow Jones Indices |  |
| ☐ | Financial news (for market data and quotes, not analysis): Bloomberg, CNBC, The National (UAE) | **global: Bloomberg** |
| ☐ | Historical context: Federal Reserve History, U.S. Securities and Exchange Commission |  |

## Already confirmed

- **MENA Fintech (prod)** — `confirmed by AM` — https://www.thenationalnews.com/

## Not on this sheet, and why

Sandbox and empty workspaces are excluded — a workspace producing no work has no research
runs for a confirmation to affect, so reviewing it spends attention on nothing.

- New York Times — no output
- Myco Sports (test) — flagged test
- THR (test) — flagged test
- xyz — sandbox name
- ZZ U9b Test — no output
- Asad_test — sandbox name
