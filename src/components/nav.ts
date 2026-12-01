// The app's pages, in the header's order. On a phone the first ones are the tab bar and the rest
// sit in its Plus sheet (routes/__root.tsx).
export const PAGES = [
  { to: '/', label: 'Stats', exact: true },
  { to: '/activities', label: 'Activités', exact: true },
  { to: '/runs', label: 'Courses', exact: false },
  { to: '/sleep', label: 'Sommeil', exact: false },
  { to: '/races', label: 'Objectifs', exact: false },
  { to: '/body', label: 'Corps', exact: false },
  { to: '/renfo', label: 'Renfo', exact: false },
  { to: '/nutrition', label: 'Nutrition', exact: false },
  { to: '/cafe', label: 'Café', exact: false },
  { to: '/garmin', label: 'Connexion Garmin', exact: false },
  { to: '/access', label: 'Accès MCP', exact: false },
  { to: '/password', label: 'Mot de passe', exact: false },
] as const

export type Page = (typeof PAGES)[number]

export const TABS = PAGES.slice(0, 4)
export const MORE = PAGES.slice(4)

// Whether the path is one of the sheet's pages or under one (/races/paris…): the Plus tab is then
// the active one
export const inMore = (path: string): boolean =>
  MORE.some(({ to }) => path === to || path.startsWith(`${to}/`))
