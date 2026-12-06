// Deterministic synthetic flights dataset (fictional carriers, real airports).
// Same seed -> same data, so eval results are reproducible for anyone.
// Output: data/flights.ndjson in _bulk format.

import { mkdirSync, writeFileSync } from "node:fs";

const SEED = 42;
const N = 8000;
const START = Date.UTC(2026, 9, 1); // 2026-10-01
const SPAN_MS = 31 * 24 * 3600 * 1000; // all of October 2026

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(SEED);
const between = (lo: number, hi: number) => lo + rand() * (hi - lo);

function pick<T extends { weight: number }>(items: T[]): T {
  const total = items.reduce((s, i) => s + i.weight, 0);
  let r = rand() * total;
  for (const i of items) {
    r -= i.weight;
    if (r <= 0) return i;
  }
  return items[items.length - 1]!;
}

interface Airport { code: string; city: string; country: string; lat: number; lon: number; weight: number }
// Weights are deliberately spread out so "top N" questions have clear answers.
const AIRPORTS: Airport[] = [
  { code: "JFK", city: "New York", country: "US", lat: 40.64, lon: -73.78, weight: 14 },
  { code: "LHR", city: "London", country: "GB", lat: 51.47, lon: -0.45, weight: 12 },
  { code: "LAX", city: "Los Angeles", country: "US", lat: 33.94, lon: -118.41, weight: 10 },
  { code: "DXB", city: "Dubai", country: "AE", lat: 25.25, lon: 55.36, weight: 8.5 },
  { code: "FRA", city: "Frankfurt", country: "DE", lat: 50.04, lon: 8.56, weight: 7 },
  { code: "CDG", city: "Paris", country: "FR", lat: 49.01, lon: 2.55, weight: 6 },
  { code: "SIN", city: "Singapore", country: "SG", lat: 1.36, lon: 103.99, weight: 5 },
  { code: "ORD", city: "Chicago", country: "US", lat: 41.97, lon: -87.91, weight: 4.5 },
  { code: "HND", city: "Tokyo", country: "JP", lat: 35.55, lon: 139.78, weight: 4 },
  { code: "AMS", city: "Amsterdam", country: "NL", lat: 52.31, lon: 4.76, weight: 3.6 },
  { code: "DEL", city: "Delhi", country: "IN", lat: 28.56, lon: 77.1, weight: 3.3 },
  { code: "ATL", city: "Atlanta", country: "US", lat: 33.64, lon: -84.43, weight: 3 },
  { code: "MUC", city: "Munich", country: "DE", lat: 48.35, lon: 11.79, weight: 2.7 },
  { code: "SFO", city: "San Francisco", country: "US", lat: 37.62, lon: -122.38, weight: 2.4 },
  { code: "YYZ", city: "Toronto", country: "CA", lat: 43.68, lon: -79.63, weight: 2.1 },
  { code: "MAD", city: "Madrid", country: "ES", lat: 40.47, lon: -3.57, weight: 1.9 },
  { code: "SYD", city: "Sydney", country: "AU", lat: -33.94, lon: 151.18, weight: 1.7 },
  { code: "BOM", city: "Mumbai", country: "IN", lat: 19.09, lon: 72.87, weight: 1.5 },
  { code: "GRU", city: "Sao Paulo", country: "BR", lat: -23.43, lon: -46.47, weight: 1.3 },
  { code: "FCO", city: "Rome", country: "IT", lat: 41.8, lon: 12.25, weight: 1.1 },
  { code: "MEX", city: "Mexico City", country: "MX", lat: 19.44, lon: -99.07, weight: 0.9 },
  { code: "JNB", city: "Johannesburg", country: "ZA", lat: -26.14, lon: 28.24, weight: 0.7 },
];

interface Carrier { name: string; code: string; delayRate: number; priceMult: number; weight: number }
// Fictional carriers with clearly different delay and price profiles.
const CARRIERS: Carrier[] = [
  { name: "Aurora Air", code: "AU", delayRate: 0.18, priceMult: 1.25, weight: 5 },
  { name: "BlueSky Express", code: "BX", delayRate: 0.42, priceMult: 0.7, weight: 4 },
  { name: "Cascade Airways", code: "CW", delayRate: 0.28, priceMult: 1.0, weight: 3 },
  { name: "Meridian Airlines", code: "MR", delayRate: 0.33, priceMult: 1.1, weight: 2.5 },
  { name: "Polar Jet", code: "PJ", delayRate: 0.23, priceMult: 0.9, weight: 1.5 },
];

const WEATHER = [
  { name: "Clear", weight: 30 }, { name: "Sunny", weight: 22 }, { name: "Cloudy", weight: 20 },
  { name: "Rain", weight: 12 }, { name: "Heavy Rain", weight: 5 }, { name: "Fog", weight: 4 },
  { name: "Snow", weight: 4 }, { name: "Thunderstorm", weight: 3 },
];
const BAD_WEATHER = new Set(["Heavy Rain", "Snow", "Thunderstorm", "Fog"]);

const DELAY_TYPES = [
  { name: "Carrier Delay", weight: 35 }, { name: "Late Aircraft Delay", weight: 30 },
  { name: "NAS Delay", weight: 20 }, { name: "Security Delay", weight: 3 },
];

function haversineKm(a: Airport, b: Airport): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}
const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;

const lines: string[] = [];
for (let i = 0; i < N; i++) {
  const carrier = pick(CARRIERS);
  const origin = pick(AIRPORTS);
  let dest = pick(AIRPORTS);
  while (dest.code === origin.code) dest = pick(AIRPORTS);

  const originWeather = pick(WEATHER).name;
  const destWeather = pick(WEATHER).name;
  const badWeather = BAD_WEATHER.has(originWeather) || BAD_WEATHER.has(destWeather);

  const distance = haversineKm(origin, dest);
  const cancelled = rand() < (badWeather ? 0.1 : 0.025);

  let delay = 0;
  let delayType = "No Delay";
  if (!cancelled) {
    if (badWeather && rand() < 0.45) {
      delayType = "Weather Delay";
      delay = Math.round(between(20, 240));
    } else if (rand() < carrier.delayRate) {
      delayType = pick(DELAY_TYPES).name;
      delay = Math.round(5 + 180 * rand() ** 2);
    }
  }

  lines.push(JSON.stringify({ index: {} }));
  lines.push(
    JSON.stringify({
      timestamp: new Date(START + Math.floor(rand() * SPAN_MS)).toISOString(),
      flight_number: `${carrier.code}${100 + Math.floor(rand() * 9000)}`,
      carrier: carrier.name,
      origin_airport: origin.code,
      origin_city: origin.city,
      origin_country: origin.country,
      origin_weather: originWeather,
      dest_airport: dest.code,
      dest_city: dest.city,
      dest_country: dest.country,
      dest_weather: destWeather,
      distance_km: round(distance, 1),
      flight_time_min: round(distance / 820 * 60 + 25 + between(-10, 20), 1),
      delay_min: delay,
      delay_type: delayType,
      cancelled,
      ticket_price: round((60 + distance * 0.075) * carrier.priceMult * between(0.8, 1.4), 2),
    }),
  );
}

mkdirSync("data", { recursive: true });
writeFileSync("data/flights.ndjson", lines.join("\n") + "\n");
console.log(`Wrote ${N} flights to data/flights.ndjson`);
