import 'server-only'

import { createClient as createSupabaseClient } from '@supabase/supabase-js'

import { SUPABASE_URL } from '@/lib/env'
import type { Database } from '@/types/database'

/**
 * Privileged server-only client.
 *
 * The service-role key bypasses RLS, so this must only be imported from server
 * code that has already authenticated and authorised the caller itself:
 *  - app/api/account/delete (deleting the caller's own auth user)
 *  - scripts/verify-backend.mjs (test fixtures, not part of the app runtime)
 *
 * It is intentionally not created at module scope: importing this module must not
 * throw when the key is absent, and the key must never reach a client bundle.
 */
export function createAdminClient() {
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!serviceRoleKey) {
    throw new Error(
      'SUPABASE_SERVICE_ROLE_KEY is not configured. Account deletion and admin-only operations are disabled.',
    )
  }

  return createSupabaseClient<Database>(SUPABASE_URL, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  })
}
