import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'NexaMind',
  description: 'A retrieval-first knowledge workspace with research, analysis, and validation agents.',
};

export default function RootLayout({children}: Readonly<{children: React.ReactNode}>) {
  return <html lang="en"><body>{children}</body></html>;
}
