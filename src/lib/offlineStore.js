export function offlineStorageKey(type, userId, projectId = '', branchId = '') {
  return ['tajiri-offline-v1', type, userId, projectId, branchId].map(value => encodeURIComponent(value)).join(':')
}

export function readOfflineValue(key, fallback) {
  const raw = localStorage.getItem(key)
  if (raw === null) return fallback
  try {
    return JSON.parse(raw)
  } catch {
    throw new Error(`Saved offline data is unreadable (${key})`)
  }
}

export function writeOfflineValue(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch (error) {
    throw new Error(`Could not save offline data: ${error instanceof Error ? error.message : 'browser storage is unavailable'}`)
  }
}

export function isNetworkError(error) {
  return !navigator.onLine
    || error instanceof TypeError
    || /failed to fetch|network|timeout|load failed/i.test(error?.message || '')
}
