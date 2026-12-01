import type { Profile } from '@/lib/data/profiles'

function initials(name: string) {
  const parts = name.trim().split(/\s+/).slice(0, 2)

  return parts.map((part) => part[0]?.toUpperCase() ?? '').join('') || '?'
}

export function Avatar({
  profile,
  size = 'md',
}: {
  profile: Pick<Profile, 'display_name' | 'avatar_url'> | null
  size?: 'sm' | 'md' | 'lg'
}) {
  const name = profile?.display_name ?? 'Anonymous'
  const className = size === 'md' ? 'avatar' : `avatar avatar-${size}`

  return (
    <span className={className} aria-hidden>
      {profile?.avatar_url ? (
        // Plain <img>: remote avatars avoid the Next.js image optimizer so the
        // app stays portable across Node and Workers hosting.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={profile.avatar_url} alt="" width={96} height={96} />
      ) : (
        initials(name)
      )}
    </span>
  )
}
