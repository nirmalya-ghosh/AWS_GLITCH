import type { Metadata } from 'next';
import './globals.css';
import './treasury-motion.css';

export const metadata: Metadata = {
  title: 'Club Treasury — Campus Financial Command Center',
  description:
    'Serverless campus club financial ledger, Bedrock AI receipt auditor, Step Functions approval workflow & immutable audit trail.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#070a0f] text-slate-100 antialiased">
        {children}
      </body>
    </html>
  );
}
