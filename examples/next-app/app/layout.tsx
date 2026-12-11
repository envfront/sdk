import type { ReactNode } from 'react'

export const metadata = { title: 'envfront next example' }

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: 'system-ui', maxWidth: 760, margin: '2rem auto', lineHeight: 1.5 }}>{children}</body>
    </html>
  )
}
