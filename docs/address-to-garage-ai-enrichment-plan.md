# Address-to-garage AI enrichment plan

This document describes how the **parking** app goes from a typed address to a persisted property, **Google Maps** (geocode, nearby Places, pin alignment), **OpenAI web-search** enrichment with **strict validation**, **Places + Street View** hero imagery (no satellite), and **supplier hints**. Use it to verify the design against the code.

**Primary code paths**

| Concern | Where |
| -------- | ----- |
| Add by address, geocode, parking narrative, create row | `src/lib/services/property.service.ts` → `addPropertyFromAddress` |
| Maps refresh (location / parking / name) | `property.service.ts` → `refreshPropertyFromMaps` |
| Garage JSON + optional spaces fill | `src/lib/services/propertyGarageEnrichment.service.ts` → `persistPropertyGarageEnrichment` |
| Nearby garage **names** for enrichment (same as map) | `property.service.ts` → `getNearbyGarageNamesForEnrichment` → passed into `persistPropertyGarageEnrichment` |
| Profile: nearby garages + Places pin | `property.service.ts` → `enrichPropertyWithMapsExtras`, `resolvePropertyMapsPin` |
| Hero URLs (Google only) + optional OpenAI reorder | `property.service.ts` → `getPropertyHeroImageCandidates`; `propertyHeroOpenAi.service.ts` → `buildPropertyHeroCandidates` |
| UI | `src/app/(app)/properties/[propertyId]/page.tsx`, `property-garage-enrichment-card.tsx`, `property-location-section.tsx` |

---

## Design principles (simplified)

1. **Actual garage / POI alignment** — Before the main enrichment call, a **dedicated** OpenAI `web_search` pass runs the query **`{address line} parking`** and stores a short `locateWebHint` line. That hint is persisted on the property (`garageEnrichmentJson.locateWebHint`) and fed into **Find Place** text (with name + address) for `resolvePropertyMapsPin` and hero place discovery so Google and the model agree on *which* garage to anchor.
2. **Competitors** — The **list of nearby garages** comes only from **Google Places** (same source as the map). The main enrichment prompt **forbids** web-searching to *discover* competitors. The model may **only** attach optional **intel** (operator, type, capacity hints, pricing) to **those exact names**, with `sourceUrl` when citing non-obvious facts. Server-side **`competitorsMatchingPlacesList`** drops any competitor row whose `name` does not match a supplied Places label (case-insensitive).
3. **Hero imagery (primary asset only)** — **Places business photo** first, then **Street View** at the resolved pin. **No** static **satellite** image for the property hero. OpenAI may still **reorder** the Google URL list only.
4. **Stall count** — **Single** main `web_search` response. The prompt requires a **digit-bearing** `spacesLabel` with **derivationSummary** justification, or explicit null with honest explanation. **`coercePublishedSpacesLabel`** validates output; there is **no** second Responses pass. If coercion fails, `spacesLabel` is stored as null and a short line is appended to **disclaimer**.

---

## Target — end-to-end pipeline (detailed)

```mermaid
flowchart LR
  subgraph IN["Input"]
    A["Address only<br/>(+ optional display name / spaces)"]
  end

  subgraph G1["Google: locate garage context"]
    B["Forward geocode → Property.latitude / longitude<br/>+ municipal line + default name"]
    B2["Nearby Places → parkingSummary + name list<br/>getNearbyGarageNamesForEnrichment → enrichment"]
  end

  subgraph G2["Google: pin + imagery (profile load)"]
    P0["resolvePropertyMapsPin:<br/>Find Place text = name + address + locateWebHint"]
    P1["If Find Place ≠ reverse AND geometry ≤ 2 km:<br/>Places lat/lon + formatted_address"]
    P2["Map dot + nearby distances from resolved pin"]
    P3["Hero: Places photo then Street View at pin<br/>no satellite"]
  end

  subgraph OAI["OpenAI: web_search enrichment (one main pass)"]
    L0["fetchGarageParkingSearchLocateHint:<br/>web search `{address} parking` → locateWebHint JSON"]
    C["Main Responses + web_search → PropertyGarageEnrichmentV1<br/>spacesLabel validated in one shot"]
  end

  subgraph OUT1["Persist + UI"]
    D["coercePublishedSpacesLabel; filter competitors to Places names"]
    E["Persist garageEnrichmentJson (+ optional row.spaces)<br/>locateWebHint from locate pass"]
    U["Profile UI: card, map, hero"]
  end

  subgraph OUT2["Supplier path"]
    F["suggestedSupplierName from JSON"]
    M["matchSupplierIdForSuggestedOperator"]
    L["Link / create supplier actions"]
  end

  A --> B
  B --> B2
  B2 --> L0
  L0 --> C
  C --> D
  D --> E
  E --> U
  D --> F
  F --> M
  M --> L
  B2 --> P0
  P0 --> P1
  P1 --> P2
  P2 --> P3
  E --> U
  P3 --> U
```

