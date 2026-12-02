import './globals.css'
import type { Metadata, Viewport } from 'next'
import AppNav from '@/components/AppNav'

export const metadata: Metadata = {
  title: 'Number Slide',
  description: 'Online number slide game',
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Applies a saved theme before the first paint so dark-mode players
            never see a white flash. Falls through silently if storage is
            blocked. */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "(function(){try{var t=localStorage.getItem('theme');if(t==='dark'||t==='light'){document.documentElement.dataset.theme=t;}}catch(e){}})();",
          }}
        />
      </head>
      <body suppressHydrationWarning>
        {children}
        <AppNav />
      </body>
    </html>
  )
}
