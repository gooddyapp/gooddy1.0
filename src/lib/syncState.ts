import type { AppData } from "@/types";

const KEY = "gooddy-sync-v1";

/** What this phone knows about the cloud copy. Survives restarts. */
export interface SyncRecord {
  userId: string;
  /** `updated_at` of the cloud copy this phone last matched; null if never read. */
  base: string | null;
  /** The phone has changes that were never saved to the cloud. */
  dirty: boolean;
}

export function readSync(): SyncRecord | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "null") as SyncRecord | null;
  } catch {
    return null;
  }
}

export function writeSync(record: SyncRecord | null) {
  try {
    if (record) localStorage.setItem(KEY, JSON.stringify(record));
    else localStorage.removeItem(KEY);
  } catch {
    /* Without storage, app data does not survive a restart either. */
  }
}

export function sameInstant(a: string | null, b: string | null): boolean {
  return a != null && b != null && Date.parse(a) === Date.parse(b);
}

/** True if anything worth saving differs. The selected day is only a view setting. */
export function dataChanged(next: AppData, prev: AppData): boolean {
  return (Object.keys(next) as Array<keyof AppData>).some((key) => {
    if (key === "selectedDate" || typeof next[key] === "function") return false;
    return next[key] !== prev[key] && JSON.stringify(next[key]) !== JSON.stringify(prev[key]);
  });
}

function union<T>(cloud: T[] | undefined, phone: T[], key: (item: T) => string): T[] {
  const items = new Map<string, T>();
  for (const item of cloud ?? []) items.set(key(item), item);
  for (const item of phone) items.set(key(item), item);
  return [...items.values()];
}

/**
 * Both copies changed. Keep every entry from both; where both have the same
 * entry or setting, the phone wins. An entry deleted on one side can come back.
 */
export function mergeData(cloud: AppData, phone: AppData): AppData {
  const byId = (item: { id: string }) => item.id;
  return {
    ...cloud,
    ...phone,
    periods: union(cloud.periods, phone.periods, byId),
    weightHistory: union(cloud.weightHistory, phone.weightHistory, byId),
    dailyLogs: { ...cloud.dailyLogs, ...phone.dailyLogs },
    foodEntries: union(cloud.foodEntries, phone.foodEntries, byId),
    customFoods: union(cloud.customFoods, phone.customFoods, byId),
    favoriteFoodIds: union(cloud.favoriteFoodIds, phone.favoriteFoodIds, (id) => id),
    caffeineEntries: union(cloud.caffeineEntries, phone.caffeineEntries, byId),
    workouts: union(cloud.workouts, phone.workouts, byId),
    journalEntries: union(cloud.journalEntries, phone.journalEntries, byId),
    breathingSessions: union(cloud.breathingSessions, phone.breathingSessions, byId),
    habits: union(cloud.habits, phone.habits, byId),
    habitCompletions: union(
      cloud.habitCompletions,
      phone.habitCompletions,
      (c) => `${c.habitId}|${c.date}`,
    ),
  };
}
