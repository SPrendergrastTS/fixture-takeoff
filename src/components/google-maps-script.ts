"use client";

function waitForGoogleMaps(): Promise<typeof google> {
  return new Promise((resolve, reject) => {
    let n = 0;
    const id = window.setInterval(() => {
      const g = (window as unknown as { google?: typeof google }).google;
      if (g?.maps) {
        window.clearInterval(id);
        resolve(g);
      } else if (++n > 240) {
        window.clearInterval(id);
        reject(new Error("Google Maps API did not become available."));
      }
    }, 50);
  });
}

const gmapsLoadByKey = new Map<string, Promise<typeof google>>();

/** Loads Maps JS once per key; includes the Places library for Autocomplete and Places APIs. */
export async function ensureGoogleMapsScript(apiKey: string): Promise<typeof google> {
  const w = window as unknown as { google?: typeof google };
  if (w.google?.maps) return w.google;

  let p = gmapsLoadByKey.get(apiKey);
  if (!p) {
    p = (async () => {
      if (!document.querySelector("script[data-parkfolio-gmaps='1']")) {
        await new Promise<void>((resolve, reject) => {
          const s = document.createElement("script");
          s.dataset.parkfolioGmaps = "1";
          s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&libraries=places`;
          s.async = true;
          s.defer = true;
          s.onload = () => resolve();
          s.onerror = () => reject(new Error("Failed to load Google Maps script."));
          document.head.appendChild(s);
        });
      }
      return waitForGoogleMaps();
    })();
    gmapsLoadByKey.set(apiKey, p);
  }
  return p;
}
