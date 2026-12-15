import { useCallback, useState } from "react";
import StandaloneHeader from "../../../Components/layoutC/StandaloneHeader.jsx";
import LogoLoader from "../../../Components/uiC/LogoLoader.jsx";
import ProfileSetupPanel from "./ProfileSetupPanel.jsx";
import Button from "../../../Components/uiC/Button.jsx";
import ProfileForm from "../../../Components/sharedC/ProfileForm.jsx";
import { useAsync } from "../../../hooks/useAsync.js";
import { getProfile, profileFromSession, saveProfile } from "../../../services/profileService.js";

/**
 * Profile form page.
 *  mode "setup": mandatory first-login step (standalone shell, prefilled from the session, then → /app).
 *  mode "edit":  loads the saved profile (rendered inside StudentLayout, then → /app/profile).
 */
export default function EditorProfileP({ mode = "edit", onLogout }) {
  const setup = mode === "setup";
  const load = useCallback(() => (setup ? Promise.resolve(profileFromSession()) : getProfile()), [setup]);
  const { status, data, error, reload } = useAsync(load);
  const [draft, setDraft] = useState(null);

  const submit = async (profile) => {
    await saveProfile(profile);
    window.location.assign(setup ? "/app" : "/app/profile");
  };

  const card = (
    <section className="w-full max-w-[720px] rounded-[24px] border border-line bg-surface p-5 shadow-raised sm:p-8">
      <header className="mb-6 flex flex-col gap-1.5">
        <h1 className="text-2xl font-extrabold leading-8 text-fg">{setup ? "Set up your profile" : "Edit your profile"}</h1>
        <p className="text-sm leading-5 text-fg-2">
          {setup
            ? "Tell us a little about you before you start. Fields marked * are required."
            : "Update how other students see you. Fields marked * are required."}
        </p>
      </header>

      {status === "loading" && <LogoLoader label="Loading your profile…" />}
      {status === "error" && (
        <div role="alert" className="flex flex-col items-start gap-3 py-4 text-sm text-fg-2">
          <p>{error?.code === "NOT_CONFIGURED" ? "Your profile will be available once the server is connected." : error?.message || "We couldn't load your profile."}</p>
          <Button size="s" variant="outline" onClick={reload}>Try again</Button>
        </div>
      )}
      {status === "ready" && (
        <ProfileForm
          initial={data}
          submitLabel={setup ? "Save and continue" : "Save changes"}
          onSubmit={submit}
          onValuesChange={setup ? setDraft : undefined}
          onCancel={setup ? undefined : () => window.location.assign("/app/profile")}
        />
      )}
    </section>
  );

  if (!setup) return <div className="mx-auto w-full max-w-[720px]">{card}</div>;

  return (
    <div className="flex min-h-screen flex-col bg-accent-soft">
      <StandaloneHeader>
        <Button size="s" variant="ghostDark" onClick={onLogout}>Sign out</Button>
      </StandaloneHeader>
      <main className="mx-auto flex w-full max-w-[1120px] flex-1 flex-col items-center gap-6 px-4 py-6 sm:py-10 lg:flex-row lg:items-start lg:justify-center">
        <ProfileSetupPanel profile={draft ?? data} />
        {card}
      </main>
    </div>
  );
}
