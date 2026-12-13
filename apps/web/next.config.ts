import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  output: process.env.NEXT_PUBLIC_LIVE_LEDGER === '1' ? 'export' : undefined,
  transpilePackages: ['@club-treasury/shared'],
};

export default nextConfig;
