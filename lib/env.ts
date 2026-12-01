// Public Supabase configuration.
//
// Only the project URL and the publishable (anon) key are exposed to the browser.
// The service-role key is read in lib/supabase/admin.ts on the server only.
//
// Values must be accessed statically (`process.env.NEXT_PUBLIC_...`) so Next.js can
// inline them into the browser bundle; dynamic access would resolve to undefined.

function required(name: string, value: string | undefined): string {
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`)
  }
  return value
}

export const SUPABASE_URL = required(
  'NEXT_PUBLIC_SUPABASE_URL',
  process.env.NEXT_PUBLIC_SUPABASE_URL,
)

export const SUPABASE_PUBLISHABLE_KEY = required(
  'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
)

export const AVATAR_BUCKET = 'avatars'
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024
