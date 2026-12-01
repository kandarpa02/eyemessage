'use client'

import { useEffect, useRef } from 'react'
import { usePathname } from 'next/navigation'

import { playNotificationSound, unlockAudio } from '@/lib/notifications/sound'
import { createClient } from '@/lib/supabase/client'

type IncomingMessage = {
  id: string
  conversation_id: string
  sender_id: string
  content: string | null
  message_type: 'text' | 'image' | 'file' | 'system'
}

/**
 * App-wide new-message notifications.
 *
 * One unfiltered realtime subscription; Postgres RLS limits the stream to the
 * caller's conversations. The currently open, visible conversation is skipped
 * so reading a chat does not buzz for every message in it.
 *
 * Notifications only work while a tab is open (background tabs included). Push
 * delivery with the app fully closed would need a service worker + Web Push.
 */
export function NotificationManager({
  userId,
  notificationsEnabled,
  notificationSound,
}: {
  userId: string
  notificationsEnabled: boolean
  notificationSound: boolean
}) {
  const pathname = usePathname()
  const pathnameRef = useRef(pathname)
  pathnameRef.current = pathname

  const senderNames = useRef(new Map<string, string>())

  // Autoplay policy: the AudioContext stays suspended until a gesture.
  useEffect(() => {
    const unlock = () => unlockAudio()
    window.addEventListener('pointerdown', unlock, { once: true, passive: true })
    window.addEventListener('keydown', unlock, { once: true })

    return () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
    }
  }, [])

  useEffect(() => {
    if (!notificationsEnabled && !notificationSound) return

    const supabase = createClient()
    let cancelled = false

    async function showSystemNotification(message: IncomingMessage) {
      let name = senderNames.current.get(message.sender_id)

      if (!name) {
        const { data } = await supabase
          .from('profiles')
          .select('display_name')
          .eq('id', message.sender_id)
          .maybeSingle()

        name = data?.display_name ?? 'New message'
        senderNames.current.set(message.sender_id, name)
      }

      if (cancelled) return

      const body = message.content
        ? message.content.length > 120
          ? `${message.content.slice(0, 117)}…`
          : message.content
        : 'New message'

      try {
        const notification = new Notification(name, {
          body,
          tag: `message-${message.id}`,
        })

        notification.onclick = () => {
          window.focus()
          window.location.assign(`/c/${message.conversation_id}`)
          notification.close()
        }
      } catch {
        // Some mobile browsers expose Notification but cannot construct it.
      }
    }

    const channel = supabase
      .channel('notifications:messages')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages' },
        (payload) => {
          const message = payload.new as IncomingMessage
          if (cancelled || message.sender_id === userId) return

          const focusedOnChat =
            document.visibilityState === 'visible' &&
            pathnameRef.current === `/c/${message.conversation_id}`

          if (focusedOnChat) return

          if (notificationSound) void playNotificationSound()

          if (
            notificationsEnabled &&
            typeof Notification !== 'undefined' &&
            Notification.permission === 'granted'
          ) {
            void showSystemNotification(message)
          }
        },
      )
      .subscribe()

    return () => {
      cancelled = true
      void supabase.removeChannel(channel)
    }
  }, [userId, notificationsEnabled, notificationSound])

  return null
}
