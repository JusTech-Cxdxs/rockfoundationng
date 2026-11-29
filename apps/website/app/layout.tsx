import { websiteBaseUrl } from '@/lib/site-urls';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { Roboto } from 'next/font/google';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SiteChrome } from '@/components/SiteChrome';
import { EnyoChat } from '@/components/enyo/EnyoChat';
import { ThemeProvider } from '@/lib/theme';
import { siteConfig } from '@/lib/site-config';
import { themeInitScript } from '@/lib/theme-init-script';
import './globals.css';

// Roboto, the font of the workshop's website; exposed as --font-roboto for globals.css.
const roboto = Roboto({ subsets: ['latin'], weight: ['400', '500', '700'], display: 'swap', variable: '--font-roboto' });

export const metadata: Metadata = {
  title: {
    default: siteConfig.tagline ? `${siteConfig.organisationName} | ${siteConfig.tagline}` : siteConfig.organisationName,
    template: `%s | ${siteConfig.companyShortName}`,
  },
  description: siteConfig.description || undefined,
  metadataBase: websiteBaseUrl() ? new URL(websiteBaseUrl()) : undefined,
  openGraph: {
    title: siteConfig.companyShortName,
    description: siteConfig.description || siteConfig.tagline || undefined,
    siteName: siteConfig.companyShortName,
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: siteConfig.companyShortName,
    description: siteConfig.description || siteConfig.tagline || undefined,
  },
  // Resized from the workshop's emblem (public/brand/emblem.png).
  icons: {
    icon: [{ url: '/icons/favicon-32.png', sizes: '32x32', type: 'image/png' }, { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }],
    shortcut: '/icons/favicon-32.png',
    apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180' }],
  },
  // Added to an iPhone's home screen, the customer portal opens full screen.
  appleWebApp: { capable: true, title: siteConfig.organisationName, statusBarStyle: 'default' },
};

export const viewport: Viewport = {
  // The site has its own light and dark themes. Saying so in the page head
  // stops phone browsers (Samsung Internet, Chrome's dark theme for web pages)
  // from repainting it themselves, which can leave light text on a light card.
  colorScheme: 'light dark',
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#3e4095' },
    { media: '(prefers-color-scheme: dark)', color: '#24265c' },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-NG" className={roboto.variable}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body>
        <ThemeProvider>
          <SiteChrome><Header /></SiteChrome>
          {children}
          <SiteChrome><Footer /></SiteChrome>
          {/* Enyo for visitors on the support and legal pages: answers and a call back (the customer portal has its own, in PortalShell). */}
          <SiteChrome><EnyoChat variant="public" /></SiteChrome>
          {/* Anonymous page views and time on page for IT's website report. */}
        </ThemeProvider>
      </body>
    </html>
  );
}
