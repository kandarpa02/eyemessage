import type { Metadata, Viewport } from 'next'

import { NotificationManager } from '@/components/notifications/NotificationManager'
import { getSessionUser } from '@/lib/auth'
import { getMySettings } from '@/lib/data/settings'

import './globals.css'

export const metadata: Metadata = {
  title: 'eyemessage',
  description: 'Private, minimal messaging.',
}

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f5f5f7' },
    { media: '(prefers-color-scheme: dark)', color: '#0b0b0d' },
  ],
}

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  // Fetched once and shared by the theme and the notification manager.
  const user = await getSessionUser()
  const settings = user ? await getMySettings() : null

  const theme =
    settings?.theme === 'light' || settings?.theme === 'dark'
      ? settings.theme
      : 'system'

  return (
    <html lang="en" data-theme={theme}>
      <body>
        {children}

        {user ? (
          <NotificationManager
            userId={user.id}
            notificationsEnabled={settings?.notifications_enabled ?? true}
            notificationSound={settings?.notification_sound ?? true}
          />
        ) : null}
      </body>
    </html>
  )
}
