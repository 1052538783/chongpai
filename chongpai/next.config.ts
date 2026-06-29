import type { NextConfig } from 'next';

const APIYI_BASE_URL = 'https://api.apiyi.com';
const BANANA_ROUTER_BASE_URL = 'https://api.bananarouter.com';
const DASHSCOPE_BASE_URL = 'https://dashscope.aliyuncs.com';
const MTUO_BASE_URL = process.env.MTUO_BASE_URL || 'https://api.mtuo.ai';

const nextConfig: NextConfig = {
  allowedDevOrigins: [
    'localhost',
    '127.0.0.1',
    '*.local',
    '192.168.*.*',
    '10.*.*.*',
    '172.*.*.*',
  ],
  async rewrites() {
    return [
      { source: '/api/apiyi/:path*', destination: `${APIYI_BASE_URL}/:path*` },
      { source: '/api/bananarouter/:path*', destination: `${BANANA_ROUTER_BASE_URL}/:path*` },
      { source: '/api/dashscope/:path*', destination: `${DASHSCOPE_BASE_URL}/:path*` },
      { source: '/api/mtuo/:path*', destination: `${MTUO_BASE_URL}/:path*` },
    ];
  },
};

export default nextConfig;