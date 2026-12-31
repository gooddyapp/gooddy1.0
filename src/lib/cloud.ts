import { Capacitor } from "@capacitor/core";
import type { AppData } from "@/types";
import { supabase } from "@/lib/supabase";
import { useAppStore } from "@/store/useAppStore";
import { dataChanged, mergeData, readSync, sameInstant, writeSync } from "@/lib/syncState";

/** Opens the installed app. The ad website is not part of confirmation. */
export const APP_AUTH_CALLBACK = "gooddy://auth/callback";

export function authRedirectTo(): string {
  return Capacitor.isNativePlatform() ? APP_AUTH_CALLBACK : window.location.origin;
}

let applyingRemote = false;
let pushTimer: number | null = null;
/**
 * Account whose cloud copy has been read (or confirmed empty) this session.
 * Nothing is saved for an account until then, so a failed read can never
 * lead to the cloud copy being overwritten.
 */
let readyUserId: string | null = null;
/** Counts local edits, to notice ones made while a request is running. */
let localEdits = 0;
/** Set while the account is being deleted, so nothing is saved or restored. */
let wiping = false;
const recoveryWaiters = new Set<() => void>();

export function subscribePasswordRecovery(cb: () => void): () => void {
  recoveryWaiters.add(cb);
  if (recoveryPending) cb();
  return () => recoveryWaiters.delete(cb);
}

let recoveryPending = false;

function notifyPasswordRecovery() {
  recoveryPending = true;
  recoveryWaiters.forEach((cb) => cb());
}

if (supabase) {
  supabase.auth.onAuthStateChange((event) => {
    if (event === "PASSWORD_RECOVERY") notifyPasswordRecovery();
  });
}

function persistedState(): AppData {
  const state = useAppStore.getState();
  const {
    setSelectedDate: _a,
    shiftSelectedDate: _b,
    setLanguage: _c,
    acceptConsent: _d,
    completeOnboarding: _e,
    updateProfile: _f,
    updateGoals: _g,
    updateFeatures: _h,
    setOnboardingGoals: _i,
    setOnboardingStep: _j,
    updateCycleProfile: _k,
    commitCycleAnchor: _l,
    updateReminderPrefs: _m,
    markRemindersDelivered: _n,
    recalculateGoalsFromProfile: _o,
    markCheckInShown: _p,
    skipCheckIn: _q,
    completeCheckIn: _r,
    upsertDailyLog: _s,
    getDailyLog: _t,
    setFeelings: _u,
    setSymptoms: _v,
    setEnergy: _w,
    setSleep: _x,
    setAppetite: _y,
    setOverallMood: _z,
    addWater: _aa,
    setWater: _ab,
    addSteps: _ac,
    setSteps: _ad,
    addPeriod: _ae,
    updatePeriod: _af,
    deletePeriod: _ag,
    addWeight: _ah,
    updateWeight: _ai,
    deleteWeight: _aj,
    latestWeight: _ak,
    addFoodEntry: _al,
    updateFoodEntry: _am,
    deleteFoodEntry: _an,
    addCustomFood: _ao,
    toggleFavoriteFood: _ap,
    addCaffeine: _aq,
    updateCaffeine: _ar,
    deleteCaffeine: _as,
    addWorkout: _at,
    updateWorkout: _au,
    deleteWorkout: _av,
    addJournal: _aw,
    updateJournal: _ax,
    deleteJournal: _ay,
    addBreathingSession: _az,
    addHabit: _ba,
    updateHabit: _bb,
    deleteHabit: _bc,
    toggleHabitCompletion: _bd,
    isHabitCompleted: _be,
    deleteAllData: _bf,
    hydrateFromCloud: _bg,
    ...data
  } = state;
  return data;
}

export async function signInOrUp(
  email: string,
  password: string,
  mode: "sign-up" | "sign-in",
): Promise<{ error: string | null; needsConfirmation: boolean }> {
  if (!supabase) return { error: "Supabase is not configured.", needsConfirmation: false };
  wiping = false;
  const auth =
    mode === "sign-in"
      ? await supabase.auth.signInWithPassword({ email, password })
      : await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: authRedirectTo() },
        });
  if (auth.error) return { error: auth.error.message, needsConfirmation: false };
  if (!auth.data.session) return { error: null, needsConfirmation: true };
  await pullOrPush();
  return { error: null, needsConfirmation: false };
}

async function pushNow(): Promise<string | null> {
  if (!supabase || applyingRemote || wiping) return null;
  const { data } = await supabase.auth.getSession();
  const user = data.session?.user;
  if (!user || user.id !== readyUserId) return null;
  const editsSaved = localEdits;
  const savedAt = new Date().toISOString();
  const { error } = await supabase.from("user_state").upsert({
    user_id: user.id,
    state: persistedState(),
    updated_at: savedAt,
  });
  if (error) return error.message;
  if (!wiping) writeSync({ userId: user.id, base: savedAt, dirty: localEdits !== editsSaved });
  return null;
}

/** Remember, across restarts, that the phone has changes the cloud lacks. */
async function markUnsaved() {
  localEdits += 1;
  const record = readSync();
  if (record) {
    if (!record.dirty) writeSync({ ...record, dirty: true });
    return;
  }
  if (!supabase) return;
  const { data } = await supabase.auth.getSession();
  const user = data.session?.user;
  if (user && !wiping && !readSync()) writeSync({ userId: user.id, base: null, dirty: true });
}

