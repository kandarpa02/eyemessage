import type { Metadata, Viewport } from 'next'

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

async function resolveTheme(): Promise<'light' | 'dark' | 'system'> {
  const user = await getSessionUser()
  if (!user) return 'system'

  const settings = await getMySettings()
  if (settings?.theme === 'light' || settings?.theme === 'dark') {
    return settings.theme
  }

  return 'system'
}

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const theme = await resolveTheme()

  return (
    <html lang="en" data-theme={theme}>
      <body>{children}</body>
    </html>
  )
}
