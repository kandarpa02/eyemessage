import type { Metadata } from 'next'

import { LoginForm } from './LoginForm'

export const metadata: Metadata = {
  title: 'Sign in · eyemessage',
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>
}) {
  const { next, error } = await searchParams
  const safeNext = next?.startsWith('/') ? next : undefined

  return (
    <main className="login-shell">
      <section className="card login-card">
        <div className="login-hero">
          <span className="brand-mark" aria-hidden>
            ✳
          </span>
          <h1>eyemessage</h1>
          <p className="muted small">
            Private conversations, nothing else. Sign in with your Google account
            to continue.
          </p>
        </div>

        {error ? (
          <p className="error center" role="alert">
            Sign-in was cancelled or failed. Please try again.
          </p>
        ) : null}

        <LoginForm next={safeNext} />

        <p className="muted tiny center">
          We only use your Google account to verify your email address. No phone
          number required.
        </p>
      </section>
    </main>
  )
}
