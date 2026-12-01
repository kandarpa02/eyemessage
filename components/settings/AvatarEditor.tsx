'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'

import type { Profile } from '@/lib/data/profiles'
import { AVATAR_BUCKET } from '@/lib/env'
import { createClient } from '@/lib/supabase/client'
import { describeError } from '@/lib/validation'

const AVATAR_SIZE = 512
const MAX_SOURCE_BYTES = 12 * 1024 * 1024

async function toSquareAvatar(file: File): Promise<{ blob: Blob; extension: string }> {
  const bitmap = await createImageBitmap(file)

  try {
    const edge = Math.min(bitmap.width, bitmap.height)
    const sx = Math.round((bitmap.width - edge) / 2)
    const sy = Math.round((bitmap.height - edge) / 2)

    const canvas = document.createElement('canvas')
    canvas.width = AVATAR_SIZE
    canvas.height = AVATAR_SIZE

    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas is not available in this browser.')

    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, sx, sy, edge, edge, 0, 0, AVATAR_SIZE, AVATAR_SIZE)

    const webp = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/webp', 0.85),
    )

    if (webp && webp.type === 'image/webp') {
      return { blob: webp, extension: 'webp' }
    }

    const jpeg = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.85),
    )
    if (!jpeg) throw new Error('Could not encode the image.')

    return { blob: jpeg, extension: 'jpg' }
  } finally {
    bitmap.close()
  }
}

function storagePathFromPublicUrl(url: string): string | null {
  const marker = `/object/public/${AVATAR_BUCKET}/`
  const index = url.indexOf(marker)
  if (index === -1) return null

  return decodeURIComponent(url.slice(index + marker.length))
}

export function AvatarEditor({
  profile,
  userId,
}: {
  profile: Profile
  userId: string
}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)

  async function handleFile(file: File | undefined) {
    if (!file || busy) return

    if (!file.type.startsWith('image/')) {
      setError('Choose a JPEG, PNG or WebP image.')
      return
    }
    if (file.size > MAX_SOURCE_BYTES) {
      setError('Image is too large. Choose one under 12 MB.')
      return
    }

    setBusy(true)
    setError(null)
    setStatus(null)

    try {
      const { blob, extension } = await toSquareAvatar(file)

      if (blob.size > 2 * 1024 * 1024) {
        throw new Error('Compressed image is still over 2 MB. Try a smaller image.')
      }

      const supabase = createClient()
      const path = `${userId}/avatar-${Date.now()}.${extension}`

      const { error: uploadError } = await supabase.storage
        .from(AVATAR_BUCKET)
        .upload(path, blob, {
          contentType: blob.type,
          upsert: false,
          cacheControl: '31536000',
        })

      if (uploadError) throw uploadError

      const { data: publicUrlData } = supabase.storage
        .from(AVATAR_BUCKET)
        .getPublicUrl(path)

      const { error: profileError } = await supabase
        .from('profiles')
        .update({
          avatar_url: publicUrlData.publicUrl,
          updated_at: new Date().toISOString(),
        })
        .eq('id', userId)

      if (profileError) throw profileError

      const previousPath = profile.avatar_url
        ? storagePathFromPublicUrl(profile.avatar_url)
        : null

      if (previousPath && previousPath !== path) {
        // Best effort: removing the old file must not fail the update.
        await supabase.storage.from(AVATAR_BUCKET).remove([previousPath])
      }

      setStatus('Profile picture updated.')
      router.refresh()
    } catch (caught) {
      setError(
        describeError(caught as { message: string }) ??
          'Could not upload the image.',
      )
    } finally {
      setBusy(false)
    }
  }

  async function removeAvatar() {
    if (busy) return

    setBusy(true)
    setError(null)
    setStatus(null)

    try {
      const supabase = createClient()

      const { error: profileError } = await supabase
        .from('profiles')
        .update({ avatar_url: null, updated_at: new Date().toISOString() })
        .eq('id', userId)

      if (profileError) throw profileError

      const previousPath = profile.avatar_url
        ? storagePathFromPublicUrl(profile.avatar_url)
        : null

      if (previousPath) {
        await supabase.storage.from(AVATAR_BUCKET).remove([previousPath])
      }

      setStatus('Profile picture removed.')
      router.refresh()
    } catch (caught) {
      setError(
        describeError(caught as { message: string }) ??
          'Could not remove the image.',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="row" style={{ alignItems: 'flex-start', gap: 18 }}>
      <span className="avatar avatar-lg" aria-hidden>
        {profile.avatar_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={profile.avatar_url} alt="" width={96} height={96} />
        ) : (
          profile.display_name.slice(0, 1).toUpperCase()
        )}
      </span>

      <div className="stack" style={{ gap: 8 }}>
        <div className="row">
          <label className={busy ? 'btn' : 'btn btn-primary'} style={{ cursor: 'pointer' }}>
            {busy ? 'Working…' : 'Change picture'}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              disabled={busy}
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                void handleFile(file)
              }}
            />
          </label>

          {profile.avatar_url ? (
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => void removeAvatar()}
              disabled={busy}
            >
              Remove
            </button>
          ) : null}
        </div>

        <p className="muted tiny">
          Cropped to a square, resized to 512×512 and compressed before upload.
        </p>

        {status ? <p className="success">{status}</p> : null}
        {error ? <p className="error">{error}</p> : null}
      </div>
    </div>
  )
}
