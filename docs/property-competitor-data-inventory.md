# Property vs competitor vs supplier — data inventory

Reference for product and engineering. **Competitors are not separate DB rows** unless we add a `Competitor` model later; today they are Google Places pins plus JSON under `Property.garageEnrichmentJson`.

## `Property` row (Prisma)

| Field | Meaning |
|-------|---------|
| Core identity | `name`, `city`, `spaces` |
| Address / geo | `addressRaw`, `stateRegion`, `postalCode`, `country`, `latitude`, `longitude`, `municipalContext` |
| Google narrative | `parkingSummary` — nearby parking summary string from Places at create/refresh |
| Google reviews cache | `googlePlaceRatingCached`, `googlePlaceUserRatingsTotalCached` |
| Maps snapshot | `mapsContextJson` — optional JSON: resolved map pin, formatted address, primary rating snapshot at create |
| AI garage blob | `garageEnrichmentJson`, `garageEnrichmentUpdatedAt` — versioned enrichment (primary + competitors + news) |
| Operator link | `supplierId` → `Supplier` |
| Flags | `userEditedName`, `userEditedSpaces` |

## `garageEnrichmentJson` (version 1) — primary asset

Includes: `locateWebHint`, capacity/stall labels, `hoursOfOperation`, `parkingServiceMode`, `garageType`, `pricingNotes[]`, `aggregatorRates[]` (SpotHero / ParkWhiz / …), `news[]`, `suggestedSupplierName` / `suggestedSupplierWebsite`, `derivationSummary`, `disclaimer`.

## `garageEnrichmentJson` — `competitors[]` (per nearby Places name)

Aligned with primary where applicable: Places `name` (exact), `googlePlaceId` when known, `operatorLabel`, `siteLabel`, operator website suggestion, `hoursOfOperation`, `parkingServiceMode`, `garageType`, `pricingNotes[]`, `aggregatorRates[]`, `intelNote`, `priceNote`, `sourceUrl`, optional `supplierId` after auto-link. **No nested competitors.**

## Live Google `NearbyGarage` (not persisted)

From Places nearby search at profile load: `place_id`, coordinates, `kind`, distance, vicinity, formatted address, rating counts, `price_level`, photo ref. Merged in UI with enrichment blurbs by name.

## `Supplier`

| Field | Meaning |
|-------|---------|
| Directory | `name`, `websiteUrl`, `logoUrl`, `about`, `contactsJson` |
| AI market blob | `marketEnrichmentJson` — summary, regions, news, public facts (optionally HQ, founded year, leadership, scale hints) |

## Automation summary

1. **Create:** Geocode → locate web hint → OpenAI parking validation (optional re-geocode) → Google maps context snapshot → save row → garage enrichment (web) → auto supplier match/create for property and competitors when website is known → supplier market enrichment for new suppliers.
