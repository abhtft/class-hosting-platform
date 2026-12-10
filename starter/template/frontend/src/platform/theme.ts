import { useCallback, useEffect, useState } from 'react'

/** Light, dark, or follow the device. The choice is kept in this browser (and in the profile when the app has sign-in and settings). */
export type Theme = 'light' | 'dark' | 'system'
const KEY = 'app-theme'
const listeners = new Set<(theme: Theme) => void>()

export function readTheme(): Theme {
  try {
    const value = window.localStorage.getItem(KEY)
    return value === 'light' || value === 'dark' ? value : 'system'
  } catch {
    return 'system'
  }
}

export function applyTheme(theme: Theme) {
  const root = document.documentElement
  if (theme === 'system') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', theme)
}

export function saveTheme(theme: Theme) {
  try {
    if (theme === 'system') window.localStorage.removeItem(KEY)
    else window.localStorage.setItem(KEY, theme)
  } catch {
    // storage may be blocked (private mode): the choice then lasts until the page closes
  }
  applyTheme(theme)
  listeners.forEach((listener) => listener(theme))
}

// Applied as soon as this file loads, before the first paint of the app, so a visitor who chose dark does not see a white flash.
if (typeof window !== 'undefined') applyTheme(readTheme())

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(readTheme)
  useEffect(() => {
    listeners.add(setTheme)
    return () => {
      listeners.delete(setTheme)
    }
  }, [])
  const choose = useCallback((next: Theme) => saveTheme(next), [])
  return { theme, setTheme: choose }
}
