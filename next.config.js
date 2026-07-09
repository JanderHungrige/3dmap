/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  images: {
    domains: ['api.mapbox.com'],
  },
}

module.exports = nextConfig

