import { createRootRoute, HeadContent, Outlet, Scripts } from '@tanstack/react-router'
import style from '../app.css?url'
export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
      { name: 'theme-color', content: '#123d35' },
      { title: 'Gather · Church management' },
    ],
    links: [
      { rel: 'stylesheet', href: style },
      { rel: 'icon', href: '/gather.svg' },
      { rel: 'manifest', href: '/manifest.webmanifest' },
    ],
  }),
  component: () => (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        <Outlet />
        <Scripts />
      </body>
    </html>
  ),
})
