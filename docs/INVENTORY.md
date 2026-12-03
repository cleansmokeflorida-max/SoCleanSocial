# SoCleanSocial inventory (Day 0, 2026-12-03)

Everything below was checked from this cloud environment with read-only access. Nothing was changed on any live site, Framer project, registrar, DNS record or database.

## 1. Domain: socleansocial.com
| Check | Result |
|---|---|
| Ownership | The owner states they own socleansocial.com. The package says it was bought during the Oct 22 setup. **Not independently re-verified.** |
| Live site fetch | **Blocked.** This environment's network proxy does not allow `socleansocial.com`, and the fetch failed with a DNS error inside the sandbox. |
| DNS and Wayback lookups | **Not run.** A read-only DNS-over-HTTPS query and an archive.org lookup were refused by this session's permission policy. They were not retried or worked around. |
| Registrar / DNS / GoDaddy site | Not touched. Changes need owner approval (`docs/APPROVALS.md` #1). |

**To finish the live-site audit, the owner can either:**
- allow `socleansocial.com` (and optionally `web.archive.org`) in the cloud environment's network settings, or
- paste the current homepage and DNS records (registrar → DNS management) into the chat.

## 2. Prior previews
| Preview | Status |
|---|---|
| https://clean-smoke-makers.tgzkwzvvzy.chatgpt.site (+ `/cleansmoke`) | Unreachable from here (`*.chatgpt.site` is blocked by the proxy). Not treated as source code. |
| Framer project **sochill** → https://blessed-train-461761.framer.app | **Recovered (read-only).** This is the "SO SOCIAL — A universe built for everyone" foundation preview: Home, Millionaire Market, SOFACTS, Chill$ociety and Your Profile pages, plus the D-BOT banner. The copy, screenshots and audit are in `recovered/framer-sochill/`. Framer lists no custom domain on it. |

## 3. Database
- The only Supabase project on the connected account is **CLEAN SOCIAL** (project ref redacted here on purpose). It is **not a dedicated SoCleanSocial project**. It mixes SoCleanSocial tables, EKOMS YouTube-publishing tables and 15 SmokeSesh `ss_*` tables.
- All tables report about 0 rows (planner estimate), so separating them is likely a schema-only move.
- It has **no** marketplace, D-Bot or 3D-print tables.
- The brief requires "a dedicated verified SoCleanSocial Supabase project". The pilot therefore does **not** connect to CLEAN SOCIAL. The schema for a dedicated project is in `supabase/migrations/0001_socleansocial_core.sql` and has not been applied. Creating that project needs owner approval (`docs/APPROVALS.md` #2).

## 4. Original source handoffs: missing
None of these are in the package or the connected tools. They are needed to recover the iOS app, the original web build and the original artwork.

| File | Purpose | Status |
|---|---|---|
| SoCleanSocial-Full-iOS-Xcode.zip | SwiftUI iOS 17+ app (Home, Community, Create, Shop, Game Room tabs) | **missing** |
| SCSUnifiedProjectPackage.js | Unified web package | **missing** |
| EKOMS_Media_Studio_Starter.zip | Media studio starter | **missing** |
| Library README.md (Oct 29, 2026) | iOS project documentation | **missing** |
| Original gold-globe logo artwork | Brand | **missing**. Ask the owner for the original files. Claude's vector rendition was rejected by the owner (**WRONG / ERROR / BAD**) and deleted on 2026-12-03; the site ships no images until the owner approves hyper-real photos. |

Upload these files to the chat (or a connected Drive or GitHub repo) to import them under `recovered/`. Then `ios/` can be built in Xcode on the owner's Mac. Xcode is not available in this Linux container.

## 5. Rights and dependencies spotted
- The Framer hero uses an Earth-from-space photo whose source and licence are not recorded. Verify the licence before commercial use.
- The Framer site links to Shopify, Wix, GoDaddy, Canva and Orca Slicer as plain links. None are affiliate links today. If affiliate programs are joined later, the links must be labeled.
- The starter package (`recovered/starter-package-v1/`) is newly authored by the owner's previous agent, with no third-party assets.

## 6. Repository structure
- `recovered/`: untouched archive. Do not build from it.
- `web/`, `src/`: the new isolated pilot.
- `ios/`: placeholder until the Xcode zip is supplied. The brief asks for separate web and iOS folders.
