import { NextResponse } from 'next/server'

import { getSessionUser } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'

/**
 * Deletes the caller's own auth user with the service-role key. Accepting a user
 * id from the request would turn this into an account-deletion endpoint for other
 * people, so the id always comes from the verified session. RLS cascades remove
 * the profile, settings, memberships and messages.
 */
export async function POST(request: Request) {
  const origin = request.headers.get('origin')
  if (origin) {
    try {
      if (new URL(origin).host !== new URL(request.url).host) {
        return NextResponse.json({ error: 'Invalid origin.' }, { status: 403 })
      }
    } catch {
      return NextResponse.json({ error: 'Invalid origin.' }, { status: 403 })
    }
  }

  const user = await getSessionUser()
  if (!user) {
    return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  }

  const body = (await request.json().catch(() => null)) as
    | { confirm?: string }
    | null

  if (body?.confirm !== 'DELETE') {
    return NextResponse.json(
      { error: 'Type DELETE to confirm.' },
      { status: 400 },
    )
  }

  let admin: ReturnType<typeof createAdminClient>
  try {
    admin = createAdminClient()
  } catch {
    return NextResponse.json(
      {
        error:
          'Account deletion is not configured on this server (missing service role key).',
      },
      { status: 503 },
    )
  }

  // Best effort: remove avatar objects before the profile row disappears.
  try {
    const { data: files } = await admin.storage.from('avatars').list(user.id)
    if (files && files.length > 0) {
      await admin.storage
        .from('avatars')
        .remove(files.map((file) => `${user.id}/${file.name}`))
    }
  } catch {
    // Storage cleanup must not block account deletion.
  }

  const { error } = await admin.auth.admin.deleteUser(user.id)

  if (error) {
    return NextResponse.json(
      { error: 'Could not delete the account. Please try again.' },
      { status: 500 },
    )
  }

  const supabase = await createClient()
  await supabase.auth.signOut()

  return NextResponse.json({ ok: true })
}
