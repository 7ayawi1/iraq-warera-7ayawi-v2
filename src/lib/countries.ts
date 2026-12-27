const RAW_IRAQ_ID = (process.env.IRAQ_COUNTRY_ID || "").trim();
export const IRAQ_ID = /^[a-f0-9]{24}$/i.test(RAW_IRAQ_ID) ? RAW_IRAQ_ID : "683ddd2c24b5a2e114af15c3";

export interface ManagedCountry {
  id: string;
  code: "iq" | "sa" | "om" | "ae" | "lb";
  nameAr: string;
  nameEn: string;
  shortRole: string;
  badgeText: string;
  isProxy: boolean;
  accent: string;
}

export const MANAGED_COUNTRIES: ManagedCountry[] = [
  {
    id: IRAQ_ID,
    code: "iq",
    nameAr: "العراق",
    nameEn: "Iraq",
    shortRole: "الدولة الأم — جمهورية العراق",
    badgeText: "العراق (الدولة الأم)",
    isProxy: false,
    accent: "#d4a53a",
  },
  {
    id: "6813b6d546e731854c7ac8cb",
    code: "sa",
    nameAr: "السعودية",
    nameEn: "Saudi Arabia",
    shortRole: "دولة بروكسي / تابعة للعراق",
    badgeText: "بروكسي العراق · السعودية",
    isProxy: true,
    accent: "#16a34a",
  },
  {
    id: "683ddd2c24b5a2e114af15fd",
    code: "om",
    nameAr: "عُمان",
    nameEn: "Oman",
    shortRole: "دولة بروكسي / تابعة للعراق",
    badgeText: "بروكسي العراق · عُمان",
    isProxy: true,
    accent: "#0ea5e9",
  },
  {
    id: "683ddd2c24b5a2e114af15b5",
    code: "ae",
    nameAr: "الإمارات",
    nameEn: "United Arab Emirates",
    shortRole: "دولة بروكسي / تابعة للعراق",
    badgeText: "بروكسي العراق · الإمارات",
    isProxy: true,
    accent: "#10b981",
  },
  {
    id: "683ddd2c24b5a2e114af15cf",
    code: "lb",
    nameAr: "لبنان",
    nameEn: "Lebanon",
    shortRole: "دولة بروكسي / تابعة للعراق",
    badgeText: "بروكسي العراق · لبنان",
    isProxy: true,
    accent: "#ef4444",
  },
];

export const PROXY_COUNTRIES = MANAGED_COUNTRIES.filter((c) => c.isProxy);

const BY_KEY = new Map<string, ManagedCountry>();
for (const c of MANAGED_COUNTRIES) {
  BY_KEY.set(c.id.toLowerCase(), c);
  BY_KEY.set(c.code.toLowerCase(), c);
}

/**
 * Resolves a query param (`?country=sa` or `?country=6813...` or `?countryId=...`)
 * strictly against Iraq + the 4 Iraqi proxy countries. Always safely defaults to Iraq.
 */
export function resolveManagedCountry(raw?: string | null): ManagedCountry {
  const key = String(raw || "").trim().toLowerCase();
  if (key && BY_KEY.has(key)) return BY_KEY.get(key)!;
  return MANAGED_COUNTRIES[0];
}
