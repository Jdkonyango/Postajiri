import { useEffect, useMemo, useRef, useState } from 'react'
import './App.css'
import heroImage from './assets/hero.png'
import { getSupabaseClient, isSupabaseConfigured } from './lib/supabase'
import {
  completeEmployeePasswordChange,
  createEmployeeAccount,
  deleteEmployeeAccount,
  listEmployeeAccounts,
  updateEmployeeAccount,
} from './lib/employeeAccounts'
import {
  completeSale as completeSaleInCloud,
  listCustomers,
  openRegisterShift,
  processPosReturn,
  saveCustomer,
  createWorkspace,
  deleteBranchProduct,
  ensureInitialWorkspace,
  getSaleById,
  listExpenses,
  listBranchProducts,
  listCatalogProducts,
  listSales,
  listSalesForPeriod,
  listWorkspaces,
  getPlatformAdminStatus,
  getProjectSubscription,
  startProSubscription,
  startMpesaPayment,
  getMpesaPayment,
  removeInventorySubscription,
  saveBranchProduct,
  subscribeToBranchInventory,
  createExpense as createExpenseInStore,
  updateWorkspaceSettings,
} from './lib/posData'
import { isNetworkError, offlineStorageKey, readOfflineValue, writeOfflineValue } from './lib/offlineStore'

const nav = [
  ['sales', '▦', 'Sales'], ['dashboard', '⌁', 'Dashboard'], ['orders', '≡', 'Orders'],
  ['products', '◈', 'Products'], ['inventory', '▥', 'Inventory'], ['customers', '♙', 'Customers'],
  ['finance', 'KSh', 'Finance'], ['employees', '◎', 'Employees'], ['branches', '⌂', 'Branches'], ['reports', '▥', 'Reports'], ['ai', '✦', 'Tajiri AI'], ['help', 'ⓘ', 'Help & About'],
]

const tenderTypes = ['Cash', 'M-Pesa', 'Card', 'Split']
let offlineQueueSyncInFlight = false
const applyQueuedStock = (products, queue) => products.map(product => {
  const pendingQuantity = queue.reduce((quantity, entry) => {
    if (!entry?.sale?.items) return quantity
    return quantity + entry.sale.items.reduce((lineQuantity, item) => (
      !item.custom_item && String(item.product_id) === String(product.id)
        ? lineQuantity + Number(item.quantity || 0)
        : lineQuantity
    ), 0)
  }, 0)
  return pendingQuantity ? { ...product, stock: Math.max(0, Number(product.stock) - pendingQuantity) } : product
})
const themeOptions = [
  ['slate', 'Violet & Indigo'], ['sand', 'Warm Sand'], ['sage', 'Muted Sage'],
  ['emerald', 'Emerald'], ['midnight', 'Midnight'], ['ivory', 'Ivory'],
  ['ocean', 'Ocean'], ['violet', 'Violet'], ['rose', 'Rose'],
  ['amber', 'Amber'], ['graphite', 'Graphite'], ['forest', 'Forest'],
  ['berry', 'Berry'], ['sky', 'Sky'], ['mint', 'Mint'],
]
const sellingModes = [
  { id: 'retail', label: 'Retail & Mini-Mart', profile: 'Standard SKU Cart', setup: 'Ready to use' },
  { id: 'pharmacy', label: 'Pharmacy & Hardware', profile: 'Catalog with stock controls', setup: 'Ready to use' },
  { id: 'restaurant', label: 'Restaurant & Cafe', profile: 'Table / Ticket Cart', setup: 'Kitchen printer setup pending' },
  { id: 'weight', label: 'Weight & Wholesale', profile: 'Kg / L quantity entry', setup: 'Scale integration pending' },
  { id: 'service', label: 'Service & Bookings', profile: 'Service cart', setup: 'Booking calendar setup pending' },
  { id: 'custom', label: 'Custom Cart', profile: 'Ad-hoc item sales', setup: 'Catalog optional' },
]
const defaultPosSettings = {
  hideProductsByDefault: true,
  clearSearchAfterAdd: true,
  autoFocusSearch: true,
  sellingMode: 'retail',
  weightUnit: 'kg',
  showStock: true,
  lowStockAlerts: true,
  lowStockThreshold: 3,
  taxInclusive: false,
  maxDiscountPercent: 100,
  quickDiscounts: [5, 10, 15],
  enabledTenders: ['Cash', 'M-Pesa', 'Card', 'Split'],
}
const normalizePosSettings = value => {
  const saved = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  const sellingMode = sellingModes.some(mode => mode.id === saved.sellingMode) ? saved.sellingMode : defaultPosSettings.sellingMode
  const weightUnit = ['kg', 'L'].includes(saved.weightUnit) ? saved.weightUnit : defaultPosSettings.weightUnit
  const enabledTenders = Array.isArray(saved.enabledTenders) ? saved.enabledTenders.filter(method => tenderTypes.includes(method)) : tenderTypes
  const quickDiscounts = Array.isArray(saved.quickDiscounts) ? saved.quickDiscounts.map(Number).filter(percent => Number.isFinite(percent) && percent >= 1 && percent <= 100).slice(0, 3) : defaultPosSettings.quickDiscounts
  return {
    ...defaultPosSettings,
    ...saved,
    sellingMode,
    weightUnit,
    lowStockThreshold: Number.isFinite(Number(saved.lowStockThreshold)) ? Math.max(0, Number(saved.lowStockThreshold)) : defaultPosSettings.lowStockThreshold,
    maxDiscountPercent: Number.isFinite(Number(saved.maxDiscountPercent)) ? Math.max(0, Math.min(100, Number(saved.maxDiscountPercent))) : defaultPosSettings.maxDiscountPercent,
    quickDiscounts: quickDiscounts.length === 3 ? quickDiscounts : [...defaultPosSettings.quickDiscounts],
    enabledTenders: enabledTenders.length ? enabledTenders : ['Cash'],
    showStock: saved.showStock !== false,
    lowStockAlerts: saved.lowStockAlerts !== false,
    taxInclusive: saved.taxInclusive === true,
  }
}
const money = n => `KSh ${Number(n || 0).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const isInstalledPwa = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true
const getWelcomeGreeting = () => {
  const hour = Number(new Intl.DateTimeFormat('en-KE', {
    timeZone: 'Africa/Nairobi',
    hour: 'numeric',
    hourCycle: 'h23',
  }).format(new Date()))
  if (hour < 12) return 'Habari ya asubuhi'
  if (hour < 18) return 'Habari ya mchana'
  return 'Habari ya jioni'
}

const resetDeviceForNewInstall = async () => {
  try {
    if (isSupabaseConfigured()) {
      await getSupabaseClient().auth.signOut()
    }
  } catch (error) {
    console.error('Could not clear the previous sign-in:', error)
  }

  Array.from({ length: localStorage.length })
    .map((_, index) => localStorage.key(index))
    .filter(key => key && (
      key.startsWith('tajiri-')
      || key.startsWith('tajiri_')
      || key === 'quizPassed'
    ))
    .forEach(key => localStorage.removeItem(key))
  sessionStorage.clear()
  localStorage.setItem('tajiri-clean-install-id', globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`)
}
const nairobiDateKey = value => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(value))
  const dateParts = Object.fromEntries(parts.map(part => [part.type, part.value]))
  return `${dateParts.year}-${dateParts.month}-${dateParts.day}`
}
const currentNairobiMonthStart = () => `${nairobiDateKey(Date.now()).slice(0, 7)}-01`

const sha256 = async value => {
  const bytes = new TextEncoder().encode(value)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('')
}

const normalizeKenyanPhone = value => {
  const digits = String(value || '').replace(/\D/g, '')
  if (/^0[17]\d{8}$/.test(digits)) return `254${digits.slice(1)}`
  if (/^254[17]\d{8}$/.test(digits)) return digits
  return ''
}

const fallbackOnboardingQuestions = [
  {
    q: 'What should you do before completing a customer’s payment?',
    options: ['Confirm the items and total', 'Clear the cart without checking', 'Skip the payment method'],
    answer: 'Confirm the items and total',
  },
  {
    q: 'A customer pays with M-PESA. What should you record?',
    options: ['The payment method and transaction reference when available', 'Cash only', 'No payment details'],
    answer: 'The payment method and transaction reference when available',
  },
  {
    q: 'What is the safest response if you enter the wrong register PIN?',
    options: ['Verify the account password when prompted', 'Keep guessing another user’s PIN', 'Share a coworker’s PIN'],
    answer: 'Verify the account password when prompted',
  },
  {
    q: 'Where can you check products that need restocking?',
    options: ['Inventory', 'Help & About', 'Sign-in screen'],
    answer: 'Inventory',
  },
  {
    q: 'What happens to a sale saved while the device is offline?',
    options: ['It waits on this device to sync when the connection returns', 'It is immediately confirmed by the server', 'It is sent to another branch automatically'],
    answer: 'It waits on this device to sync when the connection returns',
  },
  {
    q: 'What should you do if an offline sale is rejected during sync?',
    options: ['Review it in Orders and retry or resolve it', 'Assume it was accepted', 'Delete the customer account'],
    answer: 'Review it in Orders and retry or resolve it',
  },
  {
    q: 'Which screen helps you resume a parked customer order?',
    options: ['Orders', 'Employees', 'Help & About'],
    answer: 'Orders',
  },
  {
    q: 'Who should record or approve a store operating expense?',
    options: ['An owner or manager with permission', 'Any customer', 'A cashier using another person’s account'],
    answer: 'An owner or manager with permission',
  },
  {
    q: 'What should you do before applying a discount?',
    options: ['Follow your store’s approval rules', 'Use the maximum discount on every sale', 'Change the product cost'],
    answer: 'Follow your store’s approval rules',
  },
  {
    q: 'Where can you review completed sales and business reports?',
    options: ['Dashboard or Reports', 'Browser downloads only', 'The install screen'],
    answer: 'Dashboard or Reports',
  },
]

const RegisterRedirectNotice = ({ registerLabel, message, timedOut, onRetry }) => (
  <div className="register-redirect" role="status" aria-live="polite">
    <span className={`register-redirect-spinner${timedOut ? ' timed-out' : ''}`} aria-hidden="true" />
    <p>{timedOut ? 'Still connecting to Tajiri POS — your local register is almost ready.' : message}</p>
    <small>{registerLabel}</small>
    {timedOut && <button type="button" className="register-redirect-retry" onClick={onRetry}>Retry</button>}
  </div>
)

