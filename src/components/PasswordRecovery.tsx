import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { subscribePasswordRecovery, updatePassword } from "@/lib/cloud";

export function PasswordRecovery() {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => subscribePasswordRecovery(() => setOpen(true)), []);

  if (!open) return null;

  const save = async () => {
    setError(null);
    if (password.length < 8) {
      setError(t("flow.passwordShort"));
      return;
    }
    if (password !== again) {
      setError(t("flow.passwordMismatch"));
      return;
    }
    setBusy(true);
    const message = await updatePassword(password);
    setBusy(false);
    if (message) {
      setError(message);
      return;
    }
    setDone(true);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background px-4">
      <div className="w-full max-w-[390px]">
        <p className="font-sans text-label uppercase text-muted-foreground">{t("consent.brand")}</p>
        <h1 className="mt-2 font-display text-title1">{t("flow.newPasswordTitle")}</h1>
        <p className="mt-2 font-sans text-body text-muted-foreground">{t("flow.newPasswordBody")}</p>
        {done ? (
          <>
            <p className="mt-6 font-sans text-body">{t("flow.passwordUpdated")}</p>
            <Button className="mt-6 w-full" onClick={() => setOpen(false)}>
              {t("common.done")}
            </Button>
          </>
        ) : (
          <>
            <label className="mt-6 block font-sans text-caption">
              {t("flow.password")}
              <input
                type="password"
                value={password}
                autoComplete="new-password"
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 w-full rounded-md border border-input bg-card px-3 py-2 font-sans text-body"
              />
            </label>
            <label className="mt-4 block font-sans text-caption">
              {t("flow.newPasswordAgain")}
              <input
                type="password"
                value={again}
                autoComplete="new-password"
                onChange={(e) => setAgain(e.target.value)}
                className="mt-1 w-full rounded-md border border-input bg-card px-3 py-2 font-sans text-body"
              />
            </label>
            {error ? <p className="mt-4 font-sans text-caption text-error">{error}</p> : null}
            <Button className="mt-6 w-full" disabled={busy} onClick={() => void save()}>
              {t("flow.saveNewPassword")}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
