import Link from 'next/link'

import { signOut } from '@/app/actions/auth'
import { Avatar } from '@/components/Avatar'
import { AvatarEditor } from '@/components/settings/AvatarEditor'
import { DeleteAccount } from '@/components/settings/DeleteAccount'
import { ProfileForm } from '@/components/settings/ProfileForm'
import { SettingsForm } from '@/components/settings/SettingsForm'
import { requireUser } from '@/lib/auth'
import { getMyProfile } from '@/lib/data/profiles'
import { getMySettings } from '@/lib/data/settings'

export default async function SettingsPage() {
  const user = await requireUser()
  const [profile, settings] = await Promise.all([
    getMyProfile(),
    getMySettings(),
  ])

  return (
    <main className="shell">
      <header className="app-header">
        <Link className="btn btn-ghost" href="/">
          ‹ Inbox
        </Link>
        <span className="brand">
          <span className="brand-mark" aria-hidden>
            ✳
          </span>
          Settings
        </span>
        <Avatar profile={profile} size="sm" />
      </header>

      {!profile ? (
        <section className="card pad">
          <h2>Profile not ready</h2>
          <p className="muted small">
            Your profile has not been created yet. Sign out and back in to retry.
          </p>
        </section>
      ) : (
        <div className="stack">
          <section className="card settings-section">
            <div className="section-head">
              <h2>Account</h2>
              <p>How you appear to other people on eyemessage.</p>
            </div>

            <div className="stack" style={{ gap: 18 }}>
              <AvatarEditor profile={profile} userId={user.id} />
              <hr className="divider" />
              <ProfileForm profile={profile} email={user.email} />
            </div>
          </section>

          <section className="card settings-section">
            <div className="section-head">
              <h2>Appearance, notifications &amp; privacy</h2>
              <p>
                Preferences are stored with your account and applied on next load.
              </p>
            </div>

            <SettingsForm settings={settings} userId={user.id} />
          </section>

          <section className="card settings-section">
            <div className="section-head">
              <h2>Session</h2>
              <p>Sign out of this browser.</p>
            </div>

            <form action={signOut}>
              <button type="submit" className="btn">
                Sign out
              </button>
            </form>
          </section>

          <section className="card settings-section">
            <div className="section-head">
              <h2>Delete account</h2>
            </div>
            <DeleteAccount />
          </section>
        </div>
      )}
    </main>
  )
}