/** Read first if that has not worked yet; otherwise send anything still unsaved. */
async function resync() {
  if (!supabase || wiping) return;
  const { data } = await supabase.auth.getSession();
  const user = data.session?.user;
  if (!user) return;
  if (user.id !== readyUserId) await pullOrPush();
  else if (readSync()?.dirty) await pushNow();
}

function schedulePush() {
  if (applyingRemote || !supabase || wiping) return;
  void markUnsaved();
  if (pushTimer != null) window.clearTimeout(pushTimer);
  pushTimer = window.setTimeout(() => {
    pushTimer = null;
    void resync();
  }, 800);
}

async function pullOrPush() {
  if (!supabase || wiping) return;
  const { data: sessionData } = await supabase.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) return;
  const editsBefore = localEdits;
  const { data, error } = await supabase
    .from("user_state")
    .select("state, updated_at")
    .eq("user_id", user.id)
    .maybeSingle();
  if (wiping) return;
  if (error) {
    // Unknown is not empty: keep the cloud copy and block saving until a read works.
    readyUserId = null;
    return;
  }
  // An overlapping read already finished and edits followed; this answer may be old.
  if (readyUserId === user.id && localEdits !== editsBefore) return;
  readyUserId = user.id;
  if (!data?.state) {
    await pushNow();
    return;
  }
  const cloudState = data.state as AppData;
  const cloudTime = data.updated_at as string;
  const record = readSync();
  const unsaved = record?.userId === user.id && record.dirty;
  if (unsaved && sameInstant(record.base, cloudTime)) {
    // Only the phone changed since they last matched.
    await pushNow();
    return;
  }
  applyingRemote = true;
  useAppStore
    .getState()
    .hydrateFromCloud(unsaved ? mergeData(cloudState, persistedState()) : cloudState);
  applyingRemote = false;
  if (unsaved) await pushNow();
  else writeSync({ userId: user.id, base: cloudTime, dirty: false });
}

async function completeAuthFromUrl(url: string) {
  if (!supabase || !url.startsWith("gooddy:")) return;
  wiping = false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return;
  }
  const code = parsed.searchParams.get("code");
  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) await pullOrPush();
    return;
  }
  const hash = new URLSearchParams(parsed.hash.replace(/^#/, ""));
  const accessToken = hash.get("access_token");
  const refreshToken = hash.get("refresh_token");
  if (!accessToken || !refreshToken) return;
  const { error } = await supabase.auth.setSession({
    access_token: accessToken,
    refresh_token: refreshToken,
  });
  if (!error) {
    await pullOrPush();
    const type = parsed.searchParams.get("type") ?? hash.get("type");
    if (type === "recovery") notifyPasswordRecovery();
  }
}

export function startCloudSync(): () => void {
  if (!supabase) return () => undefined;
  void pullOrPush();
  const unsubStore = useAppStore.subscribe((next, prev) => {
    if (dataChanged(next, prev)) schedulePush();
  });
  const onOnline = () => void resync();
  const onVisible = () => {
    if (document.visibilityState === "visible") void resync();
  };
  window.addEventListener("online", onOnline);
  document.addEventListener("visibilitychange", onVisible);
  const { data } = supabase.auth.onAuthStateChange((event) => {
    if (event === "PASSWORD_RECOVERY") notifyPasswordRecovery();
    if (event === "SIGNED_IN" || event === "INITIAL_SESSION" || event === "PASSWORD_RECOVERY") {
      void pullOrPush();
    }
  });
  let removeDeepLink: (() => void) | null = null;
  if (Capacitor.isNativePlatform()) {
    void import("@capacitor/app").then(async ({ App }) => {
      const opened = await App.getLaunchUrl();
      if (opened?.url) await completeAuthFromUrl(opened.url);
      const handle = await App.addListener("appUrlOpen", (event) => {
        void completeAuthFromUrl(event.url);
      });
      removeDeepLink = () => {
        void handle.remove();
      };
    });
  }
  return () => {
    unsubStore();
    window.removeEventListener("online", onOnline);
    document.removeEventListener("visibilitychange", onVisible);
    data.subscription.unsubscribe();
    removeDeepLink?.();
    if (pushTimer != null) window.clearTimeout(pushTimer);
  };
}

function stopSyncForWipe() {
  wiping = true;
  readyUserId = null;
  if (pushTimer != null) window.clearTimeout(pushTimer);
  pushTimer = null;
  writeSync(null);
}

export async function wipeCloudAndSignOut() {
  if (!supabase) return;
  stopSyncForWipe();
  const { error } = await supabase.rpc("delete_own_account");
  if (error) {
    const { data } = await supabase.auth.getSession();
    const userId = data.session?.user.id;
    if (userId) await supabase.from("user_state").delete().eq("user_id", userId);
  }
  await supabase.auth.signOut();
}

export async function signOutCloud() {
  if (!supabase) return;
  await supabase.auth.signOut();
}

export async function sendPasswordReset(email: string): Promise<string | null> {
  if (!supabase) return "Supabase is not configured.";
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: authRedirectTo(),
  });
  return error ? error.message : null;
}

export async function updatePassword(password: string): Promise<string | null> {
  if (!supabase) return "Supabase is not configured.";
  const { error } = await supabase.auth.updateUser({ password });
  return error ? error.message : null;
}
