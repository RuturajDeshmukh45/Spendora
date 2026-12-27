import path from 'node:path';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  ...(process.env.VERCEL ? {} : { output: 'standalone' }),
  outputFileTracingRoot: path.join(import.meta.dirname, '../../'),
  compress: true,
  poweredByHeader: false,
  transpilePackages: ['@spendora/shared'],
  images: {
    formats: ['image/avif', 'image/webp'],
  },
  experimental: {
    webpackBuildWorker: false,
  },
};

export default nextConfig;