**Chronology:** **L0 → C → D → E** run inside **`persistPropertyGarageEnrichment`** (after create and after refresh). **P0–P3** run on each **`/properties/[id]`** server render (`getPropertyProfile` + hero). **`locateWebHint`** is written during persist; the **next** profile load uses it for Find Place / hero text bias.

---

## 1. Add property from address (server action → DB)

```mermaid
flowchart TD
  A[User: Add property form] --> B["addPropertyByAddressAction<br/>Zod validation"]
  B --> D["addPropertyFromAddress"]
  D --> E["geocodeGoogleAddress"]
  E --> G["fetchParkingSummary + createProperty"]
  G --> N["getNearbyGarageNamesForEnrichment"]
  N --> L["persistPropertyGarageEnrichment(id, { nearbyGarageNames })"]
  L --> M["Optional supplier match from JSON"]
```

---

## 2. Garage AI enrichment (`persistPropertyGarageEnrichment`)

```mermaid
flowchart TD
  P["persistPropertyGarageEnrichment(propertyId, { nearbyGarageNames? })"] --> Q["getPropertyById"]
  Q --> L0["fetchGarageParkingSearchLocateHint(addressLine)<br/>`{address} parking` web search → JSON locateHint"]
  L0 --> T["postResponsesWithWebSearch(buildEnrichmentInput)<br/>snapshot includes locateHint + Places garage names"]
  T --> U["parse + competitorsMatchingPlacesList"]
  U --> V["coercePublishedSpacesLabel"]
  V --> W{Valid digit-based spacesLabel?}
  W -->|no| X["spacesLabel null + disclaimer note"]
  W -->|yes| Y["Keep coerced spacesLabel"]
  X --> Z["updateProperty JSON + optional row.spaces"]
  Y --> Z
```

---

## 3. Property profile read: map pin, nearby garages, hero

- **`resolvePropertyMapsPin(storedLat, storedLon, name, city, addressRaw, locateWebHint)`** — React `cache` with **primitive** args; dedupes with **`getPropertyHeroImageCandidates`** in the same render.
- **Hero** — `getPropertyHeroImageCandidates(lat, lon, name, city, addressRaw, locateWebHint)` → Places photo URLs first, then Street View.

---

## 4. Refresh from Google Maps + re-run enrichment

After `updateProperty`, **`getNearbyGarageNamesForEnrichment`** runs at the post-refresh coordinates, then **`persistPropertyGarageEnrichment(propertyId, { nearbyGarageNames })`**.

---

## 5. Supplier suggestion

Unchanged: `suggestedSupplierName` / website from JSON → `matchSupplierIdForSuggestedOperator` → link/create actions.

---

## Verification checklist

- [ ] `locateWebHint` improves Find Place text without extra satellite imagery.
- [ ] `competitors[]` names ⊆ Places list (server-filtered).
- [ ] No second web pass for stall count; disclaimer explains missing numeric `spacesLabel` when coercion fails.
- [ ] Hero = Places photo → Street View only.

If you keep a copy of this plan outside the repo, sync from `docs/address-to-garage-ai-enrichment-plan.md` after behavioral changes.
