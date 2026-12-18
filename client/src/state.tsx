import { SERVER_TIME_ZONES, type Faction, type Lookback, type PriceMode, type RegionCode, type TimeMode } from '@forevercraft/shared';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export interface Prefs {
  region: RegionCode;
  rulesetId: number;
  faction: Faction;
  houseId: number | null;
  lookback: Lookback;
  priceMode: PriceMode;
  timeMode: TimeMode;
  gross: boolean;
}

const DEFAULTS: Prefs = {
  region: 'us',
  rulesetId: 1,
  faction: 'Alliance',
  houseId: null,
  lookback: '14d',
  priceMode: 'p15',
  timeMode: 'local',
  gross: false,
};

const KEY = 'forevercraft.prefs.v1';

interface PrefsApi {
  prefs: Prefs;
  timeZone: string;
  setPrefs: (patch: Partial<Prefs>) => void;
}

const Ctx = createContext<PrefsApi | null>(null);

function load(): Prefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULTS;
    return { ...DEFAULTS, ...(JSON.parse(raw) as Partial<Prefs>) };
  } catch {
    return DEFAULTS;
  }
}

export function PrefsProvider({ children }: { children: ReactNode }) {
  const [prefs, setState] = useState<Prefs>(load);
  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  }, [prefs]);
  const timeZone = useMemo(() => {
    if (prefs.timeMode === 'server') return SERVER_TIME_ZONES[prefs.region] ?? 'UTC';
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  }, [prefs.timeMode, prefs.region]);
  const api = useMemo<PrefsApi>(
    () => ({
      prefs,
      timeZone,
      setPrefs: (patch) => {
        setState((current) => {
          const next = { ...current, ...patch };
          if (patch.region || patch.rulesetId || patch.faction) {
            if (patch.houseId === undefined) next.houseId = null;
          }
          return next;
        });
      },
    }),
    [prefs, timeZone],
  );
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

export function usePrefs(): PrefsApi {
  const value = useContext(Ctx);
  if (!value) throw new Error('Prefs missing');
  return value;
}
