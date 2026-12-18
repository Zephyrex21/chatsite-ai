// Existing saved keys stay available until changed or cleared. New keys default to the tab.
export function readKey(name: string) {
  if (typeof window === 'undefined') return null;
  try {
    return (sessionStorage.getItem(name) ?? localStorage.getItem(name))?.trim() || null;
  } catch {
    return null;
  }
}
export function storeKey(name: string, key: string, remember = false) {
  const target = remember ? localStorage : sessionStorage;
  const other = remember ? sessionStorage : localStorage;
  if (key.trim()) target.setItem(name, key.trim());
  else target.removeItem(name);
  other.removeItem(name);
}
