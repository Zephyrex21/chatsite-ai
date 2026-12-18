export default function robots() {
  return {
    rules: { userAgent: '*', allow: '/', disallow: ['/api/', '/admin/'] },
    sitemap: 'https://chatsite-ai-indol.vercel.app/sitemap.xml',
  };
}
