import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  // Keep the app on standard Next.js APIs so it can be deployed to any Node
  // host or to Cloudflare Workers via an adapter (e.g. OpenNext) without
  // provider-specific code.
  reactStrictMode: true,
}

export default nextConfig
