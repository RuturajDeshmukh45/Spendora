import type { Metadata } from 'next';
import { AuthProvider } from '@/components/AuthContext';
import { PopupProvider } from '@/components/PopupContext';
import { ThemeProvider } from '@/components/ThemeContext';
import './globals.css';

export const metadata: Metadata = {
  metadataBase: new URL(process.env.FRONTEND_URL || 'https://spendora-roan.vercel.app'),
  title: 'Spendora — Manage · Track · Grow',
  description:
    'Record income and expenses, track budgets, and analyse spending trends securely with Spendora.',
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: 'any' },
      { url: '/icon.png', type: 'image/png', sizes: '512x512' },
      { url: '/spendora-avatar.webp', type: 'image/webp' },
    ],
    apple: [{ url: '/apple-icon.png', sizes: '180x180', type: 'image/png' }],
    shortcut: ['/favicon.ico'],
  },
  openGraph: {
    title: 'Spendora — Manage · Track · Grow',
    description:
      'Record income and expenses, track budgets, and analyse spending trends securely with Spendora.',
    images: ['/icon.png'],
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <body>
        <a href="#main-content" className="skip-link">
          Skip to main content
        </a>
        <ThemeProvider>
          <PopupProvider>
            <AuthProvider>{children}</AuthProvider>
          </PopupProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
