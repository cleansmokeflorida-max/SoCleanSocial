# Framer project "sochill" (SO SOCIAL foundation preview): read-only capture

Captured 2026-12-03 through the Framer connector with **read-only** calls. Nothing in the project was edited, published or unpublished, and the tool reported `changedNodeCount: 0` for every call.

| Field | Value |
|---|---|
| Framer project | `sochill`, id `AdlcCAhqgkkhmMA1397q` |
| Site title (SEO) | SO SOCIAL — A Universe Built for Everyone |
| Site description (SEO) | "NO PRINTER, NO PROBLEM SO SOCIAL WILL PRINT YOUR DESIGN AND MAIL IT TO YOU! ,SOCIAL PLATFORM FOR EVERYONE. DBOT and play in an inclusive universe of possibility." |
| Published production URL | https://blessed-train-461761.framer.app (as reported by Framer's publish status; **no custom domain is listed**) |
| Fonts | Orbitron (display), Rajdhani (text) |
| Layout template | "SO SOCIAL Universe": header nav, "In your orbit" stories strip, D-BOT banner, footer "FOUNDATION PREVIEW" |
| Breakpoints | Desktop 1200, Tablet 810, Phone 390 on every page |
| Components | Buttons/Slime Green, Buttons/Outline, Buttons/Neon Blue |
| Code files / CMS / custom code / redirects | none |
| Favicon | not set (a social image is set) |

**This is a Framer canvas project, not exportable source code.** These screenshots and the copy below are the recovery record. The live site stays in Framer and is unchanged.

## Pages and copy (verbatim)

### `/` Home
- YOUR NEXT CHAPTER STARTS HERE / **A universe built for everyone.**
- Connect beyond boundaries. Turn ideas into real things. Find your people—and a whole new world of possibility.
- Buttons: UPLOAD A 3D PRINT · EXPLORE COMMUNITY (**neither button has a link**)
- SOCIAL CONNECTION. REAL-WORLD CREATION. LIMITLESS POSSIBILITY.
- Big ideas. Real-world possibilities. Your first print shouldn't feel like rocket science. From adaptive grips to your next invention, we're making creation more accessible.
- 01 Prepare your STL or 3MF / 02 Choose materials & size / 03 Technical review / 04 Print & delivery
- PRINT SUBMISSIONS · COMING SOON: Uploads, model previews, pricing and fulfillment are not connected yet. All models will require technical, safety and intellectual-property review. Medical-support designs are not approved medical devices. Eligibility and delivery terms will be provided before any order.

### `/millionaire-market` Millionaire Market
- CREATE SOMETHING WORTH SHARING / **Your ideas mean business.** A future home for independent stores, thoughtful products and the people who make them.
- BUILD YOUR BUSINESS: outbound links to Shopify, Wix, GoDaddy and Canva (plain links, no affiliate tags)
- ENTER 3D WORKSPACE: Prepare STL and 3MF files in Orca Slicer. Button: GET ORCA SLICER
- THE NOBEL DE PRIZE: A planned weekly celebration of accessible design… No winners have been selected.
- Creator marketplace · In development: no purchases can be made here yet.

### `/sofacts` SOFACTS
- STAY CURIOUS. STAY CONNECTED. / **A different kind of feed.**
- HOW ARE YOU DOING? (daily check-ins, after accounts launch) · News & gaming discovery (licensed feeds before live headlines) · REPRINT. REUSE. RECYCLE. (PLA/PETG guidance) · Find your community

### `/chillsociety` Chill$ociety
- OFF THE CLOCK. IN YOUR ELEMENT. / **Good company. Next-level play.**
- Planned 3D lounge with an accessible 2D alternative. Table-game collection: free-to-play simulated credits only, no cash wagering or prizes. Rooms, moderator tools, creator broadcasts planned.

### `/profile` Your Profile
- YOUR PLACE IN THE UNIVERSE / **Make this space yours.** Privacy first; accessibility settings (text size, contrast, captions, motion, optional voice; "AI conversations will never require speech").
- SO SOCIAL VETERANS LOUNGE (planned, verified, privacy-conscious)

## Audit findings (read-only review of screenshots and structure)
1. **Dead primary CTAs.** "UPLOAD A 3D PRINT" and "EXPLORE COMMUNITY" on Home have no link.
2. **Hero tagline contrast.** "SOCIAL CONNECTION. REAL-WORLD CREATION. LIMITLESS POSSIBILITY." sits over the Earth image. On phone the text overlaps bright cloud areas and is hard to read, which likely fails WCAG 1.4.3 there.
3. **Phone navigation wraps** to two lines ("Chill$ociety" drops to its own row).
4. **No favicon** set.
5. **"Nobel" naming risk.** "THE NOBEL DE PRIZE" uses a name associated with the Nobel Prize. Ask a qualified adviser before launch. This is a flag, not legal advice.
6. **Honest status copy is already good.** Every planned feature is labeled "coming soon" or "in development", with no fake users, wins or prices. The pilot in this repository keeps that standard.
7. **Domain.** Framer lists only the `framer.app` production URL, so socleansocial.com does not appear to point at this project. Current DNS and registrar state could not be checked from this environment (see `docs/INVENTORY.md`).

## Brand tokens observed
Background ≈ `#070B12`, surface ≈ `#0E1522`, lime CTA ≈ `#B8F53F`, neon blue ≈ `#2BB6F6`, border ≈ `#1E2A3B`, text white / ≈ `#B9C3D1`. Display font Orbitron, text font Rajdhani. These are approximate values sampled from screenshots; the Framer project is the source of truth.
