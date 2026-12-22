import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // .next/standalone/apps/web/server.js runs without node_modules: infra/docker/web.Dockerfile ships it.
  output: 'standalone',
  // Workspace packages ship TypeScript source (no build step between packages).
  transpilePackages: ['@boramarca/shared'],
};

export default nextConfig;
