import type { Metadata } from 'next';
import { AuthProvider } from '@/components/AuthContext';
import { PopupProvider } from '@/components/PopupContext';
import { ThemeProvider } from '@/components/ThemeContext';
import './globals.css';

export const metadata: Metadata = {
  title: 'Spendora — Manage · Track · Grow',
  description:
    'Record income and expenses, track budgets, and analyse spending trends securely with Spendora.',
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