const randomId = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`
const readStoredValue = (storage, key, fallback) => {
  try {
    const value = storage.getItem(key)
    return value === null ? fallback : JSON.parse(value)
  } catch {
    return fallback
  }
}

const readUserProfiles = () => {
  const saved = readStoredValue(localStorage, 'tajiri-user-profiles', null)
  if (Array.isArray(saved)) return saved
  const legacy = readStoredValue(localStorage, 'tajiri-users', [])
  if (!Array.isArray(legacy)) return []
  const profiles = legacy.map(({ id, name, initials, role, active, pin_hash, password_hash, email, phone }) => ({
    id, name, initials, role, active, pin_hash, password_hash, email, phone,
  }))
  localStorage.setItem('tajiri-user-profiles', JSON.stringify(profiles))
  localStorage.removeItem('tajiri-users')
  return profiles
}

const appSessionFromUser = (user, deviceId = 'POS-01') => {
  const metadata = user.user_metadata || {}
  const appMetadata = user.app_metadata || {}
  const name = metadata.full_name || user.email?.split('@')[0] || 'Operator'
  const initials = metadata.initials || name.split(/\s+/).map(part => part[0]).join('').slice(0, 2).toUpperCase()
  return {
    session_id: user.id,
    user_id: user.id,
    actor: initials,
    name,
    email: user.email || '',
    role: appMetadata.role || metadata.role || 'cashier',
    phone: metadata.phone || appMetadata.phone || '',
    project_id: appMetadata.project_id || '',
    branch_id: appMetadata.branch_id || '',
    must_change_password: appMetadata.must_change_password === true,
    business_name: metadata.business_name || name,
    selling_mode: metadata.selling_mode || 'retail',
    device_id: deviceId,
    started_at: new Date().toISOString(),
    status: 'active',
  }
}

function App() {
  const [view, setView] = useState('sales')
  const [workspaces, setWorkspaces] = useState([])
  const [projectSubscription, setProjectSubscription] = useState({
    plan: 'free',
    status: 'inactive',
    monthly_price: 100,
    expires_at: null,
  })
  const [subscriptionPhone, setSubscriptionPhone] = useState('')
  const [subscriptionLoading, setSubscriptionLoading] = useState(false)
  const [subscriptionMessage, setSubscriptionMessage] = useState('')
  const [catalogProducts, setCatalogProducts] = useState([])
  const [catalogLoading, setCatalogLoading] = useState(false)
  const [customers, setCustomers] = useState([])
  const [activeWorkspace, setActiveWorkspace] = useState(() => {
    const stored = readStoredValue(localStorage, 'tajiri-active-workspace', {})
    return {
      projectId: stored.projectId || 'project-default',
      branchId: stored.branchId || 'branch-nairobi-hq',
    }
  })
  const [workspaceReady, setWorkspaceReady] = useState(false)
  const [products, setProducts] = useState([])
  const [cart, setCart] = useState([])
  const [query, setQuery] = useState('')
  const [searchIndex, setSearchIndex] = useState(0)
  const [heldByBranch, setHeldByBranch] = useState(() => {
    const stored = readStoredValue(localStorage, 'tajiri-held-orders-by-branch', null)
    if (stored && typeof stored === 'object' && !Array.isArray(stored)) return stored
    const legacy = readStoredValue(localStorage, 'tajiri-held-orders', [])
    return Array.isArray(legacy) ? { 'branch-nairobi-hq': legacy } : {}
  })
  const held = Array.isArray(heldByBranch[activeWorkspace.branchId]) ? heldByBranch[activeWorkspace.branchId] : []
  const setHeld = update => setHeldByBranch(current => {
    const previous = Array.isArray(current[activeWorkspace.branchId]) ? current[activeWorkspace.branchId] : []
    const next = typeof update === 'function' ? update(previous) : update
    return { ...current, [activeWorkspace.branchId]: next }
  })
  const [sales, setSales] = useState([])
  const [profitLossSales, setProfitLossSales] = useState([])
  const [profitLossSalesLoading, setProfitLossSalesLoading] = useState(false)
  const [profitLossSalesError, setProfitLossSalesError] = useState('')
  const [expenses, setExpenses] = useState([])
  const [expensesLoading, setExpensesLoading] = useState(false)
  const [expenseSaving, setExpenseSaving] = useState(false)
  const [expenseError, setExpenseError] = useState('')
  const [profitLossFrom, setProfitLossFrom] = useState(currentNairobiMonthStart)
  const [profitLossTo, setProfitLossTo] = useState(() => nairobiDateKey(Date.now()))
  const [queuedSales, setQueuedSales] = useState([])
  const [projectSales, setProjectSales] = useState([])
  const [projectSalesLoading, setProjectSalesLoading] = useState(false)
  const [currentOrderNumber, setCurrentOrderNumber] = useState(() => Number(localStorage.getItem('tajiri-next-order-number') || 1048))
  const [savingSale, setSavingSale] = useState(false)
  const [activeShift, setActiveShift] = useState(() => readStoredValue(localStorage, 'tajiri-active-shift', null))
  const [apiOnline, setApiOnline] = useState(false)
  const [currentTime, setCurrentTime] = useState(() => new Date())
  const [discount, setDiscount] = useState(0)
  const [paymentOpen, setPaymentOpen] = useState(false)
  const [payment, setPayment] = useState(() => {
    const stored = readStoredValue(localStorage, `tajiri-pos-settings:${activeWorkspace.branchId}`, readStoredValue(localStorage, 'tajiri-pos-settings', {}))
    const enabled = Array.isArray(stored?.enabledTenders) ? stored.enabledTenders.filter(method => tenderTypes.includes(method)) : tenderTypes
    return enabled.includes('Cash') ? 'Cash' : enabled[0] || 'Cash'
  })
  const [cashReceived, setCashReceived] = useState('')
  const [mpesaPhone, setMpesaPhone] = useState('')
  const [cardReference, setCardReference] = useState('')
  const [splitCash, setSplitCash] = useState('')
  const [splitOther, setSplitOther] = useState('')
  const [splitMethod, setSplitMethod] = useState('M-Pesa')
  const [modal, setModal] = useState(null)
  const [toast, setToast] = useState('')
  const [aiQuestion, setAiQuestion] = useState('')
  const [aiResponse, setAiResponse] = useState('')
  const [dark, setDark] = useState(() => localStorage.getItem('tajiri-dark') === 'true')
  const [themePreference, setThemePreference] = useState(() => {
    const preference = localStorage.getItem('tajiri_theme_pref')
    return preference === 'light' || preference === 'dark' || preference === 'system' ? preference : 'system'
  })
  const [redirectNotice, setRedirectNotice] = useState(null)
  const [redirectTimedOut, setRedirectTimedOut] = useState(false)
  const [showLoginPassword, setShowLoginPassword] = useState(false)
  const [showFallbackPassword, setShowFallbackPassword] = useState(false)
  const [showTemporaryPassword, setShowTemporaryPassword] = useState(false)
  const [theme, setTheme] = useState(() => localStorage.getItem('tajiri-theme') || 'slate')
  const [businessName, setBusinessName] = useState(() => (readStoredValue(localStorage, 'tajiri-store', {}) || {}).name || 'Tajiri Minimart')
  const [posSettingsByBranch, setPosSettingsByBranch] = useState(() => {
    const stored = readStoredValue(localStorage, 'tajiri-pos-settings-by-branch', null)
    if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
      return Object.fromEntries(Object.entries(stored).map(([branchId, settings]) => [branchId, normalizePosSettings(settings)]))
    }
    const legacy = readStoredValue(localStorage, `tajiri-pos-settings:${activeWorkspace.branchId}`, readStoredValue(localStorage, 'tajiri-pos-settings', {}))
    return { [activeWorkspace.branchId]: normalizePosSettings(legacy) }
  })
  const posSettings = normalizePosSettings(posSettingsByBranch[activeWorkspace.branchId])
  const setPosSettings = update => setPosSettingsByBranch(current => {
    const previous = normalizePosSettings(current[activeWorkspace.branchId])
    const next = typeof update === 'function' ? update(previous) : update
    return { ...current, [activeWorkspace.branchId]: normalizePosSettings(next) }
  })
  const showStock = posSettings.showStock
  const setShowStock = value => setPosSettings(current => ({ ...current, showStock: value }))
  const lowStockAlerts = posSettings.lowStockAlerts
  const setLowStockAlerts = value => setPosSettings(current => ({ ...current, lowStockAlerts: value }))
  const [settingsTab, setSettingsTab] = useState('register')
  const [settingsAdminUnlocked, setSettingsAdminUnlocked] = useState(false)
  const [settingsPin, setSettingsPin] = useState('')
  const [settingsError, setSettingsError] = useState('')
  const [workspaceFormType, setWorkspaceFormType] = useState('project')
  const [workspaceError, setWorkspaceError] = useState('')
  const [customer, setCustomer] = useState('Walk-in customer')
  const [employees, setEmployees] = useState([])
  const [employeesLoadedProject, setEmployeesLoadedProject] = useState('')
  const [employeesError, setEmployeesError] = useState('')
  const [employeeSaving, setEmployeeSaving] = useState(false)
  const [passwordChangeError, setPasswordChangeError] = useState('')
  const [authMode, setAuthMode] = useState('login')
  const [signupMode, setSignupMode] = useState('retail')
  const [authReady, setAuthReady] = useState(false)
  const [session, setSession] = useState(null)
  const [quizPassed, setQuizPassed] = useState(() => localStorage.getItem('quizPassed') === 'true')
  const [quizQuestions, setQuizQuestions] = useState([])
  const [quizLoading, setQuizLoading] = useState(() => localStorage.getItem('quizPassed') !== 'true')
  const [quizError, setQuizError] = useState('')
  const [quizLoadAttempt, setQuizLoadAttempt] = useState(0)
  const [quizIndex, setQuizIndex] = useState(0)
  const [quizScore, setQuizScore] = useState(0)
  const [locked, setLocked] = useState(false)
  const [pin, setPin] = useState('')
  const [pinFallbackToPassword, setPinFallbackToPassword] = useState(false)
  const [authError, setAuthError] = useState('')
  const [authMessage, setAuthMessage] = useState('')
  const [pinSetupUser, setPinSetupUser] = useState(null)
  const [pinSetupError, setPinSetupError] = useState('')
  const [users, setUsers] = useState(readUserProfiles)
  const [failedAttempts, setFailedAttempts] = useState(() => Number(localStorage.getItem('tajiri-failed-attempts') || 0))
  const [lockoutUntil, setLockoutUntil] = useState(() => Number(localStorage.getItem('tajiri-lockout-until') || 0))
  const [passwordFallbackAttempts, setPasswordFallbackAttempts] = useState(() => Number(localStorage.getItem('tajiri-password-fallback-attempts') || 0))
  const [passwordFallbackLockoutUntil, setPasswordFallbackLockoutUntil] = useState(() => Number(localStorage.getItem('tajiri-password-fallback-lockout') || 0))
  const [overridePin, setOverridePin] = useState('')
  const [overrideAction, setOverrideAction] = useState(null)
  const [deviceId] = useState(() => localStorage.getItem('tajiri-device-id') || (() => { const id = `POS-${randomId().slice(0,8).toUpperCase()}`; localStorage.setItem('tajiri-device-id', id); return id })())
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState(null)
  const [showInstallPrompt, setShowInstallPrompt] = useState(() => {
    return !isInstalledPwa() && localStorage.getItem('tajiri-install-choice') !== 'installed'
  })
  const [installInstructionsOpen, setInstallInstructionsOpen] = useState(false)
  const [updateCheckStatus, setUpdateCheckStatus] = useState('')
  const [updateCheckError, setUpdateCheckError] = useState('')

  const logEvent = (event, metadata = {}) => {
    const sequence = Number(localStorage.getItem('tajiri-audit-sequence') || 0) + 1
    localStorage.setItem('tajiri-audit-sequence', String(sequence))
    const entry = {
      sequence, event_id: randomId(), timestamp: new Date().toISOString(), event,
      eat_timestamp: new Intl.DateTimeFormat('en-KE', { timeZone: 'Africa/Nairobi', dateStyle: 'medium', timeStyle: 'long' }).format(new Date()),
      user_id: session?.user_id || 'anonymous', actor: session?.actor || 'unknown', initials: session?.actor || 'UNKNOWN',
      register: 'POS-01', device_id: localStorage.getItem('tajiri-device-id') || 'POS-01', branch: 'Nairobi HQ',
      order_id: metadata.order_id || null, status: metadata.status || 'success', ...metadata,
    }
    const queue = JSON.parse(localStorage.getItem('tajiri-audit') || '[]')
    localStorage.setItem('tajiri-audit', JSON.stringify([entry, ...queue].slice(0, 500)))
  }

  const syncPlatformAdminRole = async user => {
    if (!isSupabaseConfigured() || !user?.id) return
    try {
      const isPlatformAdmin = await getPlatformAdminStatus()
      if (isPlatformAdmin) {
        setSession(current => current?.user_id === user.id
          ? { ...current, role: 'platform_admin' }
          : current)
      }
    } catch (error) {
      console.error('Could not verify platform administrator access:', error)
    }
  }

  useEffect(() => {
    let active = true
    let subscription
    const restoreAuth = async () => {
      if (!isSupabaseConfigured()) {
        const stored = readStoredValue(localStorage, 'tajiri-local-session', null)
        if (active) setSession(stored && typeof stored === 'object' ? stored : null)
        if (active) setAuthReady(true)
        return
      }
      try {
        const supabase = getSupabaseClient()
        const authState = supabase.auth.onAuthStateChange((_event, nextSession) => {
          if (!active) return
          if (nextSession?.user) {
            setSession(appSessionFromUser(nextSession.user, deviceId))
            syncPlatformAdminRole(nextSession.user)
          } else {
            setSession(null)
          }
          if (!nextSession?.user) {
            setLocked(false)
            setPin('')
            setPinFallbackToPassword(false)
          }
        })
        subscription = authState.data.subscription
        const { data, error } = await supabase.auth.getSession()
        if (error) throw error
        if (active) {
          const user = data.session?.user
          setSession(user ? appSessionFromUser(user, deviceId) : null)
          if (user) {
            syncPlatformAdminRole(user)
            const profiles = readUserProfiles()
            const hasDevicePin = profiles.some(profile =>
              profile.active !== false
              && Boolean(profile.pin_hash)
              && (profile.id === user.id || profile.email?.toLowerCase() === user.email?.toLowerCase())
            )
            if (hasDevicePin) {
              setLocked(true)
              setPin('')
              setAuthError('Enter your device PIN')
            } else {
              setPinSetupUser(user)
            }
          }
        }
      } catch (error) {
        if (active) setAuthError(error instanceof Error ? error.message : 'Could not connect to Supabase Auth')
      } finally {
        if (active) setAuthReady(true)
      }
    }
    sessionStorage.removeItem('tajiri-session')
    restoreAuth()
    return () => {
      active = false
      subscription?.unsubscribe()
    }
  }, [deviceId])

  const notify = message => { setToast(message); setTimeout(() => setToast(''), 2200) }

  const beginRegisterRedirect = (message, retryAction) => {
    setRedirectTimedOut(false)
    setRedirectNotice({ message, retryAction })
  }

  const retryRegisterRedirect = () => {
    if (!redirectNotice?.retryAction) return
    setRedirectTimedOut(false)
    redirectNotice.retryAction()
  }

  useEffect(() => {
    if (!redirectNotice) return undefined
    const timeout = window.setTimeout(() => setRedirectTimedOut(true), 1500)
    return () => window.clearTimeout(timeout)
  }, [redirectNotice])

  useEffect(() => {
    if (quizPassed || quizQuestions.length) return undefined
    let active = true
    fetch(`${import.meta.env.BASE_URL}questions.json?v=202701011423`, { cache: 'no-store' })
      .then(response => {
        if (!response.ok) throw new Error(`Could not load onboarding questions (${response.status}).`)
        return response.json()
      })
      .then(questions => {
        const valid = Array.isArray(questions)
          && questions.length >= 10
          && questions.every(question => (
            typeof question?.q === 'string'
            && question.q.trim()
            && Array.isArray(question.options)
            && question.options.length >= 2
            && question.options.every(option => typeof option === 'string' && option.trim())
            && typeof question.answer === 'string'
            && question.options.includes(question.answer)
          ))
        if (active) setQuizQuestions(valid ? questions : fallbackOnboardingQuestions)
      })
      .catch(() => {
        if (active) setQuizQuestions(fallbackOnboardingQuestions)
      })
      .finally(() => {
        if (active) setQuizLoading(false)
      })
    return () => { active = false }
  }, [quizPassed, quizQuestions.length, quizLoadAttempt])

  const answerQuizQuestion = answer => {
    const nextScore = quizScore + (answer === quizQuestions[quizIndex].answer ? 1 : 0)
    if (quizIndex + 1 < quizQuestions.length) {
      setQuizScore(nextScore)
      setQuizIndex(quizIndex + 1)
      return
    }
    if (nextScore === quizQuestions.length) {
      localStorage.setItem('quizPassed', 'true')
      setQuizPassed(true)
    } else {
      setQuizIndex(0)
      setQuizScore(0)
    }
  }

  const retryQuiz = () => {
    setQuizIndex(0)
    setQuizScore(0)
  }

  const resetQuiz = () => {
    localStorage.removeItem('quizPassed')
    setQuizPassed(false)
    retryQuiz()
    setView('sales')
  }

  const dismissInstallPrompt = () => {
    setShowInstallPrompt(false)
  }

  const installApp = async () => {
    if (!deferredInstallPrompt) {
      setInstallInstructionsOpen(true)
      return
    }
    try {
      await deferredInstallPrompt.prompt()
      const { outcome } = await deferredInstallPrompt.userChoice
      if (outcome === 'accepted') {
        localStorage.setItem('tajiri-install-choice', 'installed')
        setShowInstallPrompt(false)
      }
      setDeferredInstallPrompt(null)
      setInstallInstructionsOpen(false)
    } catch (error) {
      notify(error instanceof Error ? `Install prompt failed: ${error.message}` : 'Install prompt failed')
    }
  }

  const checkForAppUpdates = async () => {
    if (!('serviceWorker' in navigator)) {
      setUpdateCheckStatus('This browser updates the app when you refresh the page.')
      return
    }
    setUpdateCheckError('')
    setUpdateCheckStatus('Checking for updates…')
    let controllerChangeHandler
    try {
      let registration = await navigator.serviceWorker.getRegistration(import.meta.env.BASE_URL)
      if (!registration) {
        registration = await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, {
          scope: import.meta.env.BASE_URL,
        })
      }
      controllerChangeHandler = () => {
        setUpdateCheckStatus('Update installed. Refreshing…')
        window.location.reload()
      }
      navigator.serviceWorker.addEventListener('controllerchange', controllerChangeHandler, { once: true })
      await registration.update()
      if (registration.waiting) {
        setUpdateCheckStatus('Installing update…')
        registration.waiting.postMessage({ type: 'SKIP_WAITING' })
        return
      }
      if (registration.installing) {
        setUpdateCheckStatus('Update found. Installing in the background…')
        return
      }
      navigator.serviceWorker.removeEventListener('controllerchange', controllerChangeHandler)
      setUpdateCheckStatus('Tajiri POS is up to date.')
    } catch (error) {
      if (controllerChangeHandler) {
        navigator.serviceWorker.removeEventListener('controllerchange', controllerChangeHandler)
      }
      setUpdateCheckStatus('')
      setUpdateCheckError(error instanceof Error ? `Update check failed: ${error.message}` : 'Update check failed')
    }
  }

  const retryQueuedSales = () => {
    try {
      const key = offlineStorageKey('sales-queue', session.user_id, activeWorkspace.projectId, activeWorkspace.branchId)
      const queue = readOfflineValue(key, [])
      if (!Array.isArray(queue)) throw new Error('Saved offline sales queue has an invalid format')
      const retryQueue = queue.map(entry => entry.status === 'needs_review'
        ? { ...entry, status: 'pending', error: undefined }
        : entry)
      writeOfflineValue(key, retryQueue)
      setQueuedSales(retryQueue)
      window.dispatchEvent(new Event('tajiri-retry-offline-sales'))
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Offline sales could not be retried')
    }
  }

  const isIosDevice = /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const installInstructions = isIosDevice
    ? 'In Safari, tap Share, then Add to Home Screen.'
    : 'In Android Chrome, open ⋮ and choose Install app or Add to Home Screen. On desktop, select the install icon in the address bar or choose Install from the browser menu.'

  const openSettings = () => {
    setSettingsTab('register')
    setSettingsAdminUnlocked(isSupabaseConfigured() && String(session?.role).toLowerCase() === 'manager')
    setSettingsPin('')
    setSettingsError('')
    setModal({ type: 'settings' })
  }

  const unlockSettingsAdmin = async event => {
    event.preventDefault()
    if (lockoutUntil > Date.now()) {
      setSettingsError('Too many attempts. Wait before trying again.')
      return
    }
    if (!/^\d{4,6}$/.test(settingsPin)) {
      setSettingsError('Enter a 4–6 digit manager PIN')
      return
    }
    const pinHash = await sha256(settingsPin)
    const manager = users.find(user =>
      user.active && ['owner', 'manager', 'admin'].includes(String(user.role).toLowerCase()) && user.pin_hash === pinHash
    )
    if (!manager) {
      setSettingsPin('')
      recordAuthFailure(setSettingsError)
      return
    }
    setSettingsAdminUnlocked(true)
    setSettingsError('')
    setSettingsPin('')
    setFailedAttempts(0)
    setLockoutUntil(0)
    localStorage.setItem('tajiri-failed-attempts', '0')
    localStorage.setItem('tajiri-lockout-until', '0')
    logEvent('settings.admin_unlocked', { actor: manager.initials || manager.name, status: 'success' })
  }

  const updatePosSetting = (key, value) => setPosSettings(settings => ({ ...settings, [key]: value }))

  const moveTender = (method, direction) => {
    const from = posSettings.enabledTenders.indexOf(method)
    const to = from + direction
    if (from < 0 || to < 0 || to >= posSettings.enabledTenders.length) return
    const next = [...posSettings.enabledTenders]
    ;[next[from], next[to]] = [next[to], next[from]]
    updatePosSetting('enabledTenders', next)
  }

  const toggleTender = method => {
    const enabled = posSettings.enabledTenders.includes(method)
    if (enabled && posSettings.enabledTenders.length === 1) {
      notify('At least one payment method must remain enabled')
      return
    }
    const next = enabled
      ? posSettings.enabledTenders.filter(item => item !== method)
      : [...posSettings.enabledTenders, method]
    if (enabled && payment === method) setPayment(next[0])
    updatePosSetting('enabledTenders', next)
  }

  const startSession = (user) => {
    const next = appSessionFromUser(user, deviceId)
    setWorkspaceReady(false)
    setEmployees([])
    setEmployeesLoadedProject('')
    setEmployeesError('')
    if (!isSupabaseConfigured()) {
      next.role = String(user.role || 'owner').toLowerCase()
      next.name = user.name || user.business_name || next.name
      next.actor = user.initials || next.actor
      next.email = user.email || next.email
      next.phone = normalizeKenyanPhone(user.phone) || ''
      next.business_name = user.business_name || user.name || 'Tajiri POS'
      next.selling_mode = user.selling_mode || next.selling_mode
      localStorage.setItem('tajiri-local-session', JSON.stringify(next))
    }
    const queue = JSON.parse(localStorage.getItem('tajiri-audit') || '[]')
    queue.unshift({ event_id: randomId(), timestamp: new Date().toISOString(), event: locked ? (pinFallbackToPassword ? 'auth.password_reauth' : 'auth.pin_unlock') : 'auth.login', actor: next.actor, role: next.role, register: 'POS-01', status: 'success' })
    localStorage.setItem('tajiri-audit', JSON.stringify(queue.slice(0, 500)))
    setSession(next);
    if (isSupabaseConfigured()) syncPlatformAdminRole(user)
    setLocked(false); setPin(''); setPinFallbackToPassword(false); setAuthError(''); setAuthMessage('')
    setFailedAttempts(0); setLockoutUntil(0)
    localStorage.setItem('tajiri-failed-attempts', '0')
    localStorage.setItem('tajiri-lockout-until', '0')
  }

  const recordAuthFailure = (setError = setAuthError, failureMessage = 'Invalid credentials') => {
    const attempts = failedAttempts + 1
    const lockout = attempts >= 5 ? Date.now() + 60_000 : 0
    setFailedAttempts(lockout ? 0 : attempts)
    setLockoutUntil(lockout)
    localStorage.setItem('tajiri-failed-attempts', String(lockout ? 0 : attempts))
    localStorage.setItem('tajiri-lockout-until', String(lockout))
    setError(lockout ? 'Too many attempts. Register locked for 60 seconds.' : failureMessage)
  }

  const login = async event => {
    event.preventDefault()
    if (lockoutUntil > Date.now()) {
      setAuthError('Too many attempts. Wait before trying again.')
      return
    }
    const data = new FormData(event.currentTarget)
    const email = String(data.get('email')).trim().toLowerCase()
    const password = String(data.get('password'))
    setAuthError('')
    setAuthMessage('')
    if (!isSupabaseConfigured()) {
      const profile = users.find(user => user.active && user.email?.toLowerCase() === email)
      if (!profile) {
        recordAuthFailure()
        return
      }
      if (!profile.password_hash) {
        setAuthError('This local account has no password credentials. Create a new account.')
        return
      }
      const passwordHash = await sha256(password)
      if (profile.password_hash !== passwordHash) {
        recordAuthFailure()
        return
      }
      startSession({
        id: profile.id,
        email: profile.email,
        user_metadata: { full_name: profile.name, initials: profile.initials, role: profile.role, business_name: readStoredValue(localStorage, 'tajiri-store', {}).name || profile.name, selling_mode: posSettings.sellingMode },
      })
      return
    }
    try {
      const { data: result, error } = await getSupabaseClient().auth.signInWithPassword({ email, password })
      if (error) throw error
      if (!result.user) throw new Error('Supabase did not return an authenticated user')
      startSession(result.user)
      const localProfile = readUserProfiles().some(profile =>
        Boolean(profile.pin_hash)
        && (profile.id === result.user.id || profile.email?.toLowerCase() === result.user.email?.toLowerCase())
      )
      if (!localProfile) setPinSetupUser(result.user)
    } catch (error) {
      if (error instanceof Error && /invalid login credentials/i.test(error.message)) recordAuthFailure()
      else setAuthError(error instanceof Error ? error.message : 'Sign in failed')
    }
  }

  const verifyPasswordAfterPinFailure = async event => {
    event.preventDefault()
    const password = String(new FormData(event.currentTarget).get('password') || '')
    if (passwordFallbackLockoutUntil > Date.now()) {
      setAuthError('Too many password attempts. Wait before trying again.')
      return
    }
    const failVerification = () => {
      const attempts = passwordFallbackAttempts + 1
      const lockout = attempts >= 5 ? Date.now() + 60_000 : 0
      const nextAttempts = lockout ? 0 : attempts
      setPasswordFallbackAttempts(nextAttempts)
      setPasswordFallbackLockoutUntil(lockout)
      localStorage.setItem('tajiri-password-fallback-attempts', String(nextAttempts))
      localStorage.setItem('tajiri-password-fallback-lockout', String(lockout))
      setAuthError(lockout
        ? 'Too many password attempts. Register locked for 60 seconds.'
        : 'Incorrect account password. The register remains locked.')
    }
    setAuthError('')
    if (!session?.user_id || !session.email) {
      setAuthError('This account cannot be verified on this device. Sign in again.')
      return
    }
    if (!isSupabaseConfigured()) {
      const profile = users.find(user =>
        user.active && (user.id === session.user_id || user.email?.toLowerCase() === session.email.toLowerCase())
      )
      if (!profile?.password_hash || await sha256(password) !== profile.password_hash) {
        failVerification()
        return
      }
    } else {
      try {
        const { data, error } = await getSupabaseClient().auth.signInWithPassword({
          email: session.email,
          password,
        })
        if (error) throw error
        if (data.user?.id !== session.user_id) {
          const { error: signOutError } = await getSupabaseClient().auth.signOut()
          if (signOutError) throw signOutError
          throw new Error('The verified account does not match this register session')
        }
      } catch (error) {
        if (error instanceof Error && /does not match this register session/i.test(error.message)) {
          setAuthError(error.message)
        } else if (isNetworkError(error)) {
          setAuthError('Password verification needs an internet connection. The register remains locked.')
        } else if (error instanceof Error && /invalid login credentials|invalid credentials/i.test(error.message)) {
          failVerification()
        } else {
          setAuthError(error instanceof Error ? `Password verification failed: ${error.message}` : 'Password verification failed. The register remains locked.')
        }
        return
      }
    }
    setPasswordFallbackAttempts(0)
    setPasswordFallbackLockoutUntil(0)
    localStorage.setItem('tajiri-password-fallback-attempts', '0')
    localStorage.setItem('tajiri-password-fallback-lockout', '0')
    beginRegisterRedirect('Please wait as we direct you to POS-01…', () => {
      setLocked(false)
      setRedirectNotice(null)
    })
    window.setTimeout(() => {
      setLocked(false)
      setPinFallbackToPassword(false)
      setPin('')
      setAuthError('')
      setRedirectNotice(null)
      setRedirectTimedOut(false)
      window.setTimeout(() => document.querySelector('#pos-search')?.focus(), 50)
    }, 900)
    logEvent('auth.password_reauth', { status: 'success' })
  }

  const changeTemporaryPassword = async event => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const password = String(data.get('newPassword') || '')
    if (password.length < 10 || !/[a-z]/i.test(password) || !/\d/.test(password)) {
      setPasswordChangeError('Use at least 10 characters with a letter and a number')
      return
    }

    setPasswordChangeError('')
    try {
      const supabase = getSupabaseClient()
      const { error } = await supabase.auth.updateUser({ password })
      if (error) throw error
      await completeEmployeePasswordChange()
      const { data: userData, error: userError } = await supabase.auth.getUser()
      if (userError) throw userError
      if (!userData.user) throw new Error('Your updated account could not be verified')
      setSession(appSessionFromUser(userData.user, deviceId))
    } catch (error) {
      setPasswordChangeError(error instanceof Error ? error.message : 'Password update failed')
    }
  }

  const signup = async event => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const name = String(data.get('business')).trim()
    const email = String(data.get('email')).trim().toLowerCase()
    const phone = normalizeKenyanPhone(data.get('phone'))
    const password = String(data.get('password'))
    const pinCode = String(data.get('managerPin'))
    if (!phone) { setAuthError('Enter a valid Kenyan phone number starting with 07 or 01'); return }
    if (password.length < 10 || !/[a-z]/i.test(password) || !/\d/.test(password)) { setAuthError('Use at least 10 characters with a letter and a number'); return }
    if (!/^\d{4,6}$/.test(pinCode)) { setAuthError('Manager PIN must be 4–6 digits'); return }
    const pinHash = await sha256(pinCode)
    if (users.some(user => user.pin_hash === pinHash) || ['0000', '000000', '1234', '123456'].includes(pinCode)) {
      setAuthError('Choose a unique PIN that is not a common default')
      return
    }
    setAuthError('')
    setAuthMessage('')
    if (!isSupabaseConfigured()) {
      const passwordHash = await sha256(password)
      const user = { id: randomId(), email, phone, name, initials: name.split(/\s+/).map(part => part[0]).join('').slice(0, 2).toUpperCase(), role: 'owner', active: true, pin_hash: pinHash, password_hash: passwordHash, selling_mode: signupMode }
      const nextUsers = [...users.filter(existing => existing.email?.toLowerCase() !== email), user]
      localStorage.setItem('tajiri-user-profiles', JSON.stringify(nextUsers))
      setUsers(nextUsers)
      localStorage.setItem('tajiri-store', JSON.stringify({ name, currency: 'KSh', vat: 16 }))
      setBusinessName(name)
      startSession(user)
      setAuthMessage('Local account created')
      return
    }
    let authData
    try {
      const initials = name.split(/\s+/).map(part => part[0]).join('').slice(0, 2).toUpperCase()
      const { data, error } = await getSupabaseClient().auth.signUp({
        email,
        password,
        options: {
          data: { full_name: name, initials, role: 'owner', business_name: name, selling_mode: signupMode, phone },
          emailRedirectTo: new URL(import.meta.env.BASE_URL, window.location.origin).toString(),
        },
      })
      if (error) throw error
      if (!data.user) throw new Error('Supabase did not return a new account')
      if (data.user.identities?.length === 0) throw new Error('This account already exists')
      authData = data

      const ownerProfile = {
        id: data.user.id, name, initials, role: 'owner', active: true, email, phone, pin_hash: pinHash,
      }
      const nextUsers = [...users.filter(user => user.id !== ownerProfile.id), ownerProfile]
      localStorage.setItem('tajiri-user-profiles', JSON.stringify(nextUsers))
      setUsers(nextUsers)
      localStorage.setItem('tajiri-store', JSON.stringify({ name, currency: 'KSh', vat: 16 }))
      setBusinessName(name)
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'Account setup failed')
      return
    }
    const queue = JSON.parse(localStorage.getItem('tajiri-audit') || '[]')
    queue.unshift({ event_id: randomId(), timestamp: new Date().toISOString(), event: 'auth.signup', actor: email, role: 'owner', register: 'POS-01', status: 'success' })
    localStorage.setItem('tajiri-audit', JSON.stringify(queue.slice(0, 500)))
    if (authData.session) startSession(authData.user)
    else {
      setAuthMode('login')
      setAuthMessage('Account created. Check your email to confirm it, then sign in.')
    }
  }

  const unlock = async event => {
    event?.preventDefault()
    if (lockoutUntil > Date.now()) {
      setAuthError('Too many attempts. Wait before trying again.')
      return
    }
    if (!/^\d{4,6}$/.test(pin)) {
      recordAuthFailure(setAuthError, 'Enter a valid 4–6 digit PIN. Verify your password to unlock instead.')
      setPin('')
      setPinFallbackToPassword(true)
      return
    }
    const hash = await sha256(pin)
    const user = users.find(u => u.active && (u.id === session?.user_id || u.email?.toLowerCase() === session?.email?.toLowerCase()) && u.pin_hash === hash)
    if (!user) {
      recordAuthFailure(setAuthError, 'PIN not accepted. Verify your account password to continue.')
      setPin('')
      setPinFallbackToPassword(true)
      return
    }
    beginRegisterRedirect('Please wait as we direct you to POS-01…', () => {
      setLocked(false)
      setRedirectNotice(null)
      setRedirectTimedOut(false)
      window.setTimeout(() => document.querySelector('#pos-search')?.focus(), 50)
    })
    window.setTimeout(() => {
      setLocked(false)
      setPin('')
      setPinFallbackToPassword(false)
      setAuthError('')
      setRedirectNotice(null)
      setRedirectTimedOut(false)
      window.setTimeout(() => document.querySelector('#pos-search')?.focus(), 50)
    }, 900)
  }

  const updatePinFromKeypad = key => {
    if (key === 'clear') {
      setPin('')
      setAuthError('')
      return
    }
    if (key === 'backspace') {
      setPin(current => current.slice(0, -1))
      setAuthError('')
      return
    }
    setPin(current => current.length < 6 ? `${current}${key}` : current)
    setAuthError('')
  }

  const finishDevicePinSetup = async event => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const newPin = String(data.get('devicePin') || '')
    const confirmation = String(data.get('confirmDevicePin') || '')
    if (!/^\d{4,6}$/.test(newPin)) {
      setPinSetupError('Choose a 4–6 digit PIN')
      return
    }
    if (newPin !== confirmation) {
      setPinSetupError('PIN entries do not match')
      return
    }
    if (['0000', '000000', '1234', '123456'].includes(newPin)) {
      setPinSetupError('Choose a PIN that is not a common default')
      return
    }
    const pinHash = await sha256(newPin)
    if (users.some(profile => profile.pin_hash === pinHash)) {
      setPinSetupError('Choose a different PIN')
      return
    }
    const metadata = pinSetupUser?.user_metadata || {}
    const name = metadata.full_name || metadata.name || pinSetupUser?.email || 'Tajiri user'
    const profile = {
      id: pinSetupUser.id,
      email: pinSetupUser.email || '',
      name,
      initials: metadata.initials || name.split(/\s+/).map(part => part[0]).join('').slice(0, 2).toUpperCase(),
      role: pinSetupUser.app_metadata?.role || metadata.role || 'cashier',
      active: true,
      pin_hash: pinHash,
    }
    const nextUsers = [...users.filter(user => user.id !== profile.id && user.email?.toLowerCase() !== profile.email.toLowerCase()), profile]
    try {
      localStorage.setItem('tajiri-user-profiles', JSON.stringify(nextUsers))
      setUsers(nextUsers)
      setPinSetupUser(null)
      setPinSetupError('')
    } catch (error) {
      setPinSetupError(error instanceof Error ? `This device could not save the PIN: ${error.message}` : 'This device could not save the PIN')
    }
  }

  const logout = async () => {
    if (cart.length && !window.confirm('Sign out and discard the current sale?')) return
    if (isSupabaseConfigured()) {
      try {
        const { error } = await getSupabaseClient().auth.signOut()
        if (error) throw error
      } catch (error) {
        notify(error instanceof Error ? `Could not sign out: ${error.message}` : 'Could not sign out')
        return
      }
    } else {
      localStorage.removeItem('tajiri-local-session')
    }
    logEvent('auth.logout', { status: 'success' })
    setSession(null)
    setWorkspaceReady(false)
    setEmployees([])
    setEmployeesLoadedProject('')
    setEmployeesError('')
    setLocked(false)
    setPin('')
    setPinFallbackToPassword(false)
    setAuthError('')
    setPinSetupUser(null)
    setPinSetupError('')
    setAuthMode('login')
    setView('sales')
    setCart([])
    setDiscount(0)
    setQuery('')
    setCustomer('Walk-in customer')
    setPaymentOpen(false)
    setCashReceived('')
    setMpesaPhone('')
    setCardReference('')
    setSplitCash('')
    setSplitOther('')
    setModal(null)
  }

  const lockScreen = (message = 'Register locked') => {
    setLocked(true); setPin(''); setAuthError(message)
  }

  useEffect(() => {
    if (!session || locked) return
    let timeout
    const reset = () => { clearTimeout(timeout); timeout = setTimeout(() => lockScreen('Auto-lock: PIN required'), 5 * 60 * 1000) }
    const activity = ['pointerdown', 'keydown', 'touchstart']
    activity.forEach(type => window.addEventListener(type, reset))
    reset()
    return () => { clearTimeout(timeout); activity.forEach(type => window.removeEventListener(type, reset)) }
  }, [session, locked])

  const filtered = useMemo(() => products.filter(p =>
    (!query || `${p.name} ${p.category} ${p.barcode} ${p.sku || ''}`.toLowerCase().includes(query.toLowerCase()))
  ), [products, query])
  const canSellCustomCatalogItem = product => posSettings.sellingMode === 'custom' && product.category === 'Custom items'
  const showCategoryProducts = !query.trim() && !posSettings.hideProductsByDefault

  const activeProject = workspaces.find(project => project.id === activeWorkspace.projectId)
  const activeBranch = activeProject?.branches.find(branch => branch.id === activeWorkspace.branchId)
  const isPlatformAdmin = String(session?.role || '').toLowerCase() === 'platform_admin'
  const isPro = isPlatformAdmin || (
    projectSubscription?.plan === 'pro'
    && projectSubscription?.status === 'active'
    && (!projectSubscription?.expires_at || new Date(projectSubscription.expires_at).getTime() > currentTime.getTime())
  )
  const canManageEmployees = isPro && ['owner', 'admin'].includes(String(session?.role || '').toLowerCase())
  const canManageFinance = ['owner', 'manager', 'admin'].includes(String(session?.role || '').toLowerCase())
  const vatRate = Number(activeBranch?.settings?.vatRate ?? activeProject?.vat_rate ?? 16)
  const activeBusinessName = activeProject?.name || businessName
  const activeSellingMode = sellingModes.find(mode => mode.id === posSettings.sellingMode) || sellingModes[0]
  const subtotal = cart.reduce((sum, item) => sum + item.price * item.qty, 0)
  const discountCap = subtotal * Math.max(0, Math.min(100, Number(posSettings.maxDiscountPercent) || 0)) / 100
  const discountValue = Math.min(discount, subtotal, discountCap)
  const taxable = subtotal - discountValue
  const tax = cart.reduce((sum, item) => {
    const lineGross = item.price * item.qty
    const lineTaxable = subtotal ? lineGross - discountValue * lineGross / subtotal : 0
    const rate = Number(item.taxRate ?? vatRate)
    return sum + lineTaxable * (rate / (posSettings.taxInclusive ? 100 + rate : 100))
  }, 0)
  const total = posSettings.taxInclusive ? taxable : taxable + tax
  const paymentMethods = posSettings.enabledTenders
    .filter(method => tenderTypes.includes(method))
    .filter(method => isPro || (method !== 'M-Pesa' && method !== 'Split'))
  const employeeUserId = session?.user_id
  const employeesLoading = workspaceReady && isSupabaseConfigured() && employeesLoadedProject !== activeWorkspace.projectId

  useEffect(() => {
    localStorage.setItem('tajiri-theme', theme)
  }, [theme])

  useEffect(() => {
    localStorage.setItem('tajiri-held-orders-by-branch', JSON.stringify(heldByBranch))
  }, [heldByBranch])

  useEffect(() => {
    localStorage.setItem('tajiri-next-order-number', String(currentOrderNumber))
  }, [currentOrderNumber])

  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 30_000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    const markOffline = () => setApiOnline(false)
    window.addEventListener('offline', markOffline)
    return () => window.removeEventListener('offline', markOffline)
  }, [])

  useEffect(() => {
    const beforeInstall = event => {
      event.preventDefault()
      setDeferredInstallPrompt(() => event)
    }
    const installed = () => {
      localStorage.setItem('tajiri-install-choice', 'installed')
      setDeferredInstallPrompt(null)
      setShowInstallPrompt(false)
      resetDeviceForNewInstall().finally(() => {
        window.location.reload()
      })
    }
    window.addEventListener('beforeinstallprompt', beforeInstall)
    window.addEventListener('appinstalled', installed)
    return () => {
      window.removeEventListener('beforeinstallprompt', beforeInstall)
      window.removeEventListener('appinstalled', installed)
    }
  }, [])

  useEffect(() => {
    localStorage.setItem('tajiri-dark', String(dark))
  }, [dark])

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const applyPreference = () => {
      const resolved = themePreference === 'system'
        ? (media.matches ? 'dark' : 'light')
        : themePreference
      document.documentElement.setAttribute('data-theme', resolved)
      localStorage.setItem('tajiri_theme_pref', themePreference)
      setDark(resolved === 'dark')
    }
    applyPreference()
    media.addEventListener?.('change', applyPreference)
    return () => media.removeEventListener?.('change', applyPreference)
  }, [themePreference])

  useEffect(() => {
    localStorage.setItem('tajiri-pos-settings-by-branch', JSON.stringify(posSettingsByBranch))
  }, [posSettingsByBranch])

  useEffect(() => {
    let active = true
    if (!authReady || !session) {
      return () => { active = false }
    }
    const loadWorkspaces = async () => {
      try {
        let projects = await listWorkspaces()
        if (projects.length === 0) {
          await ensureInitialWorkspace(
            session.business_name || session.name || 'Tajiri POS',
            session.selling_mode || 'retail',
          )
          projects = await listWorkspaces()
        }
        if (!projects.length || !projects.some(project => project.branches.length)) {
          throw new Error('No projects with an active branch were found')
        }
        if (!active) return
        try {
          writeOfflineValue(offlineStorageKey('workspaces', session.user_id), projects)
        } catch (cacheError) {
          notify(cacheError.message)
        }
        const preferred = readStoredValue(localStorage, 'tajiri-active-workspace', {})
        const selectedProject = projects.find(project => project.id === session.project_id)
          || projects.find(project => project.id === preferred.projectId)
          || projects[0]
        const selectedBranch = selectedProject.branches.find(branch => branch.id === session.branch_id)
          || selectedProject.branches.find(branch => branch.id === preferred.branchId)
          || selectedProject.branches[0]
        const selected = { projectId: selectedProject.id, branchId: selectedBranch.id }
        setWorkspaces(projects)
        setPosSettingsByBranch(current => {
          const next = { ...current }
          projects.forEach(project => project.branches.forEach(branch => {
            const stored = current[branch.id] || readStoredValue(localStorage, `tajiri-pos-settings:${branch.id}`, {})
            next[branch.id] = normalizePosSettings({
              ...stored,
              ...(branch.settings?.posSettings || {}),
              taxInclusive: Boolean(project.tax_inclusive),
            })
          }))
          return next
        })
        setActiveWorkspace(selected)
        localStorage.setItem('tajiri-active-workspace', JSON.stringify(selected))
        setWorkspaceReady(true)
        setApiOnline(true)
      } catch (error) {
        if (!active) return
        try {
          const cachedProjects = readOfflineValue(offlineStorageKey('workspaces', session.user_id), null)
          if (Array.isArray(cachedProjects) && cachedProjects.some(project => project.branches?.length)) {
            const preferred = readStoredValue(localStorage, 'tajiri-active-workspace', {})
            const selectedProject = cachedProjects.find(project => project.id === session.project_id)
              || cachedProjects.find(project => project.id === preferred.projectId)
              || cachedProjects[0]
            const selectedBranch = selectedProject.branches.find(branch => branch.id === session.branch_id)
              || selectedProject.branches.find(branch => branch.id === preferred.branchId)
              || selectedProject.branches[0]
            const selected = { projectId: selectedProject.id, branchId: selectedBranch.id }
            setWorkspaces(cachedProjects)
            setPosSettingsByBranch(current => {
              const next = { ...current }
              cachedProjects.forEach(project => project.branches.forEach(branch => {
                next[branch.id] = normalizePosSettings({
                  ...current[branch.id],
                  ...(branch.settings?.posSettings || {}),
                  taxInclusive: Boolean(project.tax_inclusive),
                })
              }))
              return next
            })
            setActiveWorkspace(selected)
            localStorage.setItem('tajiri-active-workspace', JSON.stringify(selected))
            setWorkspaceReady(true)
            setApiOnline(false)
            notify('Offline mode: using saved workspaces')
            return
          }
        } catch (cacheError) {
          notify(cacheError.message)
        }
        setWorkspaceReady(false)
        setApiOnline(false)
        notify(error instanceof Error ? `Supabase workspace unavailable: ${error.message}` : 'Supabase workspace unavailable')
      }
    }
    loadWorkspaces()
    return () => { active = false }
  }, [authReady, session])

  useEffect(() => {
    if (!workspaceReady || !activeWorkspace.projectId) return
    let active = true
    listCustomers(activeWorkspace.projectId)
      .then(data => {
        if (active) setCustomers(data)
      })
      .catch(error => notify(error instanceof Error ? `Customers unavailable: ${error.message}` : 'Customers unavailable'))
    return () => { active = false }
  }, [workspaceReady, activeWorkspace.projectId])

  useEffect(() => {
    if (!workspaceReady || !activeWorkspace.projectId || !isSupabaseConfigured()) return
    let active = true
    getProjectSubscription(activeWorkspace.projectId)
      .then(subscription => {
        if (active && subscription) setProjectSubscription(subscription)
      })
      .catch(error => {
        console.error('Could not load subscription:', error)
      })
    return () => { active = false }
  }, [workspaceReady, activeWorkspace.projectId])

  const payForPro = async event => {
    event.preventDefault()
    setSubscriptionLoading(true)
    setSubscriptionMessage('')
    try {
      const phone = normalizeKenyanPhone(subscriptionPhone)
      if (!phone) throw new Error('Enter a valid Kenyan phone number starting with 07 or 01')
      const result = await startProSubscription(activeWorkspace.projectId, phone)
      setSubscriptionMessage(result.customerMessage || 'Check your phone and enter your M-Pesa PIN.')
      setProjectSubscription(current => ({
        ...current,
        plan: 'pro',
        status: 'pending',
      }))
      let attempts = 0
      const refreshSubscription = window.setInterval(async () => {
        attempts += 1
        try {
          const latest = await getProjectSubscription(activeWorkspace.projectId)
          if (latest) setProjectSubscription(latest)
          if (latest?.status === 'active' || attempts >= 18) {
            window.clearInterval(refreshSubscription)
            if (latest?.status === 'active') setSubscriptionMessage('M-Pesa payment received. Tajiri Pro is now active.')
          }
        } catch (error) {
          console.error('Could not refresh subscription status:', error)
        }
      }, 10_000)
    } catch (error) {
      setSubscriptionMessage(error instanceof Error ? error.message : 'Could not start M-Pesa payment')
    } finally {
      setSubscriptionLoading(false)
    }
  }

  useEffect(() => {
    let active = true
    if (!authReady || !employeeUserId || !workspaceReady || !isSupabaseConfigured()) return () => { active = false }
    const projectId = activeWorkspace.projectId
    listEmployeeAccounts(projectId)
      .then(items => {
        if (active) {
          setEmployees(items)
          setEmployeesLoadedProject(projectId)
        }
      })
      .catch(error => {
        if (active) {
          setEmployeesError(error instanceof Error ? error.message : 'Employee accounts could not be loaded')
          setEmployeesLoadedProject(projectId)
        }
      })
    return () => { active = false }
  }, [authReady, employeeUserId, workspaceReady, activeWorkspace.projectId])

  const switchWorkspace = (projectId, branchId) => {
    if (!isPlatformAdmin && !['owner', 'manager', 'admin'].includes(String(session.role).toLowerCase())) {
      return notify('Ask a manager to switch project or branch')
    }
    if (cart.length) return notify('Hold or clear the current sale before switching branches')
    beginRegisterRedirect('Please wait as we direct you to your workspace…', () => switchWorkspace(projectId, branchId))
    const selected = { projectId, branchId }
    setEmployees([])
    setEmployeesLoadedProject('')
    setEmployeesError('')
    setActiveWorkspace(selected)
    const selectedSettings = normalizePosSettings(posSettingsByBranch[branchId] || workspaces.find(project => project.id === projectId)?.branches.find(branch => branch.id === branchId)?.settings?.posSettings)
    setPayment(current => selectedSettings.enabledTenders.includes(current) ? current : selectedSettings.enabledTenders[0] || 'Cash')
    localStorage.setItem('tajiri-active-workspace', JSON.stringify(selected))
    setProducts([])
    setSales([])
    setDiscount(0)
    setQuery('')
    setSearchIndex(0)
    setPaymentOpen(false)
    setModal(null)
    logEvent('workspace.switched', { project_id: projectId, branch_id: branchId, status: 'success' })
    window.setTimeout(() => {
      setRedirectNotice(null)
      setRedirectTimedOut(false)
      window.setTimeout(() => document.querySelector('#pos-search')?.focus(), 50)
    }, 700)
  }

  const saveWorkspace = async event => {
    event.preventDefault()
    if (!isPro) {
      setWorkspaceError('Projects and branches require Tajiri Pro')
      setSettingsTab('subscription')
      return
    }
    if (!['owner', 'manager', 'admin'].includes(String(session.role).toLowerCase())) {
      setWorkspaceError('Manager access is required to add a project or branch')
      return
    }
    const data = new FormData(event.currentTarget)
    const name = String(data.get('name') || '').trim()
    const body = workspaceFormType === 'project'
      ? {
          type: 'project',
          name,
          branch_name: String(data.get('branchName') || 'Main Branch').trim(),
          station_code: String(data.get('stationCode') || 'POS-01').trim(),
          selling_mode: String(data.get('sellingMode') || 'retail'),
        }
      : {
          type: 'branch',
          project_id: String(data.get('projectId') || ''),
          name,
          station_code: String(data.get('stationCode') || '').trim(),
          selling_mode: String(data.get('sellingMode') || 'retail'),
        }
    try {
      const result = await createWorkspace(body)
      const projects = await listWorkspaces()
      setWorkspaces(projects)
      const selected = { projectId: result.project_id, branchId: result.branch_id }
      setPosSettingsByBranch(current => ({ ...current, [selected.branchId]: normalizePosSettings({ ...current[selected.branchId], sellingMode: body.selling_mode }) }))
      setActiveWorkspace(selected)
      localStorage.setItem('tajiri-active-workspace', JSON.stringify(selected))
      setModal(null)
      setView('sales')
      notify(workspaceFormType === 'project' ? 'Project created' : 'Branch created')
    } catch (error) {
      setWorkspaceError(error instanceof Error ? error.message : 'Unable to create project or branch')
    }
  }

  useEffect(() => {
    if (!workspaceReady || !session) return
    let active = true
    const refreshProducts = async () => {
      try {
        const data = await listBranchProducts(activeWorkspace.projectId, activeWorkspace.branchId)
        if (!active) return
        try {
          writeOfflineValue(offlineStorageKey('products', session.user_id, activeWorkspace.projectId, activeWorkspace.branchId), data)
        } catch (cacheError) {
          notify(cacheError.message)
        }
        const queueKey = offlineStorageKey('sales-queue', session.user_id, activeWorkspace.projectId, activeWorkspace.branchId)
        const queue = readOfflineValue(queueKey, [])
        if (!Array.isArray(queue)) throw new Error('Saved offline sales queue has an invalid format')
        setProducts(applyQueuedStock(data, queue))
        setApiOnline(true)
      } catch (error) {
        if (!active) return
        setApiOnline(false)
        try {
          const cachedProducts = readOfflineValue(offlineStorageKey('products', session.user_id, activeWorkspace.projectId, activeWorkspace.branchId), null)
          if (Array.isArray(cachedProducts)) {
            const queue = readOfflineValue(offlineStorageKey('sales-queue', session.user_id, activeWorkspace.projectId, activeWorkspace.branchId), [])
            if (!Array.isArray(queue)) throw new Error('Saved offline sales queue has an invalid format')
            setProducts(applyQueuedStock(cachedProducts, queue))
            notify('Offline mode: using saved products')
            return
          }
        } catch (cacheError) {
          notify(cacheError.message)
        }
        notify(error instanceof Error ? `Supabase product load failed: ${error.message}` : 'Supabase product load failed')
      }
    }
    const channel = subscribeToBranchInventory(
      activeWorkspace.branchId,
      () => {
        refreshProducts().catch(error => notify(error instanceof Error ? error.message : 'Inventory refresh failed'))
      },
      status => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          notify(`Live inventory sync ${status.toLowerCase().replace('_', ' ')}`)
        }
      },
    )
    refreshProducts()
    return () => {
      active = false
      removeInventorySubscription(channel).catch(error => notify(`Could not close inventory sync: ${error.message}`))
    }
  }, [workspaceReady, session, activeWorkspace.projectId, activeWorkspace.branchId])

  useEffect(() => {
    if (view !== 'branches' || !workspaceReady || !session) return
    let active = true
    const loadCatalog = async () => {
      setCatalogLoading(true)
      try {
        const data = await listCatalogProducts(activeWorkspace.projectId, activeWorkspace.branchId)
        if (active) setCatalogProducts(data)
      } catch (error) {
        if (active) notify(error instanceof Error ? error.message : 'Shared catalog could not be loaded')
      } finally {
        if (active) setCatalogLoading(false)
      }
    }
    loadCatalog()
    return () => { active = false }
  }, [view, workspaceReady, session, activeWorkspace.projectId, activeWorkspace.branchId])

  useEffect(() => {
    if (view !== 'branches' || !workspaceReady || !session || !['owner', 'manager', 'admin'].includes(String(session.role || '').toLowerCase())) return
    let active = true
    const loadProjectSales = async () => {
      setProjectSalesLoading(true)
      try {
        const data = await listSales(activeWorkspace.projectId, activeWorkspace.branchId, true)
        if (active) setProjectSales(data)
      } catch (error) {
        if (active) notify(error instanceof Error ? error.message : 'Project sales summary could not be loaded')
      } finally {
        if (active) setProjectSalesLoading(false)
      }
    }
    loadProjectSales()
    return () => { active = false }
  }, [view, workspaceReady, session, activeWorkspace.projectId, activeWorkspace.branchId])

  useEffect(() => {
    if (!workspaceReady || !session) return
    let active = true
    const loadSales = async () => {
      try {
        const data = await listSales(activeWorkspace.projectId, activeWorkspace.branchId)
        if (!active) return
        try {
          writeOfflineValue(offlineStorageKey('sales', session.user_id, activeWorkspace.projectId, activeWorkspace.branchId), data)
        } catch (cacheError) {
          notify(cacheError.message)
        }
        const queueKey = offlineStorageKey('sales-queue', session.user_id, activeWorkspace.projectId, activeWorkspace.branchId)
        const queue = readOfflineValue(queueKey, [])
        if (!Array.isArray(queue)) throw new Error('Saved offline sales queue has an invalid format')
        setQueuedSales(queue)
        const mergedSales = [...queue.map(entry => ({ ...entry.receipt, status: entry.status })), ...data]
        setSales(mergedSales)
        const nextNumber = mergedSales.reduce((max, sale) => Math.max(max, Number(sale.number) || 0), 1047) + 1
        setCurrentOrderNumber(nextNumber)
        setApiOnline(true)
      } catch (error) {
        if (!active) return
        setApiOnline(false)
        try {
          const cacheKey = offlineStorageKey('sales', session.user_id, activeWorkspace.projectId, activeWorkspace.branchId)
          const queueKey = offlineStorageKey('sales-queue', session.user_id, activeWorkspace.projectId, activeWorkspace.branchId)
          const cachedSales = readOfflineValue(cacheKey, null)
          const queue = readOfflineValue(queueKey, [])
          if (Array.isArray(cachedSales) && Array.isArray(queue)) {
            setQueuedSales(queue)
            setSales([...queue.map(entry => ({ ...entry.receipt, status: entry.status })), ...cachedSales])
            notify('Offline mode: using saved sales and queued receipts')
            return
          }
        } catch (cacheError) {
          notify(cacheError.message)
        }
        notify(error instanceof Error ? `Supabase sales load failed: ${error.message}` : 'Supabase sales load failed')
      }
    }
    loadSales()
    return () => { active = false }
  }, [workspaceReady, session, activeWorkspace.projectId, activeWorkspace.branchId])

  useEffect(() => {
    if (!workspaceReady || !session) return
    let active = true
    if (!canManageFinance) return () => { active = false }
    const loadExpenses = async () => {
      setExpensesLoading(true)
      setExpenseError('')
      try {
        const rows = await listExpenses(
          activeWorkspace.projectId,
          activeWorkspace.branchId,
          profitLossFrom,
          profitLossTo,
        )
        if (active) setExpenses(rows)
      } catch (error) {
        if (!active) return
        setExpenses([])
        setExpenseError(error instanceof Error ? error.message : 'Expenses could not be loaded')
      } finally {
        if (active) setExpensesLoading(false)
      }
    }
    loadExpenses()
    return () => { active = false }
  }, [workspaceReady, session, canManageFinance, activeWorkspace.projectId, activeWorkspace.branchId, profitLossFrom, profitLossTo])

  useEffect(() => {
    if (!workspaceReady || !session || !canManageFinance || !profitLossFrom || !profitLossTo || profitLossFrom > profitLossTo) return
    let active = true
    const loadProfitLossSales = async () => {
      setProfitLossSalesLoading(true)
      setProfitLossSalesError('')
      try {
        const rows = await listSalesForPeriod(
          activeWorkspace.projectId,
          activeWorkspace.branchId,
          profitLossFrom,
          profitLossTo,
        )
        if (active) setProfitLossSales(rows)
      } catch (error) {
        if (!active) return
        setProfitLossSales([])
        setProfitLossSalesError(error instanceof Error ? error.message : 'Sales for this period could not be loaded')
      } finally {
        if (active) setProfitLossSalesLoading(false)
      }
    }
    loadProfitLossSales()
    return () => { active = false }
  }, [workspaceReady, session, canManageFinance, activeWorkspace.projectId, activeWorkspace.branchId, profitLossFrom, profitLossTo])

  useEffect(() => {
    if (!workspaceReady || !session) return
    let active = true
    let retryTimer
    const syncQueue = async () => {
      if (!active || !navigator.onLine) return
      if (offlineQueueSyncInFlight) {
        if (!retryTimer) {
          retryTimer = window.setTimeout(() => {
            retryTimer = null
            syncQueue()
          }, 250)
        }
        return
      }
      offlineQueueSyncInFlight = true
      const queueKey = offlineStorageKey('sales-queue', session.user_id, activeWorkspace.projectId, activeWorkspace.branchId)
      try {
        let queue = readOfflineValue(queueKey, [])
        if (!Array.isArray(queue)) throw new Error('Saved offline sales queue has an invalid format')
        if (!queue.some(entry => entry.status === 'pending')) return
        let remoteSales = await listSales(activeWorkspace.projectId, activeWorkspace.branchId)
        const completedSales = []
        let networkFailure = false
        for (const entry of [...queue]) {
          if (!active || !navigator.onLine) break
          if (entry.status !== 'pending') continue
          let completed = remoteSales.find(sale => sale.id === entry.sale.id)
          if (!completed) {
            try {
              completed = await getSaleById(activeWorkspace.projectId, activeWorkspace.branchId, entry.sale.id)
            } catch (lookupError) {
              if (isNetworkError(lookupError)) {
                networkFailure = true
                setApiOnline(false)
                break
              }
              throw lookupError
            }
          }
          if (!completed) {
            try {
              const result = await completeSaleInCloud(activeWorkspace.projectId, activeWorkspace.branchId, entry.sale)
              completed = {
                ...result,
                customer: entry.sale.customer,
                payment: entry.sale.payment,
                cashier: entry.sale.cashier,
                created_at: result.created_at || entry.receipt.created_at,
              }
            } catch (saleError) {
              if (isNetworkError(saleError)) {
                networkFailure = true
                setApiOnline(false)
                break
              }
              try {
                completed = await getSaleById(activeWorkspace.projectId, activeWorkspace.branchId, entry.sale.id)
                if (!completed) {
                  const queueIndex = queue.findIndex(queued => queued.sale.id === entry.sale.id)
                  queue[queueIndex] = {
                    ...entry,
                    status: 'needs_review',
                    error: saleError instanceof Error ? saleError.message : 'Server rejected this queued sale',
                  }
                  notify(`Offline sale #${entry.receipt.number} needs review: ${queue[queueIndex].error}`)
                }
                if (completed) remoteSales = [completed, ...remoteSales.filter(sale => sale.id !== completed.id)]
              } catch (verifyError) {
                const queueIndex = queue.findIndex(queued => queued.sale.id === entry.sale.id)
                queue[queueIndex] = {
                  ...entry,
                  status: 'needs_review',
                  error: `Could not verify sale status: ${verifyError instanceof Error ? verifyError.message : 'unknown error'}`,
                }
                notify(`Offline sale #${entry.receipt.number} needs review`)
              }
            }
          }
          if (completed) {
            const authoritativeSale = {
              ...completed,
              customer: completed.customer || entry.sale.customer,
              payment: completed.payment || entry.sale.payment,
              cashier: completed.cashier || entry.sale.cashier,
              created_at: completed.created_at || entry.receipt.created_at,
            }
            completedSales.push(authoritativeSale)
            remoteSales = [authoritativeSale, ...remoteSales.filter(sale => sale.id !== authoritativeSale.id)]
            queue = queue.filter(queued => queued.sale.id !== entry.sale.id)
          }
        }
        if (!active) return
        writeOfflineValue(queueKey, queue)
        setQueuedSales(queue)
        setSales([
          ...queue.map(entry => ({ ...entry.receipt, status: entry.status })),
          ...remoteSales.filter(sale => !queue.some(entry => entry.sale.id === sale.id)),
        ])
        try {
          writeOfflineValue(offlineStorageKey('sales', session.user_id, activeWorkspace.projectId, activeWorkspace.branchId), remoteSales)
        } catch (cacheError) {
          notify(cacheError.message)
        }
        if (completedSales.length) {
          const refreshedProducts = await listBranchProducts(activeWorkspace.projectId, activeWorkspace.branchId)
          writeOfflineValue(offlineStorageKey('products', session.user_id, activeWorkspace.projectId, activeWorkspace.branchId), refreshedProducts)
          setProducts(applyQueuedStock(refreshedProducts, queue))
        }
        setApiOnline(!networkFailure && navigator.onLine)
      } catch (error) {
        if (active) setApiOnline(false)
        if (!isNetworkError(error) && active) notify(error instanceof Error ? error.message : 'Offline sales could not sync')
      } finally {
        offlineQueueSyncInFlight = false
      }
    }
    const onNetwork = () => { syncQueue() }
    window.addEventListener('online', onNetwork)
    window.addEventListener('tajiri-retry-offline-sales', onNetwork)
    if (navigator.onLine) syncQueue()
    return () => {
      active = false
      window.clearTimeout(retryTimer)
      window.removeEventListener('online', onNetwork)
      window.removeEventListener('tajiri-retry-offline-sales', onNetwork)
    }
  }, [workspaceReady, session, activeWorkspace.projectId, activeWorkspace.branchId])

  const saveProductToApi = async (product, method = 'PUT') => {
    try {
      await saveBranchProduct(
        activeWorkspace.projectId,
        activeWorkspace.branchId,
        product,
        method === 'POST',
      )
      setApiOnline(true)
    } catch (error) {
      setApiOnline(false)
      throw error
    }
  }

  const linkCatalogProduct = async product => {
    try {
      await saveBranchProduct(activeWorkspace.projectId, activeWorkspace.branchId, { ...product, stock: 0 }, true)
      setProducts(current => [...current, { ...product, stock: 0, linked: true }])
      setCatalogProducts(current => current.map(item => item.id === product.id ? { ...item, linked: true, stock: 0 } : item))
      notify(`${product.name} added to ${activeBranch?.name || 'this branch'} with zero opening stock`)
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not add catalog item to branch')
    }
  }

  const executeManagerAction = async (action, approver) => {
    setOverrideAction(null)
    setOverridePin('')
    setSettingsError('')
    logEvent('catalog.manager_approved', { actor: approver.actor || approver.name, action: action?.type || 'unknown', status: 'success' })
    if (action?.type === 'product') setModal({ type: 'product', product: action.product })
    else if (action?.type === 'stock-adjustment') setModal({ type: 'stock-adjustment' })
    else if (action?.type === 'link-catalog') {
      setModal(null)
      await linkCatalogProduct(action.product)
    } else {
      setModal(null)
    }
  }

  const requestManagerApproval = action => {
    if (isSupabaseConfigured() && String(session?.role).toLowerCase() === 'manager') {
      executeManagerAction(action, session)
      return
    }
    setOverrideAction(action)
    setOverridePin('')
    setSettingsError('')
    setModal({ type: 'manager-approval' })
  }

  const approveManagerAction = async event => {
    event.preventDefault()
    if (lockoutUntil > Date.now()) {
      setSettingsError('Too many attempts. Wait before trying again.')
      return
    }
    if (!/^\d{4,6}$/.test(overridePin)) {
      setSettingsError('Enter a 4–6 digit manager PIN')
      return
    }
    const pinHash = await sha256(overridePin)
    const manager = users.find(user =>
      user.active && ['owner', 'manager', 'admin'].includes(String(user.role).toLowerCase()) && user.pin_hash === pinHash
    )
    if (!manager) {
      setOverridePin('')
      recordAuthFailure(setSettingsError)
      return
    }
    setFailedAttempts(0)
    setLockoutUntil(0)
    localStorage.setItem('tajiri-failed-attempts', '0')
    localStorage.setItem('tajiri-lockout-until', '0')
    await executeManagerAction(overrideAction, manager)
  }

  const addProduct = product => {
    const customCatalogItem = posSettings.sellingMode === 'custom' && product.category === 'Custom items'
    if (product.stock < 1 && !customCatalogItem) return notify('Out of stock')
    if (!cart.length) logEvent('pos.order_opened', { order_id: currentOrderNumber, status: 'active' })
    setCart(prev => {
      const found = prev.find(x => x.id === product.id)
      if (found) {
        if (!customCatalogItem && found.qty >= product.stock) { notify('Stock limit reached'); return prev }
        return prev.map(x => x.id === product.id ? { ...x, qty: x.qty + 1 } : x)
      }
      return [...prev, { ...product, qty: 1, note: '', customItem: customCatalogItem, catalogItem: customCatalogItem, taxRate: product.taxRate ?? vatRate }]
    })
    if (posSettings.autoFocusSearch) setTimeout(() => document.querySelector('#pos-search')?.focus(), 0)
  }

  const addCustomItem = async event => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const name = String(data.get('name') || '').trim()
    const price = Number(data.get('price'))
    const taxRate = Number(data.get('taxRate'))
    if (!name || !Number.isFinite(price) || price <= 0 || !Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) {
      notify('Enter a name, positive price, and valid tax rate')
      return
    }

    let id = `custom-${randomId()}`
    const saveToCatalog = data.get('saveToCatalog') === 'on'
    try {
      if (saveToCatalog) {
        id = `product-${randomId()}`
        await saveBranchProduct(activeWorkspace.projectId, activeWorkspace.branchId, {
          id, name, category: 'Custom items', price, cost: 0, taxRate, stock: 0,
        }, true)
        setProducts(current => [...current, { id, name, category: 'Custom items', price, cost: 0, taxRate, stock: 0, barcode: '', sku: '' }])
      }

      const item = { id, name, category: 'Custom items', price, cost: 0, stock: null, qty: 1, note: '', customItem: true, catalogItem: saveToCatalog, taxRate }
      if (!cart.length) logEvent('pos.order_opened', { order_id: currentOrderNumber, status: 'active' })
      setCart(current => [...current, item])
      setModal(null)
      notify(saveToCatalog ? 'Custom item saved and added' : 'Custom item added')
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Custom item could not be added')
    }
  }

  const holdOrder = () => {
    if (!cart.length) return notify('No active order to hold')
    setHeld(prev => [{ id: randomId(), number: currentOrderNumber, customer, cart, discount, time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }, ...prev])
    setCurrentOrderNumber(number => number + 1)
    setCart([]); setDiscount(0); logEvent('pos.order_hold', { order_id: currentOrderNumber, status: 'held' }); notify('Order moved to held sales')
  }
  const holdOrderRef = useRef(holdOrder)

  useEffect(() => {
    holdOrderRef.current = holdOrder
  })

  useEffect(() => {
    const key = e => {
      if (e.key === '/' || e.key === 'F2' || e.key === 'F8' || (e.ctrlKey && e.key.toLowerCase() === 'k')) { e.preventDefault(); document.querySelector('#pos-search')?.focus() }
      if (e.key === 'F4') { e.preventDefault(); setView('orders') }
      if (e.key === 'F9') { e.preventDefault(); holdOrderRef.current() }
      if (e.key === 'F10' || e.key === 'F12') { e.preventDefault(); if (cart.length) setPaymentOpen(true) }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [cart.length])

  const completeSale = async () => {
    if (!cart.length) return
    if (savingSale) return
    if ((payment === 'M-Pesa' || payment === 'Split') && !isPro) {
      notify('M-Pesa checkout is a Tajiri Pro feature')
      setPaymentOpen(false)
      setSettingsTab('subscription')
      setModal({ type: 'settings' })
      return
    }
    if (payment === 'M-Pesa' && !/^254[17]\d{8}$/.test(mpesaPhone.replace(/\s/g,''))) {
      notify('Enter a valid Kenyan mobile number, e.g. 254712345678')
      return
    }
    if (payment === 'Split' && splitMethod === 'M-Pesa' && !/^254[17]\d{8}$/.test(mpesaPhone.replace(/\s/g,''))) {
      notify('Enter a valid Kenyan mobile number for the M-Pesa split portion')
      return
    }
    if (payment === 'Card' && cardReference.trim().length < 4) {
      notify('Enter a card authorization reference')
      return
    }
    const splitCashAmount = Number(splitCash)
    const splitOtherAmount = Number(splitOther)
    if (payment === 'Split' && (!splitCash || !splitOther || splitCashAmount < 0 || splitOtherAmount <= 0 || Math.abs(splitCashAmount + splitOtherAmount - total) > 0.01)) {
      notify('Split amounts must add up to the amount due')
      return
    }
    if (payment === 'Cash') {
      const received = Number(cashReceived)
      if (!cashReceived || received < total) {
        notify(`Cash received is below ${money(total)}`)
        return
      }
    }
    if (payment === 'M-Pesa') beginRegisterRedirect('Completing sale and preparing your receipt…', completeSale)

    const sale = {
      id: randomId(),
      number: currentOrderNumber,
      customer,
      payment,
      cashier: session.name || session.actor,
      discount: discountValue,
      vat_rate: vatRate,
      tax_inclusive: posSettings.taxInclusive,
      cash_received: payment === 'Cash' ? Number(cashReceived) : payment === 'Split' ? splitCashAmount : null,
      split_cash: payment === 'Split' ? splitCashAmount : null,
      split_other: payment === 'Split' ? splitOtherAmount : null,
      split_method: payment === 'Split' ? splitMethod : null,
      phone: payment === 'M-Pesa' || (payment === 'Split' && splitMethod === 'M-Pesa') ? mpesaPhone : null,
      reference: payment === 'Card' ? cardReference.trim() : payment === 'Split' ? `Cash ${splitCashAmount.toFixed(2)} + ${splitMethod} ${splitOtherAmount.toFixed(2)}; ${cardReference.trim()}` : null,
      items: cart.map(item => ({
        product_id: item.id,
        quantity: item.qty,
        ...(item.customItem ? { custom_item: true, catalog_item: item.catalogItem === true, name: item.name, price: item.price, tax_rate: item.taxRate } : {}),
      })),
    }

    setSavingSale(true)
    try {
      let mpesaCheckoutId = null
      if (isSupabaseConfigured() && (payment === 'M-Pesa' || (payment === 'Split' && splitMethod === 'M-Pesa'))) {
        const mpesaAmount = payment === 'M-Pesa' ? total : splitOtherAmount
        const stk = await startMpesaPayment({
          projectId: activeWorkspace.projectId,
          branchId: activeWorkspace.branchId,
          phone: mpesaPhone.replace(/\s/g, ''),
          amount: mpesaAmount,
          saleId: sale.id,
          purpose: 'sale',
        })
        mpesaCheckoutId = stk.checkoutRequestId
        let paymentRecord = null
        for (let attempt = 0; attempt < 18 && !paymentRecord; attempt += 1) {
          await new Promise(resolve => window.setTimeout(resolve, 2000))
          paymentRecord = await getMpesaPayment(
            activeWorkspace.projectId,
            activeWorkspace.branchId,
            stk.checkoutRequestId,
          )
          if (paymentRecord?.status === 'failed') {
            throw new Error(paymentRecord.result_description || 'M-Pesa payment was rejected')
          }
          if (paymentRecord?.status !== 'successful') paymentRecord = null
        }
        if (!paymentRecord?.mpesa_receipt) {
          throw new Error('M-Pesa payment was not confirmed. The sale was not completed.')
        }
        sale.mpesa_checkout_id = mpesaCheckoutId
        sale.reference = payment === 'Split'
          ? `${paymentRecord.mpesa_receipt}; Cash ${splitCashAmount.toFixed(2)} + M-Pesa ${splitOtherAmount.toFixed(2)}`
          : paymentRecord.mpesa_receipt
      }
      const result = await completeSaleInCloud(activeWorkspace.projectId, activeWorkspace.branchId, sale)

      const authoritativeProducts = products.map(product => {
        const line = result.items.find(item => String(item.product_id) === String(product.id))
        if (line) return { ...product, stock: Number(line.stock_after) }
        const queuedQuantity = queuedSales.reduce((quantity, entry) => quantity + entry.sale.items.reduce((lineQuantity, item) => (
          !item.custom_item && String(item.product_id) === String(product.id)
            ? lineQuantity + Number(item.quantity || 0)
            : lineQuantity
        ), 0), 0)
        return queuedQuantity ? { ...product, stock: Number(product.stock) + queuedQuantity } : product
      })
      const updatedProducts = applyQueuedStock(authoritativeProducts, queuedSales)
      setProducts(updatedProducts)
      const completedSale = { ...result, customer, payment, cashier: sale.cashier, created_at: result.created_at || new Date().toISOString() }
      setSales(prev => [completedSale, ...prev])
      try {
        writeOfflineValue(offlineStorageKey('products', session.user_id, activeWorkspace.projectId, activeWorkspace.branchId), authoritativeProducts)
        const cachedSales = readOfflineValue(offlineStorageKey('sales', session.user_id, activeWorkspace.projectId, activeWorkspace.branchId), [])
        if (Array.isArray(cachedSales)) {
          writeOfflineValue(offlineStorageKey('sales', session.user_id, activeWorkspace.projectId, activeWorkspace.branchId), [completedSale, ...cachedSales.filter(item => item.id !== completedSale.id)])
        }
      } catch (cacheError) {
        notify(cacheError.message)
      }
      setCurrentOrderNumber(Number(result.number) + 1)
      setCart([]); setDiscount(0); setCashReceived(''); setMpesaPhone('')
      setCardReference(''); setSplitCash(''); setSplitOther('')
      setPaymentOpen(false); setApiOnline(true)
      logEvent('pos.charge_completed', { order_id: result.number, payment, status: 'success', total: result.total })
      setModal({ type: 'receipt', sale: completedSale })
      notify(`Sale #${result.number} saved • ${payment} payment recorded`)
    } catch (error) {
      setApiOnline(false)
      if (isNetworkError(error)) {
        const createdAt = new Date().toISOString()
        const receipt = {
          ...sale,
          subtotal,
          vat: tax,
          total,
          tax_inclusive: posSettings.taxInclusive,
          project_id: activeWorkspace.projectId,
          branch_id: activeWorkspace.branchId,
          created_at: createdAt,
          status: 'pending',
          items: cart.map(item => ({
            product_id: item.customItem && !item.catalogItem ? null : item.id,
            name: item.name,
            quantity: item.qty,
            price: item.price,
            cost_at_sale: Number(item.cost || 0),
            tax_rate: Number(item.taxRate ?? vatRate),
            subtotal: item.price * item.qty,
            is_custom: item.customItem === true,
          })),
        }
        const entry = { sale, receipt, status: 'pending', created_at: createdAt }
        try {
          const queueKey = offlineStorageKey('sales-queue', session.user_id, activeWorkspace.projectId, activeWorkspace.branchId)
          const queue = readOfflineValue(queueKey, [])
          if (!Array.isArray(queue)) throw new Error('Saved offline sales queue has an invalid format')
          writeOfflineValue(queueKey, [...queue.filter(item => item.sale.id !== sale.id), entry])
          setQueuedSales([...queue.filter(item => item.sale.id !== sale.id), entry])
        } catch (storageError) {
          notify(storageError instanceof Error ? storageError.message : 'The sale could not be saved for offline sync')
          return
        }
        setProducts(previous => applyQueuedStock(previous, [entry]))
        setSales(previous => [receipt, ...previous.filter(item => item.id !== receipt.id)])
        setCurrentOrderNumber(Number(sale.number) + 1)
        setCart([]); setDiscount(0); setCashReceived(''); setMpesaPhone('')
        setCardReference(''); setSplitCash(''); setSplitOther('')
        setPaymentOpen(false); setModal({ type: 'receipt', sale: receipt })
        logEvent('pos.charge_queued_offline', { order_id: sale.number, payment, status: 'pending', total })
        notify(`Sale saved on this device • sync pending`)
        return
      }
      notify(error instanceof Error ? error.message : 'Sale failed; your cart is unchanged')
    } finally {
      setSavingSale(false)
      if (payment === 'M-Pesa') {
        setRedirectNotice(null)
        setRedirectTimedOut(false)
        window.setTimeout(() => document.querySelector('#pos-search')?.focus(), 50)
      }
    }
  }

  const updateLine = (id, type) => setCart(prev => prev.map(item => {
    if (item.id !== id) return item
    if (type === 'minus') return { ...item, qty: item.qty - 1 }
    if (Number.isFinite(item.stock) && item.qty >= item.stock) { notify('Stock limit reached'); return item }
    return { ...item, qty: item.qty + 1 }
  }).filter(item => item.qty > 0))

  const openProductModal = product => requestManagerApproval({ type: 'product', product })

  const saveProduct = async event => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const next = {
      id: modal.product?.id || Date.now(),
      name: data.get('name'), category: data.get('category'),
      price: Number(data.get('price')), cost: Number(data.get('cost')),
      stock: Number(data.get('stock')), taxRate: data.get('taxRate') === '' ? null : Number(data.get('taxRate')),
      sku: data.get('sku') || data.get('barcode') || `SKU-${Date.now()}`, barcode: data.get('barcode') || data.get('sku') || `AUTO${Date.now()}`,
    }
    if (!next.name.trim() || !Number.isFinite(next.price) || next.price < 0 || !Number.isFinite(next.cost) || next.cost < 0 || !Number.isFinite(next.stock) || next.stock < 0 || (posSettings.sellingMode !== 'weight' && !Number.isInteger(next.stock)) || (next.taxRate !== null && (!Number.isFinite(next.taxRate) || next.taxRate < 0 || next.taxRate > 100))) {
      notify('Enter a name, valid prices, tax rate, and stock quantity')
      return
    }
    try {
      await saveProductToApi(next, modal.product ? 'PUT' : 'POST')
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Product was not saved')
      return
    }
    setProducts(prev => modal.product ? prev.map(p => p.id === modal.product.id ? next : p) : [...prev, next])
    setModal(null); notify(modal.product ? 'Product updated' : 'Product added')
  }

  const deleteProduct = async id => {
    try {
      await deleteBranchProduct(activeWorkspace.projectId, activeWorkspace.branchId, id)
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Product was not removed')
      return
    }
    setProducts(prev => prev.filter(p => String(p.id) !== String(id)))
    setModal(null); notify('Product deactivated')
  }

  const processReturn = async event => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const amount = Number(data.get('amount'))
    const reason = String(data.get('reason') || '').trim()
    const type = String(data.get('type') || 'refund')
    if (!reason) return notify('A return reason is required')
    if (!Number.isFinite(amount) || amount < 0) return notify('Enter a valid return amount')
    try {
      await processPosReturn(
        activeWorkspace.projectId,
        activeWorkspace.branchId,
        modal.sale.id,
        type,
        reason,
        amount,
      )
      setModal(null)
      notify(`${type === 'void' ? 'Void' : type === 'exchange' ? 'Exchange' : 'Refund'} recorded`)
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Return could not be recorded')
    }
  }

  const openShift = async event => {
    event.preventDefault()
    const openingFloat = Number(new FormData(event.currentTarget).get('openingFloat'))
    if (!Number.isFinite(openingFloat) || openingFloat < 0) return notify('Enter a valid opening float')
    try {
      const shift = await openRegisterShift(
        activeWorkspace.projectId,
        activeWorkspace.branchId,
        session.device_id || 'POS-01',
        openingFloat,
      )
      setActiveShift(shift)
      localStorage.setItem('tajiri-active-shift', JSON.stringify(shift))
      setModal(null)
      notify('Register shift opened')
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Shift could not be opened')
    }
  }

  const saveCustomerProfile = async event => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const customer = {
      id: modal?.customer?.id,
      name: String(data.get('name') || '').trim(),
      phone: normalizeKenyanPhone(data.get('phone')) || String(data.get('phone') || '').trim(),
      email: String(data.get('email') || '').trim().toLowerCase(),
      tier: String(data.get('tier') || 'Retail'),
      credit_limit: Number(data.get('creditLimit') || 0),
      tags: String(data.get('tags') || '').split(',').map(tag => tag.trim()).filter(Boolean),
    }
    if (!customer.name) return notify('Customer name is required')
    if (!Number.isFinite(customer.credit_limit) || customer.credit_limit < 0) return notify('Credit limit must be non-negative')
    try {
      const saved = await saveCustomer(activeWorkspace.projectId, customer)
      setCustomers(current => customer.id
        ? current.map(item => item.id === customer.id ? saved : item)
        : [saved, ...current])
      setModal(null)
      notify(customer.id ? 'Customer updated' : 'Customer created')
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Customer could not be saved')
    }
  }

  const saveEmployee = async event => {
    event.preventDefault()
    if (!isPro) {
      setEmployeesError('Employee management requires Tajiri Pro')
      setSettingsTab('subscription')
      setModal({ type: 'settings' })
      return
    }
    const data = new FormData(event.currentTarget)
    const employee = {
      name: String(data.get('name') || '').trim(),
      email: String(data.get('email') || '').trim().toLowerCase(),
      role: String(data.get('role') || 'cashier').toLowerCase(),
      branchId: String(data.get('branchId') || ''),
      status: String(data.get('status') || 'Active'),
      temporaryPassword: String(data.get('temporaryPassword') || ''),
    }
    const editingEmployee = modal.employee || null
    setEmployeeSaving(true)
    setEmployeesError('')
    try {
      const saved = editingEmployee
        ? await updateEmployeeAccount(activeWorkspace.projectId, editingEmployee.id, employee)
        : await createEmployeeAccount(activeWorkspace.projectId, employee)
      setEmployees(current => editingEmployee
        ? current.map(item => item.id === saved.id ? saved : item)
        : [...current, saved])
      setModal(null)
      notify(editingEmployee ? 'Employee account updated' : 'Employee sign-in account created')
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Employee account could not be saved'
      setEmployeesError(message)
      notify(message)
    } finally {
      setEmployeeSaving(false)
    }
  }

  const deleteEmployee = async employee => {
    if (!employee || !window.confirm(`Delete ${employee.name}'s sign-in account?`)) return
    setEmployeeSaving(true)
    setEmployeesError('')
    try {
      await deleteEmployeeAccount(activeWorkspace.projectId, employee.id)
      setEmployees(current => current.filter(item => item.id !== employee.id))
      notify('Employee sign-in account deleted')
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Employee account could not be deleted'
      setEmployeesError(message)
      notify(message)
    } finally {
      setEmployeeSaving(false)
    }
  }

  const saveStockAdjustment = async event => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const id = String(data.get('productId'))
    const adjustment = Number(data.get('adjustment'))
    const product = products.find(item => String(item.id) === id)
    if (!product || !Number.isFinite(adjustment) || adjustment === 0 || (posSettings.sellingMode !== 'weight' && !Number.isInteger(adjustment)) || product.stock + adjustment < 0) {
      notify('Choose a product and enter a valid stock adjustment')
      return
    }
    const updated = { ...product, stock: product.stock + adjustment }
    try {
      await saveProductToApi(updated)
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Stock adjustment was not saved')
      return
    }
    setProducts(prev => prev.map(item => String(item.id) === id ? updated : item))
    logEvent('inventory.stock_adjustment', { product_id: id, quantity: adjustment, reason: String(data.get('reason') || '') })
    setModal(null)
    notify(`Stock updated: ${updated.name} now has ${updated.stock}`)
  }

  const saveOperatingExpense = async event => {
    event.preventDefault()
    const form = event.currentTarget
    if (!canManageFinance) {
      notify('Owner or manager access is required to record expenses')
      return
    }
    const data = new FormData(event.currentTarget)
    const expense = {
      description: String(data.get('description') || '').trim(),
      category: String(data.get('category') || '').trim(),
      amount: Number(data.get('amount')),
      expense_date: String(data.get('expenseDate') || ''),
    }
    if (!expense.description || expense.description.length > 160
      || !expense.category || expense.category.length > 60
      || !Number.isFinite(expense.amount) || expense.amount <= 0
      || !/^\d{4}-\d{2}-\d{2}$/.test(expense.expense_date)
      || expense.expense_date < profitLossFrom || expense.expense_date > profitLossTo) {
      setExpenseError('Enter a valid description, category, positive amount, and date within the selected period')
      return
    }
    setExpenseSaving(true)
    setExpenseError('')
    try {
      const saved = await createExpenseInStore(activeWorkspace.projectId, activeWorkspace.branchId, expense)
      setExpenses(current => [saved, ...current].sort((left, right) => (
        right.expense_date.localeCompare(left.expense_date)
        || String(right.created_at).localeCompare(String(left.created_at))
      )))
      logEvent('finance.expense_recorded', {
        expense_id: saved.id,
        amount: saved.amount,
        category: saved.category,
        status: 'success',
      })
      form.reset()
      notify('Operating expense recorded')
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Expense could not be saved'
      setExpenseError(message)
      notify(message)
    } finally {
      setExpenseSaving(false)
    }
  }

  const exportCsv = (filename, columns, rows) => {
    const escapeCell = value => `"${String(value ?? '').replace(/"/g, '""')}"`
    const content = [columns, ...rows].map(row => row.map(escapeCell).join(',')).join('\r\n')
    const url = URL.createObjectURL(new Blob([`\uFEFF${content}`], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `${filename}-${new Date().toISOString().slice(0, 10)}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  const exportReport = name => {
    const dateFor = sale => new Date(sale.created_at).toLocaleString('en-KE')
    const costFor = sale => (sale.items || []).reduce((sum, item) => sum + Number(item.cost_at_sale || 0) * Number(item.quantity || 0), 0)
    if (name === 'Profit & loss') {
      if (!canManageFinance) {
        notify('Profit & Loss expense reports are available to owners and managers')
        return
      }
      if (!profitLossFrom || !profitLossTo || profitLossFrom > profitLossTo) {
        notify('Choose a valid date range in Finance before exporting the Profit & Loss account')
        setView('finance')
        return
      }
      if (profitLossSalesLoading || expensesLoading) {
        notify('Wait for Profit & Loss data to finish loading before exporting')
        return
      }
      if (profitLossSalesError || expenseError) {
        notify('Resolve the Profit & Loss data loading error before exporting')
        return
      }
      const reportSales = profitLossSales.filter(sale => (
        !['pending', 'needs_review'].includes(sale.status)
        && nairobiDateKey(sale.created_at) >= profitLossFrom
        && nairobiDateKey(sale.created_at) <= profitLossTo
      ))
      const reportExpenses = expenses.filter(expense => (
        expense.expense_date >= profitLossFrom && expense.expense_date <= profitLossTo
      ))
      const netSales = reportSales.reduce((sum, sale) => (
        sum + Number(sale.subtotal || 0) - Number(sale.discount || 0) - (sale.tax_inclusive ? Number(sale.vat || 0) : 0)
      ), 0)
      const costOfGoods = reportSales.reduce((sum, sale) => sum + costFor(sale), 0)
      const expenseTotals = reportExpenses.reduce((totals, expense) => {
        totals.set(expense.category, (totals.get(expense.category) || 0) + Number(expense.amount || 0))
        return totals
      }, new Map())
      const operatingExpenses = reportExpenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0)
      const grossProfit = netSales - costOfGoods
      const vat = reportSales.reduce((sum, sale) => sum + Number(sale.vat || 0), 0)
      exportCsv('profit-and-loss', ['Account', 'Category', 'Amount (KSh)', 'Period start', 'Period end'], [
        ['Net sales (ex VAT)', '', netSales.toFixed(2), profitLossFrom, profitLossTo],
        ['Cost of goods sold', '', costOfGoods.toFixed(2), profitLossFrom, profitLossTo],
        ['Gross profit', '', grossProfit.toFixed(2), profitLossFrom, profitLossTo],
        ...[...expenseTotals].map(([category, amount]) => ['Operating expenses', category, amount.toFixed(2), profitLossFrom, profitLossTo]),
        ['Total operating expenses', '', operatingExpenses.toFixed(2), profitLossFrom, profitLossTo],
        ['Net profit / (loss)', '', (grossProfit - operatingExpenses).toFixed(2), profitLossFrom, profitLossTo],
        ['VAT collected (excluded from revenue)', '', vat.toFixed(2), profitLossFrom, profitLossTo],
      ])
      return
    }
    if (name === 'Inventory valuation') {
      exportCsv('inventory-valuation', ['SKU', 'Product', 'Category', 'Quantity', 'Cost price', 'Stock value'], products.map(product => [
        product.sku || product.barcode, product.name, product.category, product.stock, product.cost, product.stock * product.cost,
      ]))
      return
    }

    const selected = name === 'M-Pesa reconciliation' ? sales.filter(sale => sale.payment === 'M-Pesa') : sales
    const reports = {
      'Sales summary': ['Receipt', 'Date', 'Cashier', 'Customer', 'Payment', 'Subtotal', 'Discount', 'VAT', 'Total'],
      'Profit & loss': ['Receipt', 'Date', 'Sales before VAT', 'Discount', 'Cost of goods', 'Gross profit'],
      'VAT report': ['Receipt', 'Date', 'Net sale', 'VAT', 'Total'],
      'M-Pesa reconciliation': ['Receipt', 'Date', 'Phone', 'Reference', 'Total'],
      'Employee performance': ['Cashier', 'Transactions', 'Sales total'],
    }
    if (name === 'Employee performance') {
      const totals = selected.reduce((result, sale) => {
        const cashier = sale.cashier || 'Unknown'
        const row = result.get(cashier) || { count: 0, total: 0 }
        row.count += 1
        row.total += Number(sale.total || 0)
        result.set(cashier, row)
        return result
      }, new Map())
      exportCsv('employee-performance', reports[name], [...totals].map(([cashier, value]) => [cashier, value.count, value.total.toFixed(2)]))
      return
    }
    const rows = selected.map(sale => {
      if (name === 'Profit & loss') return [sale.number, dateFor(sale), sale.subtotal, sale.discount, costFor(sale), Number(sale.subtotal || 0) - Number(sale.discount || 0) - costFor(sale)]
      if (name === 'VAT report') return [sale.number, dateFor(sale), Number(sale.subtotal || 0) - Number(sale.discount || 0), sale.vat, sale.total]
      if (name === 'M-Pesa reconciliation') return [sale.number, dateFor(sale), sale.phone, sale.reference, sale.total]
      return [sale.number, dateFor(sale), sale.cashier, sale.customer, sale.payment, sale.subtotal, sale.discount, sale.vat, sale.total]
    })
    exportCsv(name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), reports[name], rows)
  }

  const askAssistant = event => {
    event.preventDefault()
    const question = aiQuestion.trim().toLowerCase()
    if (!question) return
    const dateKey = value => new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Nairobi', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date(value))
    const today = sales.filter(sale => dateKey(sale.created_at) === dateKey(Date.now()))
    if (question.includes('sale') || question.includes('revenue') || question.includes('today')) {
      setAiResponse(`There are ${today.length} recorded transactions today, totaling ${money(today.reduce((sum, sale) => sum + Number(sale.total || 0), 0))}.`)
      return
    }
    if (question.includes('profit')) {
      const profit = today.reduce((sum, sale) => sum + Number(sale.subtotal || 0) - Number(sale.discount || 0) - (sale.items || []).reduce((cost, item) => cost + Number(item.cost_at_sale || 0) * Number(item.quantity || 0), 0), 0)
      setAiResponse(`Recorded gross profit today is ${money(profit)} before operating expenses.`)
      return
    }
    if (question.includes('stock') || question.includes('restock') || question.includes('inventory')) {
      const low = products.filter(product => product.stock <= posSettings.lowStockThreshold)
      setAiResponse(low.length ? `Check these low or out-of-stock products: ${low.map(product => `${product.name} (${product.stock})`).join(', ')}.` : 'No products are currently at or below the low-stock threshold of 3 units.')
      return
    }
    setAiResponse('I can answer from your recorded data about today’s sales, gross profit, and low-stock products.')
  }

  const renderSales = () => (
    <div className="register-screen">
      <header className="register-header">
        <button className="register-home" onClick={() => setView('dashboard')} title="Open dashboard">Tajiri POS <span>| {activeBusinessName} · {activeBranch?.name || 'Main Register'} · {activeBranch?.station_code || 'POS-01'}</span></button>
        <div className="register-header-tools">
          <button className="register-recall" onClick={() => setView('orders')}>◷ Hold/Recall Tickets ({held.length}) <kbd>F4</kbd></button>
          <span className="register-cashier">♙ Cashier: {session.name || session.actor}</span>
          <time>{new Intl.DateTimeFormat('en-KE', { timeZone: 'Africa/Nairobi', hour: 'numeric', minute: '2-digit' }).format(currentTime)}</time>
        </div>
      </header>
      <div className="register-toolbar">
        <div className="register-status">
          <div><strong>{activeBranch?.name || 'MAIN REGISTER'}</strong><small>{activeBranch?.station_code || 'POS-01'} · Mode: {activeSellingMode.label}</small></div>
          <span className={`register-connection ${apiOnline ? 'connected' : 'disconnected'}`}>● {apiOnline ? 'DATABASE CONNECTED' : `DATABASE OFFLINE${queuedSales.length ? ` · ${queuedSales.length} queued` : ''}`}</span>
          <span className="register-etims">eTIMS: Setup required</span>
        </div>
        <div className="register-search-controls">
          <div className="catalog-toolbar">
            <div className="search-wrap">
              <label className="search-box"><span>⌕</span><input id="pos-search" value={query} onChange={e => { setQuery(e.target.value); setSearchIndex(0) }} onKeyDown={e => {
                if (e.key === 'ArrowDown' && filtered.length) { e.preventDefault(); setSearchIndex(index => (index + 1) % Math.min(filtered.length, 7)) }
                if (e.key === 'ArrowUp' && filtered.length) { e.preventDefault(); const visible = Math.min(filtered.length, 7); setSearchIndex(index => (index - 1 + visible) % visible) }
                if (e.key === 'Escape') { setQuery(''); setSearchIndex(0) }
                if (e.key === 'Enter') {
                  e.preventDefault()
                  const exact = filtered.find(p => p.barcode?.toLowerCase() === query.trim().toLowerCase() || p.sku?.toLowerCase() === query.trim().toLowerCase())
                  const product = exact || filtered[searchIndex % Math.min(filtered.length || 1, 7)]
                  if (product && (product.stock > 0 || canSellCustomCatalogItem(product))) {
                    addProduct(product)
                    if (posSettings.clearSearchAfterAdd) { setQuery(''); setSearchIndex(0) }
                  }
                  else if (product) notify('Out of stock')
                  else if (query.trim()) notify('No matching product')
                }
              }} placeholder="Search product, SKU or scan barcode (F8)" /><kbd>F8</kbd></label>
              {query.trim() && <div className="search-results">
                <div className="search-results-head"><span>Search results for <strong>“{query}”</strong></span><small>{filtered.length} found</small></div>
                {filtered.slice(0, 7).map((product, index) => <button type="button" className={`search-result${searchIndex === index ? ' selected' : ''}`} key={product.id} onMouseEnter={() => setSearchIndex(index)} onClick={() => { addProduct(product); if (posSettings.clearSearchAfterAdd) { setQuery(''); setSearchIndex(0) } }}>
                  <span className="result-mark">{product.name.charAt(0)}</span>
                  <span className="result-info"><strong>{product.name}</strong><small>SKU: {product.sku || product.barcode || '—'} <i className={product.stock <= posSettings.lowStockThreshold && lowStockAlerts ? 'result-stock low' : 'result-stock'}>{product.stock} in stock</i> <i className="result-category">{product.category}</i></small></span>
                  <span className="result-price">{money(product.price)}<small>Enter to add</small></span>
                </button>)}
                {!filtered.length && <div className="search-no-results">No matching products. Check the name or barcode.</div>}
                {!!filtered.length && <div className="search-results-foot">↑ ↓ to navigate <span>Enter to add</span><span>Esc to clear</span></div>}
              </div>}
            </div>
            {posSettings.sellingMode === 'custom' && <button className="custom-item-button" onClick={() => setModal({ type: 'custom-item' })}>＋ Custom item</button>}
            <button className="icon-btn" onClick={() => setShowStock(!showStock)} title="Toggle stock counts">◫</button>
          </div>
          <button className="register-customer-lookup" onClick={() => setModal({ type: 'customer' })}><span>♙</span><div><small>Loyalty / Customer Lookup</small><strong>{customer}</strong></div><b>Find</b></button>
        </div>
      </div>
      <div className="sales-layout">
        <section className="catalog-pane">
        {showCategoryProducts ? <div className={`product-grid ${showStock ? 'show-stock' : ''}`}>
          {filtered.map(p => <button className="product-card" key={p.id} disabled={p.stock === 0 && !canSellCustomCatalogItem(p)} onClick={() => addProduct(p)} onDoubleClick={() => openProductModal(p)}>
            <div className="product-head"><strong>{p.name}</strong>{p.stock === 0 && !canSellCustomCatalogItem(p) ? <span className="stock-badge out">Out of stock</span> : p.stock <= posSettings.lowStockThreshold && lowStockAlerts && !canSellCustomCatalogItem(p) ? <span className="stock-badge">Low stock</span> : canSellCustomCatalogItem(p) ? <span className="stock-badge">Custom</span> : null}</div>
            <div className="product-bottom"><span>{money(p.price)}</span><small>{p.stock} in stock</small></div>
          </button>)}
          {!filtered.length && <div className="empty-grid"><div>⌕</div><strong>No matching products</strong><span>Try another name or barcode</span></div>}
        </div> : !query.trim() && <div className="catalog-empty">
          <div className="catalog-empty-icon"><svg viewBox="0 0 160 120" aria-hidden="true"><path d="M37 33h78v42H37z" /><path d="M49 43v22m9-22v22m10-22v22m8-22v22m10-22v22m9-22v22" /><path d="m37 75 20 18h42l16-18" /><circle cx="112" cy="82" r="20" /><path d="m126 97 17 16" /></svg></div>
          <h2>Search or Scan to Add Products</h2>
          <p>Products are hidden by default. Search or scan a barcode to find items.</p>
          <span>Use the search field above or scan a barcode</span>
          <div className="quick-keys"><span><kbd>F8</kbd> Search / scan</span><span><kbd>F9</kbd> Hold order</span><span><kbd>F12</kbd> Checkout</span></div>
        </div>}
      </section>

      <aside className="cart-pane">
        <div className="cart-head"><div><small>{posSettings.sellingMode === 'restaurant' ? 'CURRENT TICKET' : 'CURRENT SALE'}</small><h2>{posSettings.sellingMode === 'restaurant' ? 'Ticket' : 'Sale'} #{currentOrderNumber}</h2></div><div className="cart-head-actions"><span>{cart.reduce((sum, item) => sum + item.qty, 0)} items</span><button onClick={() => { setCart([]); setDiscount(0); logEvent('pos.order_cleared', { order_id: currentOrderNumber, status: 'success' }) }}>Clear</button></div></div>
        <button className="customer-row" onClick={() => setModal({ type: 'customer' })}><span>♙</span><div><small>Customer</small><strong>{customer}</strong></div><b>Change</b></button>
        <div className="cart-items">
          {!cart.length ? <div className="empty-cart"><div>⌑</div><strong>Your cart is empty</strong><span>Add products to start a sale</span></div> : cart.map(item => <div className="cart-line" key={item.id}>
            <div className="line-mark">{item.name.charAt(0)}</div>
            <div className="line-info"><strong>{item.name}</strong><small>{money(item.price)} each</small><input value={item.note} onChange={e => setCart(prev => prev.map(x => x.id === item.id ? { ...x, note: e.target.value } : x))} placeholder="Add line note" /></div>
            <div className="line-controls"><strong className="line-total">{money(item.price * item.qty)}</strong>{posSettings.sellingMode === 'weight' && !item.customItem ? <label className="weight-field"><span>{posSettings.weightUnit}</span><input className="weight-quantity" type="number" min="0.001" step="0.001" aria-label={`${item.name} quantity in ${posSettings.weightUnit}`} value={item.qty} onChange={event => {
              const quantity = Number(event.target.value)
              if (!Number.isFinite(quantity) || quantity <= 0) return
              if (quantity > item.stock) return notify('Quantity exceeds available stock')
              setCart(current => current.map(line => line.id === item.id ? { ...line, qty: quantity } : line))
            }} /></label> : <div className="stepper"><button onClick={() => updateLine(item.id, 'minus')} aria-label={`Decrease ${item.name}`}>−</button><span>{item.qty}</span><button onClick={() => updateLine(item.id, 'plus')} aria-label={`Increase ${item.name}`}>+</button></div>}<button className="remove-line" onClick={() => setCart(prev => prev.filter(x => x.id !== item.id))} title="Remove line" aria-label={`Remove ${item.name}`}>×</button></div>
          </div>)}
        </div>
        <div className="cart-footer">
          <div className="discount"><label>Promo / discount</label><div><input type="number" min="0" max={Math.min(subtotal, discountCap)} value={discount || ''} onChange={e => setDiscount(Math.min(Number(e.target.value) || 0, subtotal, discountCap))} placeholder="0" /><button onClick={() => { logEvent('pos.discount_applied', { order_id: currentOrderNumber, value: discountValue, status: 'success' }); notify('Discount applied before VAT') }}>Apply</button></div><div className="discount-presets">{posSettings.quickDiscounts.map(percent => <button type="button" key={percent} onClick={() => setDiscount(Math.min(subtotal * Number(percent) / 100, discountCap))}>{percent}%</button>)}<small>Max {posSettings.maxDiscountPercent}%</small></div></div>
          <div className="totals"><div><span>Subtotal</span><strong>{money(subtotal)}</strong></div>{discountValue > 0 && <div><span>Discount</span><strong>- {money(discountValue)}</strong></div>}<div><span>VAT ({posSettings.taxInclusive ? 'included' : 'added'})</span><strong>{money(tax)}</strong></div><div className="grand"><span>Total</span><strong>{money(total)}</strong></div></div>
          <div className="cart-tenders">{paymentMethods.map(method => <button key={method} className={payment === method ? 'active' : ''} onClick={() => setPayment(method)}>{method}</button>)}</div>
          <button className="charge" disabled={!cart.length || savingSale} onClick={() => setPaymentOpen(true)}><span>Pay / Checkout</span><strong>{money(total)}</strong><kbd>F10</kbd></button>
        </div>
      </aside>
      <div className="register-actions"><button onClick={holdOrder}>Hold ticket <kbd>F9</kbd></button><button onClick={() => setView('orders')}>Recall ticket <kbd>F4</kbd></button><button onClick={() => document.querySelector('#pos-search')?.focus()}>Price check <kbd>F2</kbd></button><button onClick={() => exportReport('Sales summary')}>Sales report</button><button onClick={() => {
        const sale = sales[0]
        if (!sale) return notify('No completed receipt to reprint')
        setModal({ type: 'receipt', sale: { ...sale, change: Math.max(Number(sale.cash_received || 0) - Number(sale.total || 0), 0) } })
      }}>Reprint receipt</button><button onClick={() => {
        if (!cart.length || !window.confirm('Discard this sale and clear the cart?')) return
        setCart([]); setDiscount(0); logEvent('pos.order_discarded', { order_id: currentOrderNumber, status: 'discarded' })
      }}>Discard sale</button><button onClick={openSettings}>Settings</button><button onClick={() => setView('inventory')}>Inventory</button><button onClick={logout}>Sign out</button></div>
    </div>
    </div>
  )

  const renderTableView = (title, subtitle, rows) => (
    <section className="page-view"><div className="page-head"><div><small>MANAGEMENT</small><h1>{title}</h1><p>{subtitle}</p></div>{title === 'Products' && <button className="primary" onClick={() => requestManagerApproval({ type: 'product', product: null })}>＋ Add product</button>}{title === 'Employees' && canManageEmployees && <button className="primary" disabled={!isSupabaseConfigured() || !workspaceReady || employeeSaving} onClick={() => { setEmployeesError(''); setModal({ type: 'employee' }) }}>＋ Add employee</button>}</div>
      {title === 'Employees' && (employeesError || (!isSupabaseConfigured() ? 'Connect Supabase to create and manage employee sign-in accounts.' : '')) && <p className="employee-error">{employeesError || 'Connect Supabase to create and manage employee sign-in accounts.'}</p>}
      {title === 'Products' ? <div className="data-table"><div className="table-row table-title"><span>Product</span><span>Category</span><span>Buy / Sell</span><span>Stock</span><span></span></div>{products.length ? products.map(p => <div className="table-row" key={p.id}><strong>{p.name}</strong><span>{p.category}</span><span>{money(p.cost)} / {money(p.price)}</span><span className={p.stock <= 10 ? 'danger' : ''}>{p.stock}</span><button onClick={() => openProductModal(p)}>Edit</button></div>) : <div className="employee-empty">No products in this branch yet. Add a product to get started.</div>}</div>
        : title === 'Employees' ? <div className="data-table employee-table"><div className="table-row table-title"><span>Name</span><span>Email</span><span>Role</span><span>Default branch</span><span>Status</span><span>Actions</span></div>{employees.map(employee => <div className="table-row" key={employee.id}><strong>{employee.name}</strong><span>{employee.email}</span><span>{employee.role === 'manager' ? 'Manager' : 'Cashier'}</span><span>{employee.branch || 'Not assigned'}</span><span>{employee.status}</span><div className="employee-actions">{canManageEmployees ? <><button type="button" className="employee-edit" disabled={employeeSaving} onClick={() => setModal({ type: 'employee', employee })}>Edit</button><button type="button" className="employee-delete" disabled={employeeSaving} onClick={() => deleteEmployee(employee)}>Delete</button></> : <span>Owner only</span>}</div></div>)}{employeesLoading && <div className="employee-empty">Loading employee accounts…</div>}{isSupabaseConfigured() && !employeesLoading && !employees.length && !employeesError && <div className="employee-empty">No employee accounts yet. Add an employee to get started.</div>}</div>
        : rows.length ? <div className="data-table"><div className="table-row table-title">{rows[0].map((h,i) => <span key={i}>{i === 0 ? title.replace(/s$/, '') : ['Details','Status','Tier'][i-1] || 'Value'}</span>)}</div>{rows.map((row,i) => <div className="table-row" key={i}>{row.map((cell,j)=><span key={j}>{cell}</span>)}</div>)}</div>
        : <div className="empty-state"><strong>No {title.toLowerCase()} yet</strong><span>{title === 'Stock levels' ? 'Add products to this branch to see stock here.' : 'Records will appear here when available.'}</span>{title === 'Stock levels' && <button className="primary" onClick={() => requestManagerApproval({ type: 'product', product: null })}>Add a product</button>}</div>}
    </section>
  )

  const renderDashboard = () => {
    const dateKey = value => new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Nairobi', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date(value))
    const todayKey = dateKey(currentTime)
    const todaysSales = sales.filter(sale => dateKey(sale.created_at) === todayKey)
    const revenue = todaysSales.reduce((sum, sale) => sum + Number(sale.total || 0), 0)
    const profit = todaysSales.reduce((sum, sale) => sum + Number(sale.subtotal || 0) - Number(sale.discount || 0) - (sale.items || []).reduce((cost, item) => cost + Number(item.cost_at_sale || 0) * Number(item.quantity || 0), 0), 0)
    const lowStock = products.filter(product => product.stock > 0 && product.stock <= posSettings.lowStockThreshold).length
    const mpesaCount = todaysSales.filter(sale => sale.payment === 'M-Pesa').length
    const sevenDays = Array.from({ length: 7 }, (_, index) => {
      const date = new Date(currentTime)
      date.setDate(date.getDate() - (6 - index))
      const key = dateKey(date)
      return {
        key,
        label: new Intl.DateTimeFormat('en-KE', { timeZone: 'Africa/Nairobi', weekday: 'short' }).format(date),
        value: sales.filter(sale => dateKey(sale.created_at) === key).reduce((sum, sale) => sum + Number(sale.total || 0), 0),
      }
    })
    const chartMax = Math.max(...sevenDays.map(day => day.value), 1)
    const productTotals = new Map()
    sales.forEach(sale => (sale.items || []).forEach(item => {
      const current = productTotals.get(item.name) || 0
      productTotals.set(item.name, current + Number(item.quantity || 0))
    }))
    const topProducts = [...productTotals].sort((a, b) => b[1] - a[1]).slice(0, 4)
    const topMax = Math.max(...topProducts.map(([, quantity]) => quantity), 1)

    return <section className="page-view"><div className="page-head"><div><small>BUSINESS OVERVIEW</small><h1>Dashboard</h1><p>{new Intl.DateTimeFormat('en-KE', { dateStyle: 'full', timeZone: 'Africa/Nairobi' }).format(currentTime)}</p></div><button className="primary" onClick={() => exportReport('Sales summary')}>Download report</button></div>
      <div className="metric-grid"><Metric label="Today's sales" value={money(revenue)} change={`${todaysSales.length} transactions`} /><Metric label="Gross profit" value={money(profit)} change="Before operating expenses" /><Metric label="Transactions" value={String(todaysSales.length)} change={`${mpesaCount} M-Pesa`} /><Metric label="Low stock" value={`${lowStock} items`} change={lowStock ? 'Needs attention' : 'Stock levels healthy'} warn={lowStock > 0} /></div>
      <div className="dashboard-grid"><div className="panel"><div className="panel-head"><h3>Sales trend</h3><span>Last 7 days</span></div><div className="chart">{sevenDays.map(day => <div key={day.key} title={`${day.label}: ${money(day.value)}`} style={{height:`${Math.max(day.value / chartMax * 100, 4)}%`}} />)}</div><div className="chart-labels">{sevenDays.map(day => <small key={day.key}>{day.label}</small>)}</div></div><div className="panel"><div className="panel-head"><h3>Top products</h3><span>Units sold</span></div>{topProducts.length ? topProducts.map(([name, quantity]) => <div className="rank-row" key={name}><strong>{name}</strong><div><i style={{width:`${quantity / topMax * 100}%`}} /></div><span>{quantity}</span></div>) : <div className="empty-state"><strong>No sales recorded yet</strong><span>Completed sales will appear here</span></div>}</div></div>
    </section>
  }

  const renderInventory = () => (
    <section className="page-view"><div className="page-head"><div><small>STOCK CONTROL</small><h1>Inventory</h1><p>Stock values from the current product catalog</p></div><button className="primary" onClick={() => requestManagerApproval({ type: 'stock-adjustment' })}>＋ Stock adjustment</button></div>
      <div className="metric-grid"><Metric label="Inventory value" value={money(products.reduce((sum, product) => sum + product.stock * product.cost, 0))} change="At recorded cost price" /><Metric label="Low stock" value={`${products.filter(product => product.stock > 0 && product.stock <= posSettings.lowStockThreshold).length} items`} change={`${posSettings.lowStockThreshold} or fewer in stock`} warn={products.some(product => product.stock > 0 && product.stock <= posSettings.lowStockThreshold)} /><Metric label="Out of stock" value={`${products.filter(product => product.stock === 0).length} items`} change="Reorder needed" warn={products.some(product => product.stock === 0)} /><Metric label="Product count" value={String(products.length)} change="Active catalog" /></div>
      {renderTableView('Stock levels','Review, transfer or adjust inventory',products.map(p => [p.name,p.category,p.stock,p.stock <= 10?'Reorder':'OK']))}
    </section>
  )

  const renderFinance = () => {
    const dateKey = nairobiDateKey
    const todayKey = dateKey(currentTime)
    const today = sales.filter(sale => dateKey(sale.created_at) === todayKey)
    const totalByMethod = method => today.filter(sale => sale.payment === method).reduce((sum, sale) => sum + Number(sale.total || 0), 0)
    const grossProfit = today.reduce((sum, sale) => sum + Number(sale.subtotal || 0) - Number(sale.discount || 0) - (sale.items || []).reduce((cost, item) => cost + Number(item.cost_at_sale || 0) * Number(item.quantity || 0), 0), 0)
    const cash = totalByMethod('Cash')
    const mpesa = totalByMethod('M-Pesa')
    const card = totalByMethod('Card')
    const split = totalByMethod('Split')
    const vat = today.reduce((sum, sale) => sum + Number(sale.vat || 0), 0)
    const validProfitLossRange = Boolean(profitLossFrom && profitLossTo && profitLossFrom <= profitLossTo)
    const reportSales = validProfitLossRange ? profitLossSales.filter(sale => (
      !['pending', 'needs_review'].includes(sale.status)
      && dateKey(sale.created_at) >= profitLossFrom
      && dateKey(sale.created_at) <= profitLossTo
    )) : []
    const reportExpenses = validProfitLossRange ? expenses.filter(expense => (
      expense.expense_date >= profitLossFrom && expense.expense_date <= profitLossTo
    )) : []
    const netSales = reportSales.reduce((sum, sale) => (
      sum + Number(sale.subtotal || 0) - Number(sale.discount || 0) - (sale.tax_inclusive ? Number(sale.vat || 0) : 0)
    ), 0)
    const costOfGoods = reportSales.reduce((sum, sale) => sum + (sale.items || []).reduce((cost, item) => (
      cost + Number(item.cost_at_sale || 0) * Number(item.quantity || 0)
    ), 0), 0)
    const grossProfitForPeriod = netSales - costOfGoods
    const operatingExpenses = reportExpenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0)
    const netProfit = grossProfitForPeriod - operatingExpenses
    const vatForPeriod = reportSales.reduce((sum, sale) => sum + Number(sale.vat || 0), 0)
    const expenseTotals = reportExpenses.reduce((totals, expense) => {
      totals.set(expense.category, (totals.get(expense.category) || 0) + Number(expense.amount || 0))
      return totals
    }, new Map())
    const exportProfitLoss = () => exportReport('Profit & loss')
    return <section className="page-view"><div className="page-head"><div><small>FINANCIALS</small><h1>Finance</h1><p>Recorded transactions for today</p></div><button className="primary" onClick={() => exportReport('Sales summary')}>Export sales</button></div>
      <div className="metric-grid"><Metric label="Gross profit" value={money(grossProfit)} change="Before operating expenses" /><Metric label="Cash sales" value={money(cash)} change="Recorded at checkout" /><Metric label="M-Pesa sales" value={money(mpesa)} change="Manually recorded" /><Metric label="VAT collected" value={money(vat)} change={`${today.length} transactions`} /></div>
      <div className="panel"><div className="panel-head"><h3>Today's reconciliation</h3><span>{apiOnline ? 'Database connected' : 'Database offline'}</span></div><div className="reconcile"><div><span>Cash</span><strong>{money(cash)}</strong></div><div><span>M-Pesa</span><strong>{money(mpesa)}</strong></div><div><span>Card</span><strong>{money(card)}</strong></div><div><span>Split tender</span><strong>{money(split)}</strong></div><div><span>VAT</span><strong>{money(vat)}</strong></div><div><span>Gross profit</span><strong>{money(grossProfit)}</strong></div></div></div>
      <section className="panel profit-loss-panel">
        {canManageFinance ? <>
        <div className="panel-head"><div><h3>Profit & Loss Account</h3><span>Branch: {activeBranch?.name || 'Current branch'} · Revenue excludes VAT</span></div><button type="button" className="primary" onClick={exportProfitLoss} disabled={!validProfitLossRange || profitLossSalesLoading || expensesLoading || Boolean(profitLossSalesError || expenseError)}>Export P&amp;L</button></div>
        <div className="profit-loss-filters">
          <label>From<input type="date" value={profitLossFrom} max={profitLossTo || undefined} onChange={event => setProfitLossFrom(event.target.value)} /></label>
          <label>To<input type="date" value={profitLossTo} min={profitLossFrom || undefined} onChange={event => setProfitLossTo(event.target.value)} /></label>
          <span>{validProfitLossRange ? `${reportSales.length} completed sales · ${reportExpenses.length} expenses` : 'Choose a valid date range'}</span>
        </div>
        <div className="metric-grid profit-loss-metrics">
          <Metric label="Net sales (ex VAT)" value={money(netSales)} change={`${reportSales.length} completed transactions`} />
          <Metric label="Cost of goods sold" value={money(costOfGoods)} change="Recorded cost at time of sale" />
          <Metric label="Gross profit" value={money(grossProfitForPeriod)} change="Net sales less cost of goods" warn={grossProfitForPeriod < 0} />
          <Metric label="Operating expenses" value={money(operatingExpenses)} change={`${reportExpenses.length} recorded expenses`} />
          <Metric label="Net profit / (loss)" value={money(netProfit)} change="Gross profit less operating expenses" warn={netProfit < 0} />
          <Metric label="VAT collected" value={money(vatForPeriod)} change="Reported separately; not counted as revenue" />
        </div>
        {profitLossSalesLoading && <p className="finance-notice">Loading completed sales for this period…</p>}
        {profitLossSalesError && <p className="employee-error">Sales could not be loaded: {profitLossSalesError}</p>}
        {expensesLoading && <p className="finance-notice">Loading expense records…</p>}
        {!validProfitLossRange && <p className="employee-error">Choose a valid date range to view this account.</p>}
        {expenseError && <p className="employee-error">{expenseError}</p>}
        {validProfitLossRange && <div className="profit-loss-lines">
          <div><span>Net sales (excluding VAT)</span><strong>{money(netSales)}</strong></div>
          <div><span>Less: cost of goods sold</span><strong>− {money(costOfGoods)}</strong></div>
          <div className="profit-loss-subtotal"><span>Gross profit</span><strong>{money(grossProfitForPeriod)}</strong></div>
          {[...expenseTotals].map(([category, amount]) => <div key={category}><span>Less: {category}</span><strong>− {money(amount)}</strong></div>)}
          <div className="profit-loss-total"><span>Net profit / (loss)</span><strong>{money(netProfit)}</strong></div>
        </div>}
        <form className="expense-entry-form" onSubmit={saveOperatingExpense}>
            <h4>Record an operating expense</h4>
            <div className="expense-entry-fields">
              <label>Description<input name="description" maxLength="160" placeholder="e.g. Shop rent" required /></label>
              <label>Category<select name="category" defaultValue="Other" required>{['Rent', 'Salaries & wages', 'Transport', 'Utilities', 'Supplies', 'Maintenance', 'Marketing', 'Other'].map(category => <option key={category}>{category}</option>)}</select></label>
              <label>Amount (KSh)<input name="amount" type="number" min="0.01" step="0.01" placeholder="0.00" required /></label>
              <label>Date<input name="expenseDate" type="date" min={profitLossFrom} max={profitLossTo} defaultValue={profitLossTo} required /></label>
              <button className="primary" type="submit" disabled={expenseSaving || expensesLoading || !validProfitLossRange || !apiOnline}>{expenseSaving ? 'Saving…' : 'Add expense'}</button>
            </div>
            {!apiOnline && <p className="finance-notice">Connect to the database to record an expense.</p>}
        </form>
        {reportExpenses.length > 0 && <div className="expense-list"><h4>Recorded expenses</h4>{reportExpenses.map(expense => <div className="expense-row" key={expense.id}><div><strong>{expense.description}</strong><small>{expense.expense_date} · {expense.category}</small></div><strong>{money(expense.amount)}</strong></div>)}</div>}
        </> : <div><h3>Profit &amp; Loss Account</h3><p className="finance-notice">Profit &amp; Loss details are available to owners and managers.</p></div>}
      </section>
    </section>
  }

  const renderBranches = () => {
    const projectRevenue = projectSales.reduce((sum, sale) => sum + Number(sale.total || 0), 0)
    const canManage = isPro && ['owner', 'manager', 'admin'].includes(String(session.role).toLowerCase())
    return <section className="page-view">
      <div className="page-head"><div><small>PROJECTS & LOCATIONS</small><h1>Projects and branches</h1><p>Sales, held tickets, catalog availability, and inventory are scoped to the selected branch.</p></div>{canManage && <div className="workspace-actions"><button className="primary" onClick={() => { setWorkspaceFormType('project'); setWorkspaceError(''); setModal({ type: 'workspace' }) }}>＋ New project</button><button className="primary" onClick={() => { setWorkspaceFormType('branch'); setWorkspaceError(''); setModal({ type: 'workspace' }) }}>＋ Add branch</button></div>}</div>
      {canManage && <div className="metric-grid workspace-metrics"><Metric label="Project sales" value={money(projectRevenue)} change={projectSalesLoading ? 'Loading all branches…' : `${projectSales.length} recorded transactions`} /><Metric label="Projects" value={String(workspaces.length)} change="Shared catalog workspace" /><Metric label="Branches" value={String(workspaces.reduce((sum, project) => sum + project.branches.length, 0))} change="Stock and ticket scope" /><Metric label="Active register" value={activeBranch?.station_code || 'POS-01'} change={`${activeProject?.name || businessName} · ${activeBranch?.name || 'Main branch'}`} /></div>}
      <div className="workspace-project-list">{workspaces.map(project => <div className="panel workspace-project" key={project.id}>
        <div className="panel-head"><div><h3>{project.name}</h3><span>{project.currency} · VAT {project.vat_rate}%</span></div><b>{project.id === activeWorkspace.projectId ? 'ACTIVE PROJECT' : 'PROJECT'}</b></div>
        <div className="workspace-branches">{project.branches.map(branch => {
          const branchSales = projectSales.filter(sale => sale.branch_id === branch.id)
          const branchRevenue = branchSales.reduce((sum, sale) => sum + Number(sale.total || 0), 0)
          return <div className="workspace-branch" key={branch.id}><div><strong>{branch.name}</strong><small>{branch.station_code}</small></div><span>{canManage ? `${branchSales.length} sales · ${money(branchRevenue)}` : branch.id === activeWorkspace.branchId ? 'Assigned register' : 'Branch register'}</span><button disabled={branch.id === activeWorkspace.branchId || !canManage} onClick={() => switchWorkspace(project.id, branch.id)}>Switch</button></div>
        })}</div>
      </div>)}</div>
      {canManage && <div className="panel shared-catalog"><div className="panel-head"><h3>Shared catalog</h3><span>{activeBranch?.name || 'Current branch'}</span></div>{catalogLoading ? <p>Loading catalog…</p> : catalogProducts.filter(product => !product.linked).length ? catalogProducts.filter(product => !product.linked).map(product => <div className="shared-catalog-item" key={product.id}><div><strong>{product.name}</strong><small>{product.sku || product.barcode || 'No SKU'} · {product.category}</small></div><strong>{money(product.price)}</strong><button onClick={() => requestManagerApproval({ type: 'link-catalog', product })}>Add to branch</button></div>) : <p>Every catalog item is already linked to this branch.</p>}</div>}
      <p className="finance-notice">Catalog items are shared across projects; branch prices and stock are separate. Payment providers, eTIMS, transfers, and server-enforced user assignments still require production services.</p>
    </section>
  }

  const renderAi = () => (
    <section className="page-view ai-view"><div className="page-head"><div><small>TAJIRI BUSINESS INSIGHTS</small><h1>Business assistant</h1><p>Answers based on your recorded sales and current inventory</p></div><span className={`ai-live ${apiOnline ? '' : 'offline'}`}>● {apiOnline ? 'Database connected' : 'Database offline'}</span></div>
      <div className="ai-layout"><div className="ai-chat"><div className="ai-message"><div>✦</div><p>Ask about recorded sales, gross profit, or stock. I’ll only use information saved in this POS.</p></div>{aiResponse && <div className="ai-message"><div>✦</div><p>{aiResponse}</p></div>}<form className="ai-input" onSubmit={askAssistant}><input value={aiQuestion} onChange={event => setAiQuestion(event.target.value)} placeholder="e.g. What were today's sales?" /><button type="submit">Ask</button></form></div><div className="ai-insights"><h3>Stock attention</h3>{products.filter(product => product.stock <= posSettings.lowStockThreshold).length ? products.filter(product => product.stock <= posSettings.lowStockThreshold).map(product => <Insight key={product.id} title={product.name} text={product.stock ? `${product.stock} remaining` : 'Out of stock'} />) : <p>No low-stock products to flag.</p>}</div></div>
    </section>
  )

  const renderView = () => {
    if (view === 'sales') return renderSales()
    if (view === 'dashboard') return renderDashboard()
    if (view === 'inventory' && !isPro) return <section className="page-view pro-feature-page"><div className="pro-feature-card"><small>TAJIRI PRO</small><h1>Inventory is a Pro feature</h1><p>Upgrade for stock controls, low-stock alerts, branch stock, and inventory valuation.</p><strong>KSh 100 / month</strong><button className="primary" onClick={() => { setSettingsTab('subscription'); setModal({ type: 'settings' }) }}>View Pro plan</button></div></section>
    if (view === 'branches' && !isPro) return <section className="page-view pro-feature-page"><div className="pro-feature-card"><small>TAJIRI PRO</small><h1>Branches require Pro</h1><p>Add multiple locations and manage branch stock with one KSh 100 monthly plan.</p><strong>KSh 100 / month</strong><button className="primary" onClick={() => { setSettingsTab('subscription'); setModal({ type: 'settings' }) }}>View Pro plan</button></div></section>
    if (view === 'products') return renderTableView('Products','Manage catalog, pricing and stock',[])
    if (view === 'inventory') return renderInventory()
    if (view === 'finance') return renderFinance()
    if (view === 'customers') return <section className="page-view">
      <div className="page-head"><div><small>CUSTOMER RELATIONS</small><h1>Customers</h1><p>Profiles, tiering, loyalty, and credit limits</p></div><button className="primary" onClick={() => setModal({ type: 'customer-profile' })}>＋ Add customer</button></div>
      {customers.length ? <div className="data-table">
        <div className="table-row table-title"><span>Name</span><span>Phone</span><span>Tier</span><span>Credit limit</span><span>Balance</span></div>
        {customers.map(customer => <button type="button" className="table-row" key={customer.id} onClick={() => setModal({ type: 'customer-profile', customer })}><strong>{customer.name}</strong><span>{customer.phone || '—'}</span><span>{customer.tier || 'Retail'}</span><span>{money(customer.credit_limit || 0)}</span><strong>{money(customer.credit_balance || 0)}</strong></button>)}
      </div> : <div className="empty-state"><strong>No customers yet</strong><span>Add a customer profile to start tracking credit and loyalty.</span></div>}
    </section>
    if (view === 'employees') return canManageEmployees
      ? renderTableView('Employees','Create and manage manager and cashier sign-in accounts',[])
      : renderDashboard()
    if (view === 'orders') return <section className="page-view"><div className="page-head"><div><small>SALES</small><h1>Held orders</h1><p>Resume parked sales and review offline receipts</p></div></div>{held.length ? held.map(o => <button className="held-card" key={o.id} onClick={() => { setCart(o.cart); setDiscount(o.discount || 0); setHeld(prev => prev.filter(x => x.id !== o.id)); setCurrentOrderNumber(o.number); setView('sales') }}><strong>Order #{o.number}</strong><span>{o.customer}</span><span>{o.cart.length} items</span><b>{money(o.cart.reduce((s,i)=>s+i.price*i.qty,0))}</b></button>) : <div className="empty-state"><strong>No held orders</strong><span>Park an active sale with F9</span></div>}
      {queuedSales.length > 0 && <div className="panel offline-queue"><div className="panel-head"><div><h3>Offline sales queue</h3><span>{queuedSales.length} receipt{queuedSales.length === 1 ? '' : 's'} saved on this device</span></div><button type="button" onClick={retryQueuedSales} disabled={!apiOnline && !navigator.onLine}>Retry sync</button></div>{queuedSales.map(entry => <div className="offline-queue-row" key={entry.sale.id}><div><strong>Receipt #{entry.receipt.number} · {money(entry.receipt.total)}</strong><small>{entry.receipt.customer} · {new Date(entry.created_at).toLocaleString('en-KE')}</small>{entry.error && <small className="offline-queue-error">{entry.error}</small>}</div><span className={`offline-queue-status ${entry.status}`}>{entry.status === 'needs_review' ? 'Needs review' : 'Sync pending'}</span></div>)}</div>}
    </section>
    if (view === 'branches') return renderBranches()
    if (view === 'reports') return <section className="page-view"><div className="page-head"><div><small>REPORTS</small><h1>Reports</h1><p>Export completed sales and current inventory</p></div></div><div className="report-grid">{['Sales summary','Profit & loss','VAT report','M-Pesa reconciliation','Inventory valuation','Employee performance'].map(name => <button className="report-card" key={name} onClick={() => exportReport(name)}><span>▥</span><strong>{name}</strong><small>Download CSV</small></button>)}</div><div className="panel recent-sales"><div className="panel-head"><h3>Recent sales</h3><span>{sales.length} recorded</span></div>{sales.length ? <div className="data-table"><div className="table-row table-title"><span>Receipt</span><span>Date</span><span>Cashier</span><span>Payment</span><span>Total</span></div>{sales.slice(0, 20).map(sale => <div className="table-row" key={sale.id}><strong>#{sale.number}</strong><span>{new Date(sale.created_at).toLocaleString('en-KE')}</span><span>{sale.cashier || 'Unknown'}</span><span>{sale.payment}</span><strong>{money(sale.total)}</strong></div>)}</div> : <div className="empty-state"><strong>No sales recorded yet</strong><span>Completed sales will show here</span></div>}</div></section>
    if (view === 'ai') return renderAi()
    if (view === 'help') return <section className="page-view help-page">
      <div className="page-head"><div><small>TAJIRI POS</small><h1>Help & About</h1><p>Quick guidance for running your register.</p></div></div>
      <div className="help-grid">
        <article className="panel help-about"><small>ABOUT THIS POS</small><h2>Tajiri POS</h2><p>A point-of-sale workspace for checkout, stock control, branches, employees, and sales reporting.</p><div className="help-owner"><span>Business owner</span><strong>Dan Onyango</strong></div><small>Currency and tax are configured for your business in Settings.</small></article>
        <article className="panel"><small>QUICK START</small><h2>Make a sale</h2><ol><li>Choose the correct branch and register.</li><li>Search or scan a barcode to add products.</li><li>Review quantities, discounts, VAT, and payment details.</li><li>Complete payment and keep or print the receipt.</li></ol></article>
        <article className="panel"><small>MANAGE YOUR STORE</small><h2>Stock, team & reports</h2><ul><li>Use <strong>Products</strong> to update the catalog and prices.</li><li>Use <strong>Inventory</strong> to record stock changes.</li><li>Use <strong>Employees</strong> and <strong>Branches</strong> to manage access and locations.</li><li>Use <strong>Dashboard</strong> and <strong>Reports</strong> to review business activity.</li></ul></article>
        <article className="panel"><small>OFFLINE & SECURITY</small><h2>Use on your device</h2><ul><li>Install Tajiri POS from your browser menu to add it to your device.</li><li>After a successful first sign-in, a saved device PIN can unlock that device.</li><li>New devices still require the account email and password.</li><li>Saved offline sales sync when internet returns; rejected sales remain in Orders for review.</li></ul><button className="primary" type="button" onClick={installApp}>{deferredInstallPrompt ? 'Install app' : 'Install on this device'}</button>{installInstructionsOpen && <p className="install-help-copy">{installInstructions}</p>}<button className="quiz-reset-button" type="button" onClick={resetQuiz}>Reset onboarding quiz</button></article>
      </div>
      <div className="panel app-update-panel"><div><small>APP VERSION</small><h2>Keep Tajiri up to date</h2><p>Check for the latest register features and fixes. When an update is found, Tajiri will refresh after installation.</p>{updateCheckStatus && <span role="status">{updateCheckStatus}</span>}{updateCheckError && <span className="auth-error" role="alert">{updateCheckError}</span>}</div><button className="primary" type="button" onClick={checkForAppUpdates}>{updateCheckStatus.startsWith('Checking') ? 'Checking…' : 'Check for updates'}</button></div>
    </section>
    return renderDashboard()
  }

  if (!quizPassed) {
    const currentQuestion = quizQuestions[quizIndex]
    return <main className="onboarding-screen">
      <section className="onboarding-card" aria-labelledby="onboarding-title">
        <header className="onboarding-header">
          <div className="onboarding-brand-mark">T</div>
          <div><small>TAJIRI POS · QUICK START</small><h1 id="onboarding-title">Welcome to Tajiri POS</h1></div>
          {!isInstalledPwa() && <button className="onboarding-install" type="button" onClick={installApp}>{deferredInstallPrompt ? 'Install app' : 'Install help'}</button>}
        </header>
        <p className="onboarding-intro"><strong>{getWelcomeGreeting()}!</strong> Answer both register basics questions correctly. A wrong answer restarts the quiz.</p>
        {installInstructionsOpen && <p className="onboarding-install-help">{installInstructions}</p>}
        {quizLoading ? <p className="onboarding-status" role="status">Loading onboarding questions…</p>
          : quizError ? <div className="onboarding-feedback" role="alert"><p>{quizError}</p><button className="onboarding-primary" type="button" onClick={() => { setQuizLoading(true); setQuizError(''); setQuizLoadAttempt(attempt => attempt + 1) }}>Retry loading questions</button></div>
            : currentQuestion && <div className="onboarding-question">
                <p className="onboarding-progress">Question {quizIndex + 1} of {quizQuestions.length}</p>
                <div className="onboarding-progress-track" aria-label={`Quiz progress: ${quizIndex + 1} of ${quizQuestions.length}`}>
                  <span style={{ width: `${((quizIndex + 1) / quizQuestions.length) * 100}%` }} />
                </div>
                <h2>{currentQuestion.q}</h2>
                <div className="onboarding-options">{currentQuestion.options.map(option => <button className="onboarding-option" key={option} type="button" onClick={() => answerQuizQuestion(option)}>{option}</button>)}</div>
              </div>}
      </section>
    </main>
  }

  if (!authReady && !session) return <div className={`auth-screen theme-${theme}`}><div className="auth-card"><h1>Preparing register…</h1><p>Checking Supabase authentication</p></div></div>

  if (session?.must_change_password) return (
    <div className={`auth-screen theme-${theme}`} style={{ '--auth-bg': `url(${heroImage})` }}>
      <form className="auth-card" onSubmit={changeTemporaryPassword}>
        <div className="auth-card-top"><span className="auth-status-dot" /><span>ACCOUNT SECURITY</span></div>
        <small>TEMPORARY PASSWORD</small>
        <h1>Choose a new password</h1>
        <p>Your administrator created a temporary password. Change it before using the register.</p>
        <label>New password<span className="auth-input password-input"><i>•</i><input name="newPassword" type={showTemporaryPassword ? 'text' : 'password'} autoComplete="new-password" minLength="10" pattern="(?=.*[A-Za-z])(?=.*[0-9]).{10,}" placeholder="At least 10 characters" required /><button type="button" className="password-toggle" aria-label={showTemporaryPassword ? 'Hide password' : 'Show password'} onClick={() => setShowTemporaryPassword(value => !value)}>{showTemporaryPassword ? '◉' : '◎'}</button></span></label>
        {passwordChangeError && <p className="auth-error">{passwordChangeError}</p>}
        <button className="auth-primary" type="submit">Update password</button>
      </form>
    </div>
  )

  if (session && pinSetupUser) return (
    <div className={`auth-screen theme-${theme}`} style={{ '--auth-bg': `url(${heroImage})` }}>
      <div className="auth-brand"><div className="auth-brand-mark">T<span /></div><div className="auth-eyebrow"><span />TAJIRI BUSINESS OS</div><strong>Secure this device.</strong><p>Choose a local register PIN. It unlocks only this device and does not replace your account password on other devices.</p></div>
      <form className="auth-card" onSubmit={finishDevicePinSetup}>
        <div className="auth-card-top"><span className="auth-status-dot" /><span>DEVICE SETUP</span></div>
        <small>REGISTER SECURITY</small><h1>Create your device PIN</h1>
        <label>New PIN<input name="devicePin" type="password" inputMode="numeric" pattern="[0-9]*" maxLength="6" autoComplete="new-password" placeholder="4–6 digits" required /></label>
        <label>Confirm PIN<input name="confirmDevicePin" type="password" inputMode="numeric" pattern="[0-9]*" maxLength="6" autoComplete="new-password" placeholder="Enter it again" required /></label>
        {pinSetupError && <p className="auth-error">{pinSetupError}</p>}
        <button className="auth-primary" type="submit">Save PIN on this device</button>
      </form>
    </div>
  )

  if (!session || locked) return (
    <div className={`auth-screen theme-${theme}`} style={{ '--auth-bg': `url(${heroImage})` }}>
      <div className="auth-brand">
        <div className="auth-brand-mark">T<span /></div>
        <div className="auth-eyebrow"><span />TAJIRI BUSINESS OS</div>
        <strong>Karibu.<br />Every sale, accounted.</strong>
        <span>REGISTER POS-01 • KSh • {vatRate}% VAT</span>
        <p>Move faster at checkout, stay in control of stock, and keep every transaction in sight.</p>
        <div className="auth-benefits">
          <span><b>•</b> Fast checkout</span>
          <span><b>•</b> Live stock</span>
          <span><b>•</b> Clear reports</span>
        </div>
      </div>
      {locked ? redirectNotice ? <div className="auth-card register-redirect-card"><RegisterRedirectNotice
        registerLabel={`REGISTER POS-01 • KSh • ${vatRate}% VAT`}
        message={redirectNotice.message}
        timedOut={redirectTimedOut}
        onRetry={retryRegisterRedirect}
      /></div> : pinFallbackToPassword ? <form className="auth-card" onSubmit={verifyPasswordAfterPinFailure}>
        <div className="auth-avatar">{session?.actor || 'JM'}</div><small>PIN NOT ACCEPTED</small><h1>Verify your password</h1>
        <p>Enter the account password to continue. The register stays locked until it is verified.</p>
        <label>Email<span className="auth-input"><i>@</i><input name="email" type="email" value={session?.email || ''} autoComplete="username" readOnly required /></span></label>
        <label>Password<span className="auth-input password-input"><i>•</i><input name="password" type={showFallbackPassword ? 'text' : 'password'} autoComplete="current-password" placeholder="Enter account password" required /><button type="button" className="password-toggle" aria-label={showFallbackPassword ? 'Hide password' : 'Show password'} onClick={() => setShowFallbackPassword(value => !value)}>{showFallbackPassword ? '◉' : '◎'}</button></span></label>
        {authError && <p className="auth-error">{authError}</p>}<button className="auth-primary" type="submit">Verify password and unlock</button>
        <button className="auth-link" type="button" onClick={() => { setPinFallbackToPassword(false); setPin(''); setAuthError('') }}>Try PIN again</button>
      </form> : <form className="auth-card pin-card" onSubmit={unlock}>
        <div className="auth-avatar">{session?.actor || 'JM'}</div><small>REGISTER LOCKED</small><h1>Enter your PIN</h1>
        <input className="pin-input" type="password" inputMode="numeric" pattern="[0-9]*" maxLength="6" value={pin} onChange={e => setPin(e.target.value.replace(/\D/g,''))} placeholder="••••" autoFocus />
        <div className="pin-keypad" aria-label="On-screen PIN keypad">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'backspace'].map(key => (
            <button
              type="button"
              key={key}
              aria-label={key === 'clear' ? 'Clear PIN' : key === 'backspace' ? 'Delete last PIN digit' : `Enter ${key}`}
              onClick={() => updatePinFromKeypad(key)}
            >
              {key === 'clear' ? 'Clear' : key === 'backspace' ? '⌫' : key}
            </button>
          ))}
        </div>
        {authError && <p className="auth-error">{authError}</p>}<button className="auth-primary" type="submit">Unlock register</button>
        <button className="auth-link" type="button" onClick={logout}>Use email and password instead</button>
      </form> : <form className="auth-card" onSubmit={authMode === 'signup' ? signup : login}>
        <div className="auth-card-top"><span className="auth-status-dot" /><span>{authMode === 'signup' ? 'NEW STORE' : 'STORE ACCESS'}</span></div>
        <small>{authMode === 'signup' ? 'CREATE BUSINESS ACCOUNT' : 'WELCOME BACK'}</small>
        <h1>{authMode === 'signup' ? 'Set up Tajiri POS' : 'Sign in to your store'}<span className="auth-heading-accent" /></h1>
        {authMode === 'signup' && <p className="auth-privacy-note">By creating an account, you allow the Tajiri platform administrator to access and review business data for support and operations. This access is read-only; it does not allow the administrator to record sales or change your business settings.</p>}
        {authMode === 'signup' && <>
          <label>Business name<input name="business" placeholder="Tajiri Minimart" required /></label>
          <label>Phone number<span className="auth-input"><i>☎</i><input name="phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="0712 345 678 or 254712345678" required /></span></label>
          <fieldset className="selling-mode-picker"><legend>What are you selling?</legend><div>{sellingModes.map(mode => <button type="button" key={mode.id} className={signupMode === mode.id ? 'selected' : ''} onClick={() => setSignupMode(mode.id)}><strong>{mode.label}</strong><small>{mode.profile}</small></button>)}</div></fieldset>
        </>}
        <label>Email<span className="auth-input"><i>@</i><input name="email" type="email" placeholder="you@example.com" autoComplete="email" required /></span></label>
        <label>Password<span className="auth-input password-input"><i>•</i><input name="password" type={showLoginPassword ? 'text' : 'password'} placeholder={authMode === 'signup' ? 'At least 10 characters' : 'Enter password'} autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'} required /><button type="button" className="password-toggle" aria-label={showLoginPassword ? 'Hide password' : 'Show password'} onClick={() => setShowLoginPassword(value => !value)}>{showLoginPassword ? '◉' : '◎'}</button></span></label>
        {authMode === 'signup' && <label>Manager PIN<span className="auth-input"><i>#</i><input name="managerPin" inputMode="numeric" maxLength="6" placeholder="4–6 digits" required /></span></label>}
        {authError && <p className="auth-error">{authError}</p>}<button className="auth-primary" type="submit">{authMode === 'signup' ? 'Create account' : 'Sign in'}</button>
        {authMessage && <p className="auth-message">{authMessage}</p>}
        <button className="auth-link" type="button" onClick={() => { setAuthError(''); setAuthMessage(''); setAuthMode(authMode === 'signup' ? 'login' : 'signup') }}>{authMode === 'signup' ? 'Already have an account? Sign in' : 'New owner? Create a business account'}</button>
        {authMode === 'login' && <div className="demo-users"><span className="auth-security-icon">◆</span><span>Protected store access</span></div>}
      </form>}
      {showInstallPrompt && <section className="install-nudge" aria-label="Install Tajiri POS">
        <div><strong>Install Tajiri POS?</strong><p>{installInstructionsOpen ? installInstructions : 'Add Tajiri to your device for quick access. The register saves its app shell for offline use.'}</p></div>
        <button type="button" className="install-nudge-primary" onClick={installApp}>{deferredInstallPrompt ? 'Install app' : 'Install on this device'}</button>
        <button type="button" className="install-nudge-dismiss" onClick={dismissInstallPrompt}>Not now</button>
      </section>}
    </div>
  )

  const editingEmployee = modal?.type === 'employee' ? modal.employee || null : null

  return <div className={`tajiri-app theme-${theme}${dark ? ' dark' : ''}${view === 'sales' ? ' register-active' : ''}`}>
    <aside className="sidebar"><div className="brand"><div>T</div><span>{activeBusinessName}</span>{isPro ? <em className="brand-pro">PRO</em> : <em className="brand-free">FREE</em>}</div>
      <nav>{nav.filter(([id]) => (id !== 'employees' || canManageEmployees) && (id !== 'inventory' || isPro)).map(([id, icon, label]) => <button key={id} className={view === id ? 'nav active' : 'nav'} onClick={() => setView(id)}><span>{icon}</span><b>{label}</b>{id === 'orders' && held.length > 0 && <em>{held.length}</em>}</button>)}</nav>
      <div className="sidebar-bottom">
        <button className="nav" onClick={openSettings}><span>⚙</span><b>Settings</b></button>
        <button className="nav" onClick={logout}><span>↪</span><b>Sign out</b></button>
        <div className="profile profile-lock" onClick={() => { logEvent('auth.pin_lock', { status: 'locked' }); lockScreen('Register locked') }}>
          <div className="avatar">{session.actor}</div>
          <div><strong>{session.name || 'Operator'}</strong><small>{session.role || 'Operator'} • POS-01</small></div>
        </div>
      </div>
    </aside>
    <main className="main"><header className="topbar"><div><small>{activeBusinessName.toUpperCase()}</small><h1>{view === 'sales' ? (posSettings.sellingMode === 'restaurant' ? 'New Ticket' : 'New Sale') : nav.find(n => n[0] === view)?.[2] || 'Dashboard'}</h1></div><div className="top-actions"><button className="hold" type="button" onClick={() => setModal({ type: 'shift-open' })}>{activeShift ? 'Shift open' : 'Open shift'}</button><div className="workspace-switcher"><select aria-label="Active project" value={activeWorkspace.projectId} disabled={!isPlatformAdmin && !['owner', 'manager', 'admin'].includes(String(session.role).toLowerCase())} onChange={event => {
      const project = workspaces.find(item => item.id === event.target.value)
      if (project?.branches[0]) switchWorkspace(project.id, project.branches[0].id)
    }}>{workspaces.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}</select><select aria-label="Active branch" value={activeWorkspace.branchId} disabled={!isPlatformAdmin && !['owner', 'manager', 'admin'].includes(String(session.role).toLowerCase())} onChange={event => switchWorkspace(activeWorkspace.projectId, event.target.value)}>{(activeProject?.branches || []).map(branch => <option key={branch.id} value={branch.id}>{branch.name} · {branch.station_code}</option>)}</select></div><button className="hold" onClick={holdOrder}>Ⅱ Hold <kbd>F9</kbd></button><button className={`sync ${apiOnline ? '' : 'offline'}`} onClick={() => queuedSales.length && setView('orders')} title={queuedSales.length ? 'View offline sales' : 'Connection status'}>● {queuedSales.length ? `${queuedSales.length} pending` : apiOnline ? 'Synced' : 'Offline'}</button><button className="settings-button" title="Settings" onClick={openSettings}>⚙ <span>Settings</span></button><button className="bell" title="Lock register" onClick={() => { logEvent('auth.pin_lock', { status: 'locked' }); lockScreen('Register locked') }}>♢</button></div></header>{renderView()}</main>

    <nav className="mobile-bottom-nav" aria-label="Primary navigation">
      {nav.filter(([id]) => ['sales', 'dashboard', 'orders', 'products', 'inventory', 'help'].includes(id)).map(([id, icon, label]) => (
        <button type="button" key={id} className={view === id ? 'active' : ''} onClick={() => setView(id)}>
          <span>{icon}</span><b>{label}</b>
        </button>
      ))}
    </nav>

    {redirectNotice && <div className="register-redirect-overlay">
      <RegisterRedirectNotice
        registerLabel={`REGISTER POS-01 • KSh • ${vatRate}% VAT`}
        message={redirectNotice.message}
        timedOut={redirectTimedOut}
        onRetry={retryRegisterRedirect}
      />
    </div>}

    {paymentOpen && <div className="modal-backdrop"><div className="modal payment-modal"><button className="modal-close" onClick={() => setPaymentOpen(false)}>×</button><small>CHECKOUT</small><h2>Complete payment</h2><div className="due"><span>Amount due</span><strong>{money(total)}</strong></div><div className="payment-options">{paymentMethods.map(p => <button key={p} className={payment === p ? 'active' : ''} onClick={() => setPayment(p)}>{p}</button>)}</div>
      {payment === 'Cash' && <div className="payment-fields"><label>Cash received</label><input type="number" min="0" step="0.01" value={cashReceived} onChange={e => setCashReceived(e.target.value)} placeholder="Enter amount" /><div className="tenders">{['Exact','100','500','1000'].map(v => <button key={v} type="button" onClick={() => setCashReceived(v === 'Exact' ? String(total) : v)}>{v}</button>)}</div>{cashReceived && Number(cashReceived) >= total && <small>Change: {money(Number(cashReceived) - total)}</small>}</div>}
      {payment === 'M-Pesa' && <div className="payment-fields"><label>M-Pesa phone number</label><input inputMode="tel" value={mpesaPhone} onChange={e => setMpesaPhone(e.target.value.replace(/[^\d]/g,''))} placeholder="2547XXXXXXXX" /><small>STK Push payment goes to Buy Goods till 6475866.</small></div>}
      {payment === 'Card' && <div className="payment-fields"><label>Card authorization reference</label><input value={cardReference} onChange={e => setCardReference(e.target.value)} placeholder="Enter terminal approval code" /></div>}
      {payment === 'Split' && <div className="payment-fields split-fields"><label>Split payment</label><div><input aria-label="Cash portion" type="number" min="0" step="0.01" value={splitCash} onChange={e => setSplitCash(e.target.value)} placeholder="Cash amount" /><input aria-label="Other portion" type="number" min="0" step="0.01" value={splitOther} onChange={e => setSplitOther(e.target.value)} placeholder="Other amount" /></div><select value={splitMethod} onChange={e => setSplitMethod(e.target.value)}><option>M-Pesa</option><option>Card</option></select>{splitMethod === 'M-Pesa' && <input inputMode="tel" value={mpesaPhone} onChange={e => setMpesaPhone(e.target.value.replace(/[^\d]/g,''))} placeholder="M-Pesa phone 2547XXXXXXXX" />}<input value={cardReference} onChange={e => setCardReference(e.target.value)} placeholder={splitMethod === 'Card' ? 'Card authorization reference' : 'Optional split reference'} /><small>Amounts must total {money(total)}. M-Pesa split prompts route to Buy Goods till 6475866; card portions remain manual.</small></div>}
      {payment === 'Card' && <p className="payment-note">This records an externally completed card payment. No card terminal is connected.</p>}
      <button className="complete" disabled={savingSale} onClick={completeSale}>{savingSale ? 'Saving sale…' : `Complete ${payment} payment`}</button></div></div>}

    {modal && <div className="modal-backdrop"><div className={`modal edit-modal${modal.type === 'settings' ? ' settings-modal' : ''}`}><button className="modal-close" onClick={() => setModal(null)}>×</button>
      {modal.type === 'receipt' && <div className="receipt-screen"><small>PAYMENT COMPLETE</small><h2>Sale receipt</h2><div className="receipt-print"><header><strong>{businessName}</strong><span>POS-01 • Tax invoice</span></header><div className="receipt-meta"><span>Receipt: #{modal.sale.number}</span><span>{new Date(modal.sale.created_at).toLocaleString('en-KE')}</span><span>Customer: {modal.sale.customer}</span><span>Payment: {modal.sale.payment}</span></div><div className="receipt-lines">{modal.sale.items.map((item, index) => <div key={`${item.product_id}-${index}`}><span>{item.name} × {item.quantity}</span><strong>{money(item.subtotal)}</strong></div>)}</div><div className="receipt-totals"><div><span>Subtotal</span><strong>{money(modal.sale.subtotal)}</strong></div><div><span>Discount</span><strong>- {money(modal.sale.discount)}</strong></div><div><span>VAT</span><strong>{money(modal.sale.vat)}</strong></div><div className="receipt-total"><span>Total paid</span><strong>{money(modal.sale.total)}</strong></div>{modal.sale.change > 0 && <div><span>Change</span><strong>{money(modal.sale.change)}</strong></div>}</div><footer>Thank you for shopping with us.</footer></div><div className="receipt-actions"><button type="button" onClick={() => setModal({ type: 'return', sale: modal.sale })}>Void / refund</button><button type="button" className="complete" onClick={() => window.print()}>Print receipt</button><button type="button" onClick={() => setModal(null)}>Done</button></div></div>}
      {modal.type === 'return' && <><small>VOID / RETURN</small><h2>Record sale return</h2><form onSubmit={processReturn}><div className="form-grid"><label>Action<select name="type" defaultValue="refund"><option value="refund">Refund</option><option value="exchange">Exchange</option><option value="void">Void</option></select></label><label>Amount (KSh)<input name="amount" type="number" min="0" step="0.01" defaultValue={modal.sale?.total || 0} required /></label><label>Reason<input name="reason" maxLength="240" placeholder="Required reason code or explanation" required /></label></div><p className="settings-help">Manager authorization is required for completed-sale returns. This records the return and audit event; item restocking may require an inventory adjustment.</p><div className="form-actions"><button type="button" onClick={() => setModal(null)}>Cancel</button><button type="submit" className="danger-btn">Record return</button></div></form></>}
      {modal.type === 'manager-approval' && <><small>MANAGER APPROVAL</small><h2>Catalog change approval</h2><form className="settings-unlock" onSubmit={approveManagerAction}><p>A manager PIN is required to edit products, adjust stock, or link shared catalog items.</p><label>Manager PIN<input type="password" inputMode="numeric" autoComplete="one-time-code" maxLength="6" value={overridePin} onChange={event => setOverridePin(event.target.value.replace(/\D/g, ''))} /></label>{settingsError && <p className="auth-error">{settingsError}</p>}<button type="submit" className="complete">Approve change</button><small>Local PIN gate only; production approvals must be enforced by the server.</small></form></>}
      {modal.type === 'product' && <><small>{modal.product ? 'EDIT PRODUCT' : 'NEW PRODUCT'}</small><h2>{modal.product ? 'Edit product' : 'Add product'}</h2><form onSubmit={saveProduct}><div className="form-grid"><label>Product name<input name="name" defaultValue={modal.product?.name || ''} required /></label><label>Category<select name="category" defaultValue={modal.product?.category || 'Groceries'}><option>Groceries</option><option>Beverages</option><option>Snacks</option><option>Personal care</option><option>Custom items</option></select></label><label>Buying price<input name="cost" type="number" defaultValue={modal.product?.cost || 0} /></label><label>Selling price<input name="price" type="number" defaultValue={modal.product?.price || 0} required /></label><label>Tax rate (%)<input name="taxRate" type="number" min="0" max="100" step="0.1" placeholder={`Project default (${vatRate}%)`} defaultValue={modal.product?.taxRate ?? ''} /></label><label>Stock quantity<input name="stock" type="number" step={posSettings.sellingMode === 'weight' ? '0.001' : '1'} defaultValue={modal.product?.stock || 0} /></label><label>SKU<input name="sku" defaultValue={modal.product?.sku || ''} /></label><label>Barcode<input name="barcode" defaultValue={modal.product?.barcode || ''} /></label></div><div className="form-actions">{modal.product && <button type="button" className="danger-btn" onClick={() => deleteProduct(modal.product.id)}>Deactivate</button>}<button type="button" onClick={() => setModal(null)}>Cancel</button><button type="submit" className="primary">Save changes</button></div></form></>}
      {modal.type === 'stock-adjustment' && <><small>INVENTORY</small><h2>Adjust stock</h2><form onSubmit={saveStockAdjustment}><div className="form-grid"><label>Product<select name="productId" required defaultValue=""><option value="" disabled>Select product</option>{products.map(product => <option key={product.id} value={product.id}>{product.name} ({product.stock} in stock)</option>)}</select></label><label>Adjustment quantity<input name="adjustment" type="number" step={posSettings.sellingMode === 'weight' ? '0.001' : '1'} placeholder="Use a negative number to remove stock" required /></label><label>Reason<input name="reason" placeholder="Delivery, correction, return…" required /></label></div><div className="form-actions"><button type="button" onClick={() => setModal(null)}>Cancel</button><button type="submit" className="primary">Save adjustment</button></div></form></>}
      {modal.type === 'customer' && <><small>CUSTOMERS</small><h2>Select customer</h2><div className="customer-list"><button onClick={() => { setCustomer('Walk-in customer'); setModal(null) }}><span>♙</span><div><strong>Walk-in customer</strong><small>No customer details</small></div><b>›</b></button>{customers.map(profile => <button key={profile.id} onClick={() => { setCustomer(profile.name); setModal(null) }}><span>♙</span><div><strong>{profile.name}</strong><small>{profile.phone || 'No phone'} · {profile.tier || 'Retail'}</small></div><b>›</b></button>)}</div><button type="button" className="primary" onClick={() => setModal({ type: 'customer-profile' })}>＋ Add customer</button></>}
      {modal.type === 'customer-profile' && <><small>CUSTOMER PROFILE</small><h2>{modal.customer ? 'Edit customer' : 'New customer'}</h2><form onSubmit={saveCustomerProfile}><div className="form-grid"><label>Customer name<input name="name" defaultValue={modal.customer?.name || ''} required /></label><label>Phone<input name="phone" inputMode="tel" defaultValue={modal.customer?.phone || ''} /></label><label>Email<input name="email" type="email" defaultValue={modal.customer?.email || ''} /></label><label>Tier<select name="tier" defaultValue={modal.customer?.tier || 'Retail'}>{['Retail','Silver','Gold','VIP','Wholesale'].map(tier => <option key={tier}>{tier}</option>)}</select></label><label>Credit limit (KSh)<input name="creditLimit" type="number" min="0" step="0.01" defaultValue={modal.customer?.credit_limit || 0} /></label><label>Tags<input name="tags" defaultValue={(modal.customer?.tags || []).join(', ')} placeholder="birthday, wholesale, repeat" /></label></div><div className="form-actions"><button type="button" onClick={() => setModal(null)}>Cancel</button><button type="submit" className="primary">Save customer</button></div></form></>}
      {modal.type === 'shift-open' && <><small>REGISTER SHIFT</small><h2>Open a shift</h2><form onSubmit={openShift}><div className="form-grid"><label>Opening float (KSh)<input name="openingFloat" type="number" min="0" step="0.01" defaultValue="0" required /></label></div><p className="settings-help">Opening cash will be recorded for the active branch and POS station.</p><div className="form-actions"><button type="button" onClick={() => setModal(null)}>Cancel</button><button type="submit" className="primary">Open shift</button></div></form></>}
      {modal.type === 'custom-item' && <><small>AD-HOC SALE</small><h2>Add custom item</h2><form onSubmit={addCustomItem}><div className="form-grid"><label>Item name<input name="name" autoFocus maxLength="120" required /></label><label>Unit price<input name="price" type="number" min="0.01" step="0.01" required /></label><label>Tax rate (%)<input name="taxRate" type="number" min="0" max="100" step="0.1" defaultValue={vatRate} required /></label></div><label className="custom-save-catalog"><input name="saveToCatalog" type="checkbox" /> Save this item to the shared catalog for future sales</label><p className="settings-help">One-time custom items do not change inventory. The selected tax rate is used for this line.</p><div className="form-actions"><button type="button" onClick={() => setModal(null)}>Cancel</button><button type="submit" className="primary">Add to cart</button></div></form></>}
      {modal.type === 'employee' && <><small>EMPLOYEE MANAGEMENT</small><h2>{editingEmployee ? 'Edit employee account' : 'Create employee account'}</h2><form onSubmit={saveEmployee}><div className="form-grid"><label>Employee name<input name="name" defaultValue={editingEmployee?.name || ''} required /></label><label>Email<input name="email" type="email" autoComplete="email" defaultValue={editingEmployee?.email || ''} required /></label><label>Role<select name="role" defaultValue={editingEmployee?.role || 'cashier'}><option value="cashier">Cashier</option><option value="manager">Manager</option></select></label><label>Default branch<select name="branchId" defaultValue={editingEmployee?.branchId || activeWorkspace.branchId} required>{(activeProject?.branches || []).map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label><label>Status<select name="status" defaultValue={editingEmployee?.status || 'Active'}><option>Active</option><option>Inactive</option></select></label><label>{editingEmployee ? 'New temporary password (optional)' : 'Temporary password'}<input name="temporaryPassword" type="password" autoComplete="new-password" minLength="10" pattern="(?=.*[A-Za-z])(?=.*[0-9]).{10,}" title="At least 10 characters with a letter and a number" required={!editingEmployee} /></label></div><p className="settings-help">New accounts and password resets must change this temporary password at first sign-in. Branch is the default location; project roles are enforced by Supabase.</p><div className="form-actions"><button type="button" onClick={() => setModal(null)}>Cancel</button><button type="submit" className="primary" disabled={employeeSaving}>{employeeSaving ? 'Saving…' : editingEmployee ? 'Save changes' : 'Create account'}</button></div></form></>}
      {modal.type === 'workspace' && <><small>WORKSPACE MANAGEMENT</small><h2>{workspaceFormType === 'project' ? 'Create project' : 'Add branch'}</h2><form className="workspace-form" onSubmit={saveWorkspace}><label>{workspaceFormType === 'project' ? 'Project / business name' : 'Branch name'}<input name="name" required placeholder={workspaceFormType === 'project' ? 'e.g. Tajiri Retail' : 'e.g. Westlands'} /></label>{workspaceFormType === 'project' ? <><label>First branch<input name="branchName" defaultValue="Main Branch" required /></label><label>Register station code<input name="stationCode" defaultValue="POS-01" required /></label></> : <><label>Project<select name="projectId" defaultValue={activeWorkspace.projectId} required>{workspaces.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label><label>Register station code<input name="stationCode" placeholder="Auto-generated if blank" /></label></>}<label>Selling mode<select name="sellingMode" defaultValue="retail">{sellingModes.map(mode => <option key={mode.id} value={mode.id}>{mode.label}</option>)}</select></label>{workspaceError && <p className="auth-error">{workspaceError}</p>}<p className="settings-help">Managers only. New branches start with no stock; link shared catalog items and enter that branch’s opening stock before selling.</p><div className="form-actions"><button type="button" onClick={() => setModal(null)}>Cancel</button><button type="submit" className="primary">Create {workspaceFormType === 'project' ? 'project' : 'branch'}</button></div></form></>}
      {modal.type === 'settings' && <>
        <small>REGISTER CONFIGURATION</small>
        <h2>Settings</h2>
        <div className="settings-tabs">
          <button type="button" className={settingsTab === 'register' ? 'active' : ''} onClick={() => setSettingsTab('register')}>Cashier</button>
          <button type="button" className={settingsTab === 'admin' ? 'active' : ''} onClick={() => setSettingsTab('admin')}>Manager / Admin</button>
          <button type="button" className={settingsTab === 'services' ? 'active' : ''} onClick={() => setSettingsTab('services')}>Integrations</button>
          <button type="button" className={settingsTab === 'subscription' ? 'active' : ''} onClick={() => setSettingsTab('subscription')}>Tajiri Pro</button>
        </div>
        {settingsTab === 'register' && <>
          <section className="settings-section">
            <h3>Catalog & search</h3>
            <div className="settings-list">
              <Setting label="Hide product grid until search" checked={posSettings.hideProductsByDefault} onClick={() => updatePosSetting('hideProductsByDefault', !posSettings.hideProductsByDefault)} />
              <Setting label="Clear search after adding a product" checked={posSettings.clearSearchAfterAdd} onClick={() => updatePosSetting('clearSearchAfterAdd', !posSettings.clearSearchAfterAdd)} />
              <Setting label="Return focus to scanner search after adding" checked={posSettings.autoFocusSearch} onClick={() => updatePosSetting('autoFocusSearch', !posSettings.autoFocusSearch)} />
              <Setting label="Show stock counts" checked={showStock} onClick={() => setShowStock(!showStock)} />
              <Setting label="Low-stock alerts" checked={lowStockAlerts} onClick={() => setLowStockAlerts(!lowStockAlerts)} />
            </div>
            <label className="settings-field">Low-stock threshold (units)<input type="number" min="0" max="100000" step="1" value={posSettings.lowStockThreshold} onChange={event => updatePosSetting('lowStockThreshold', Number(event.target.value) || 0)} /></label>
            <p className="settings-help">Search accepts product names, partial keywords, SKU, or barcode. Enter adds the selected match.</p>
          </section>
          <section className="settings-section">
            <h3>Register appearance</h3>
            <div className="theme-picker"><label>Interface theme · {themeOptions.length} choices</label><div>{themeOptions.map(([id,label]) => <button key={id} type="button" className={theme === id ? 'active' : ''} onClick={() => setTheme(id)}><i className={`theme-preview ${id}`} /><span>{label}</span></button>)}</div></div>
            <div className="appearance-mode"><label>Color mode</label><div>{[['system','System'],['light','Light'],['dark','Dark']].map(([id,label]) => <button type="button" key={id} className={themePreference === id ? 'active' : ''} onClick={() => setThemePreference(id)}>{label}</button>)}</div></div>
          </section>
          <button type="button" className="complete" onClick={() => { setModal(null); notify('Register preferences saved') }}>Done</button>
        </>}
        {settingsTab === 'subscription' && (
          <section className="settings-section subscription-panel">
            <div className="subscription-plan-head">
              <div><small>TAJIRI PRO</small><h3>{isPro ? 'Your Pro plan is active' : 'Unlock your full POS'}</h3></div>
              <strong>KSh 100 <span>/ month</span></strong>
            </div>
            <p className="settings-help">Includes branch and stock management, employee accounts, M-Pesa checkout, loyalty and customer credit, and accounting exports.</p>
            {isPro ? (
              <div className="subscription-active">
                <strong>Pro access enabled</strong>
                {projectSubscription.expires_at && <small>Renews or expires {new Date(projectSubscription.expires_at).toLocaleDateString('en-KE')}</small>}
              </div>
            ) : (
              <form className="subscription-pay-form" onSubmit={payForPro}>
                <label>M-Pesa phone number<input name="phone" type="tel" inputMode="tel" value={subscriptionPhone} onChange={event => setSubscriptionPhone(event.target.value)} placeholder="0712 345 678" required /></label>
                <button type="submit" className="complete" disabled={subscriptionLoading}>{subscriptionLoading ? 'Sending M-Pesa prompt…' : 'Pay KSh 100 with M-Pesa'}</button>
              </form>
            )}
            {subscriptionMessage && <p className={projectSubscription.status === 'pending' ? 'subscription-pending' : 'subscription-message'} role="status">{subscriptionMessage}</p>}
            <p className="subscription-fallback"><span>Or pay manually to Buy Goods till</span><strong>6475866</strong><small>Send KSh 100 with your business name as the reference, then contact the Tajiri administrator for activation.</small></p>
          </section>
        )}
        {(settingsTab === 'admin' || settingsTab === 'services') && !settingsAdminUnlocked && <form className="settings-unlock" onSubmit={unlockSettingsAdmin}>
          <strong>Manager approval required</strong>
          <p>Tax, payment, and integration settings are restricted. Enter an active owner or manager PIN to continue.</p>
          <label>Manager PIN<input type="password" inputMode="numeric" autoComplete="one-time-code" maxLength="6" value={settingsPin} onChange={event => setSettingsPin(event.target.value.replace(/\D/g, ''))} /></label>
          {settingsError && <p className="auth-error">{settingsError}</p>}
          <button type="submit" className="complete">Unlock manager settings</button>
          <small>Uses the local POS account PIN. Production access controls require server-side authentication.</small>
        </form>}
        {settingsTab === 'admin' && settingsAdminUnlocked && <>
          <form onSubmit={async event => {
            event.preventDefault()
            const data = new FormData(event.currentTarget)
            const name = String(data.get('businessName')).trim()
            const vat = Number(data.get('vat'))
            const maxDiscountPercent = Number(data.get('maxDiscountPercent'))
            const quickDiscounts = posSettings.quickDiscounts.map(Number)
            if (!name) return notify('Business name is required')
            if (!Number.isFinite(vat) || vat < 0 || vat > 100) return notify('Enter a valid VAT percentage')
            if (!Number.isFinite(maxDiscountPercent) || maxDiscountPercent < 0 || maxDiscountPercent > 100) return notify('Discount cap must be between 0 and 100%')
            if (quickDiscounts.length !== 3 || quickDiscounts.some(value => !Number.isFinite(value) || value < 1 || value > 100)) return notify('Each quick discount must be between 1 and 100%')
            const nextSettings = { ...posSettings, maxDiscountPercent, quickDiscounts, showStock, lowStockAlerts }
            try {
              await updateWorkspaceSettings({
                projectId: activeWorkspace.projectId,
                branchId: activeWorkspace.branchId,
                projectName: name,
                vatRate: vat,
                taxInclusive: nextSettings.taxInclusive,
                branchSettings: { vatRate: vat, posSettings: nextSettings },
              })
              setPosSettingsByBranch(current => ({
                ...current,
                ...Object.fromEntries((activeProject?.branches || []).map(branch => [
                  branch.id,
                  normalizePosSettings({ ...current[branch.id], taxInclusive: nextSettings.taxInclusive }),
                ])),
              }))
              setBusinessName(name); setPosSettings(nextSettings)
              setWorkspaces(current => current.map(project => project.id === activeWorkspace.projectId
                ? { ...project, name, vat_rate: vat, tax_inclusive: nextSettings.taxInclusive, branches: project.branches.map(branch => branch.id === activeWorkspace.branchId ? { ...branch, settings: { ...branch.settings, vatRate: vat, posSettings: nextSettings } } : branch) }
                : project))
              localStorage.setItem('tajiri-store', JSON.stringify({ name, currency: 'KSh', vat }))
              setModal(null); notify('Manager settings saved')
            } catch (error) {
              notify(error instanceof Error ? error.message : 'Could not save project settings')
            }
          }}>
            <section className="settings-section">
              <h3>Business & tax</h3>
              <div className="form-grid"><label>Business name<input name="businessName" defaultValue={businessName} required /></label><label>VAT rate (%)<input name="vat" type="number" min="0" max="100" step="0.1" defaultValue={vatRate} required /></label></div>
              <label className="settings-field">Selling mode<select value={posSettings.sellingMode} onChange={event => {
                if (cart.length && event.target.value !== posSettings.sellingMode) return notify('Hold or clear the current sale before changing selling mode')
                updatePosSetting('sellingMode', event.target.value)
              }}>{sellingModes.map(mode => <option key={mode.id} value={mode.id}>{mode.label}</option>)}</select></label>
              {posSettings.sellingMode === 'weight' && <label className="settings-field">Default quantity unit<select value={posSettings.weightUnit} onChange={event => updatePosSetting('weightUnit', event.target.value)}><option value="kg">Kilograms (kg)</option><option value="L">Litres (L)</option></select></label>}
              <p className="settings-help">{activeSellingMode.profile} · {activeSellingMode.setup}. Mode changes are manager-gated and apply only to this branch.</p>
              <div className="settings-list"><Setting label="Prices include VAT" checked={posSettings.taxInclusive} onClick={() => updatePosSetting('taxInclusive', !posSettings.taxInclusive)} /></div>
              <p className="settings-help">Inclusive pricing extracts VAT from the shelf price. Exclusive pricing adds VAT at checkout. Product-level zero-rated and exempt groups are not configured in this build.</p>
            </section>
            <section className="settings-section">
              <h3>Discounts & accepted tenders</h3>
              <div className="settings-field"><label htmlFor="max-discount">Maximum discount (%)</label><input id="max-discount" name="maxDiscountPercent" type="number" min="0" max="100" step="1" defaultValue={posSettings.maxDiscountPercent} /></div>
              <label className="settings-label">Quick discounts</label>
              <div className="quick-discount-fields">{[0, 1, 2].map(index => <label key={index}>{index + 1}<input type="number" min="1" max="100" value={posSettings.quickDiscounts[index] ?? ''} onChange={event => {
                const next = [...posSettings.quickDiscounts]
                next[index] = Number(event.target.value) || 0
                updatePosSetting('quickDiscounts', next)
              }} /></label>)}</div>
              <div className="tender-settings">{[...posSettings.enabledTenders, ...tenderTypes.filter(method => !posSettings.enabledTenders.includes(method))].map((method, index) => <div className="tender-setting" key={method}><Setting label={`Enable ${method}`} checked={posSettings.enabledTenders.includes(method)} onClick={() => toggleTender(method)} /><div><button type="button" aria-label={`Move ${method} up`} disabled={!posSettings.enabledTenders.includes(method) || index === 0} onClick={() => moveTender(method, -1)}>↑</button><button type="button" aria-label={`Move ${method} down`} disabled={!posSettings.enabledTenders.includes(method) || index >= posSettings.enabledTenders.length - 1} onClick={() => moveTender(method, 1)}>↓</button></div></div>)}</div>
              <p className="settings-help">M-Pesa payments use an online STK prompt routed to Buy Goods till 6475866. Card entries remain manual until a card terminal is connected.</p>
            </section>
            <button type="submit" className="complete">Save manager settings</button>
          </form>
        </>}
        {settingsTab === 'services' && settingsAdminUnlocked && <section className="settings-section settings-integrations">
          <h3>Connections & hardware</h3>
          <div className="integration-status"><strong>KRA eTIMS</strong><span>Not connected</span><p>No eTIMS service or credential storage is configured. Do not enter production API keys into this browser-only app.</p></div>
          <div className="integration-status"><strong>M-Pesa STK and card terminal</strong><span>STK online · Card manual</span><p>M-Pesa STK prompts route to Buy Goods till 6475866 and require Daraja confirmation. Card terminals are not connected.</p></div>
          <div className="integration-status"><strong>Receipt printer, cash drawer, and scale</strong><span>Browser print only</span><p>No device bridge is installed. Printer selection, auto-cut, and scale capture are unavailable.</p></div>
          <div className="integration-status"><strong>Offline sync, shifts, and Z-report</strong><span>Not configured</span><p>Held tickets are stored in this browser; server sync and cash drawer reconciliation are not implemented.</p></div>
          <div className="integration-status"><strong>Role permissions</strong><span>Local PIN gate</span><p>Manager PIN approval here is client-side only and is not a production security boundary.</p></div>
        </section>}
      </>}
    </div></div>}
    {toast && <div className="toast">✓ {toast}</div>}
  </div>
}

function Metric({ label, value, change, warn }) { return <div className="metric"><small>{label}</small><strong>{value}</strong><span className={warn ? 'warn' : ''}>{change}</span></div> }
function Insight({ title, text }) { return <div className="insight"><div>✦</div><div><strong>{title}</strong><span>{text}</span></div></div> }
function Setting({ label, checked, onClick }) { return <button type="button" className="setting" onClick={onClick}><span>{label}</span><b className={checked ? 'switch on' : 'switch'}><i /></b></button> }

export default App
