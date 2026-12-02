import { Space_Grotesk, IBM_Plex_Sans } from 'next/font/google';
import localFont from 'next/font/local';
import "./globals.css";
import ServiceWorkerRegister from './components/ServiceWorkerRegister';
import VisitorTracker from './components/VisitorTracker';

const spaceGrotesk = Space_Grotesk({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600', '700'],
  variable: '--font-space-grotesk',
});

const ibmPlexSans = IBM_Plex_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-ibm-plex-sans',
});

// Satoshi (Fontshare / ITF Free Font License) — auto-hébergée en local
// (frontend/public/fonts), servie telle quelle en .woff2 : pas de subsetting
// ni conversion (conforme à la licence). Police de la refonte homepage,
// exposée en --font-satoshi. N'affecte pas Space Grotesk / IBM Plex Sans.
const satoshi = localFont({
  src: [
    { path: '../public/fonts/Satoshi-Regular.woff2', weight: '400', style: 'normal' },
    { path: '../public/fonts/Satoshi-Medium.woff2', weight: '500', style: 'normal' },
    { path: '../public/fonts/Satoshi-Bold.woff2', weight: '700', style: 'normal' },
  ],
  variable: '--font-satoshi',
  display: 'swap',
});

export const metadata = {
  title: "OZAMAPAY - Fintech Haiti",
  description: "Financial operating system for Haiti and the diaspora. Fast, secure, and borderless payments.",
  manifest: '/manifest.json',
  themeColor: '#FF7A00',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'OZAMAPAY',
  },
  icons: {
    icon: '/faveiconozamapay.png',
    apple: '/icons/apple-touch-icon.png',
    shortcut: '/faveiconozamapay.png',
  },
  openGraph: {
    title: "OZAMAPAY",
    description: "Financial operating system for Haiti and the diaspora",
    url: "https://ozamapay.com",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning className={`${spaceGrotesk.variable} ${ibmPlexSans.variable} ${satoshi.variable}`}>
      <head>
        <link rel="manifest" href="/manifest.json" />
        <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <meta name="apple-mobile-web-app-title" content="OZAMAPAY" />
        <meta name="theme-color" content="#FF7A00" />
      </head>
      <body className="antialiased font-space-grotesk bg-gradient-to-b from-slate-950 via-slate-900 to-slate-950 text-white">
        {children}
        <ServiceWorkerRegister />
        <VisitorTracker />
      </body>
    </html>
  );
}
