import { describe, expect, it } from 'vitest'

import { inMore, MORE, TABS } from './nav.ts'

describe('the phone navigation', () => {
  it('marks Plus on the sheet’s pages and under them', () => {
    expect(inMore('/races')).toBe(true)
    expect(inMore('/races/marathon-de-paris-2027')).toBe(true)
    expect(inMore('/password')).toBe(true)
  })

  it('leaves Plus off on the tabs’ pages and on look-alike paths', () => {
    expect(inMore('/')).toBe(false)
    expect(inMore('/activities/25161183480')).toBe(false)
    expect(inMore('/sleep')).toBe(false)
    expect(inMore('/racesx')).toBe(false)
  })

  it('splits the pages between the tabs and the sheet', () => {
    expect(TABS.map((page) => page.to)).toEqual(['/', '/activities', '/runs', '/sleep'])
    expect(MORE[0]?.to).toBe('/races')
  })
})
