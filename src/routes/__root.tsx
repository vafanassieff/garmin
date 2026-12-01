import {
  createRootRoute,
  HeadContent,
  Link,
  Outlet,
  Scripts,
  useRouterState,
} from '@tanstack/react-router'

import { inMore, MORE, type Page, PAGES, TABS } from '#src/components/nav.ts'

import css from '../styles.css?url'

// The browser's and the home screen's colour: the sheet's --page (src/styles.test.ts holds them
// equal, the manifest's too)
const THEME = '#f5f5f3'

// The document shell: the nav (but on the login and first-password pages) and the pages. Added to
// a phone's home screen it opens standalone as Jarvis (public/manifest.webmanifest), with no
// service worker: health data is never cached offline.
export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
      { name: 'robots', content: 'noindex' },
      { name: 'theme-color', content: THEME },
      { name: 'mobile-web-app-capable', content: 'yes' },
      { name: 'apple-mobile-web-app-capable', content: 'yes' },
      { name: 'apple-mobile-web-app-status-bar-style', content: 'default' },
      { name: 'apple-mobile-web-app-title', content: 'Jarvis' },
      { title: 'Jarvis' },
    ],
    links: [
      // The two typefaces (styles.css's @font-face), fetched with the sheet rather than after it
      ...['/fonts/archivo.woff2', '/fonts/newsreader.woff2'].map((href) => ({
        rel: 'preload',
        href,
        as: 'font',
        type: 'font/woff2',
        crossOrigin: 'anonymous' as const,
      })),
      { rel: 'stylesheet', href: css },
      { rel: 'manifest', href: '/manifest.webmanifest' },
      { rel: 'icon', href: '/icon.svg', type: 'image/svg+xml' },
      { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
    ],
  }),
  shellComponent: ({ children }) => (
    <html lang="fr">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  ),
  component: Layout,
})

function Layout() {
  const path = useRouterState({ select: (state) => state.location.pathname })
  if (path === '/login' || path === '/setup') return <Outlet />
  return (
    <div className="shell">
      <header className="top">
        <Link to="/" className="brand">
          Garmin
        </Link>
        <nav>
          {PAGES.map((page) => (
            <PageLink key={page.to} page={page} />
          ))}
        </nav>
        <LogoutForm />
      </header>
      <Outlet />
      <TabBar path={path} />
    </div>
  )
}

// Phones: the first pages as tabs, the rest in the Plus sheet (a popover: light dismiss, Esc),
// closed by any link in it, the current page's included
function TabBar({ path }: { readonly path: string }) {
  return (
    <>
      <nav className="tabs" aria-label="Navigation">
        {TABS.map((page) => (
          <PageLink key={page.to} page={page} />
        ))}
        <button
          type="button"
          popoverTarget="more"
          data-status={inMore(path) ? 'active' : undefined}
        >
          Plus
        </button>
      </nav>
      <nav
        id="more"
        popover="auto"
        className="sheet"
        aria-label="Plus de pages"
        onClick={(event) => {
          if (event.target instanceof Element && event.target.closest('a') !== null) {
            event.currentTarget.hidePopover()
          }
        }}
      >
        {MORE.map((page) => (
          <PageLink key={page.to} page={page} />
        ))}
        <LogoutForm />
      </nav>
    </>
  )
}

function PageLink({ page }: { readonly page: Page }) {
  return (
    <Link to={page.to} activeOptions={{ exact: page.exact }}>
      {page.label}
    </Link>
  )
}

function LogoutForm() {
  return (
    <form method="post" action="/auth/logout">
      <button type="submit">Déconnexion</button>
    </form>
  )
}
