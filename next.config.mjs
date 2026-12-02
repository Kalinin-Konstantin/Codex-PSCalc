/** @type {import('next').NextConfig} */
const nextConfig = {
  typedRoutes: true,
  assetPrefix: process.env.CALCULATOR_TRIAL_ASSET_ORIGIN || undefined
};

export default nextConfig;
