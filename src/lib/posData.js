import { getSupabaseClient, isSupabaseConfigured } from './supabase'

const randomId = () => globalThis.crypto?.randomUUID?.()
  || `${Date.now()}-${Math.random().toString(36).slice(2)}`

const client = () => getSupabaseClient()
const shouldUseLocalApi = () => !isSupabaseConfigured()

const apiHeaders = (projectId, branchId, extra = {}) => ({
  ...(projectId ? { 'X-Tajiri-Project': projectId } : {}),
  ...(branchId ? { 'X-Tajiri-Branch': branchId } : {}),
  ...extra,
})

const apiRequest = async (url, options = {}) => {
  const response = await fetch(url, options)
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.message || `POS request failed (${response.status})`)
  return data
}

const unwrap = ({ data, error }) => {
  if (error) throw error
  return data
}

export async function getProjectSubscription(projectId) {
  if (shouldUseLocalApi()) {
    return { project_id: projectId, plan: 'free', status: 'inactive', monthly_price: 100, expires_at: null }
  }
  return unwrap(await client().rpc('get_project_subscription', {
    p_project_id: projectId,
  }))
}

export async function startProSubscription(projectId, phone) {
  if (shouldUseLocalApi()) {
    throw new Error('M-Pesa subscriptions require Supabase configuration')
  }
  const { data, error } = await client().functions.invoke('pro-subscription', {
    body: { projectId, phone },
  })
  if (error) throw error
  return data
}

export async function startMpesaPayment({
  projectId,
  branchId,
  phone,
  amount,
  saleId,
  purpose = 'sale',
}) {
  if (shouldUseLocalApi()) {
    throw new Error('M-Pesa STK Push requires Supabase configuration')
  }
  const { data, error } = await client().functions.invoke('pro-subscription', {
    body: {
      projectId,
      branchId,
      phone,
      amount,
      saleId,
      purpose,
    },
  })
  if (error) throw error
  return data
}

export async function getMpesaPayment(projectId, branchId, checkoutRequestId) {
  if (shouldUseLocalApi()) return null
  const { data, error } = await client()
    .from('mpesa_transactions')
    .select('*')
    .eq('project_id', projectId)
    .eq('checkout_request_id', checkoutRequestId)
    .maybeSingle()
  if (error) throw error
  if (branchId && data?.branch_id && data.branch_id !== branchId) return null
  return data
}

export async function getPlatformAdminStatus() {
  if (shouldUseLocalApi()) return false
  const { data, error } = await client().rpc('is_platform_admin')
  if (error) throw error
  return data === true
}

export async function listWorkspaces() {
  if (shouldUseLocalApi()) {
    const data = await apiRequest('/api/workspaces.php')
    return data.projects
  }
  const data = unwrap(await client()
    .from('projects')
    .select('id,name,currency,vat_rate,tax_inclusive,branches(id,name,station_code,settings)')
    .order('name'))
  return data.map(project => ({ ...project, branches: project.branches || [] }))
}

export async function ensureInitialWorkspace(name, sellingMode) {
  if (shouldUseLocalApi()) {
    return apiRequest('/api/workspaces.php', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'project', name, branch_name: 'Main Branch', station_code: 'POS-01', selling_mode: sellingMode }),
    })
  }
  return unwrap(await client().rpc('ensure_initial_workspace', {
    p_name: name,
    p_selling_mode: sellingMode,
  }))
}

export async function createWorkspace({ type, name, project_id, branch_name, station_code, selling_mode }) {
  if (shouldUseLocalApi()) {
    return apiRequest('/api/workspaces.php', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type, name, project_id, branch_name, station_code, selling_mode }),
    })
  }
  return unwrap(await client().rpc('create_workspace', {
    p_type: type,
    p_name: name,
    p_project_id: project_id || null,
    p_branch_name: type === 'branch' ? name : branch_name || 'Main Branch',
    p_station_code: station_code || null,
    p_selling_mode: selling_mode || 'retail',
  }))
}

export async function updateWorkspaceSettings({
  projectId,
  branchId,
  projectName,
  vatRate,
  taxInclusive,
  branchSettings,
}) {
  if (shouldUseLocalApi()) {
    return apiRequest('/api/workspaces.php', {
      method: 'PUT',
      headers: apiHeaders(projectId, branchId, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ project_name: projectName, vat_rate: vatRate, tax_inclusive: taxInclusive, branch_settings: branchSettings }),
    })
  }
  return unwrap(await client().rpc('update_workspace_settings', {
    p_project_id: projectId,
    p_branch_id: branchId,
    p_project_name: projectName,
    p_vat_rate: vatRate,
    p_tax_inclusive: taxInclusive,
    p_branch_settings: branchSettings,
  }))
}

export async function listBranchProducts(projectId, branchId) {
  if (shouldUseLocalApi()) {
    const data = await apiRequest('/api/products.php', { headers: apiHeaders(projectId, branchId) })
    return data.products
  }
  const { data, error } = await client()
    .from('branch_products')
    .select('price,cost,stock,product:products!inner(id,sku,name,category,barcode,tax_rate)')
    .eq('project_id', projectId)
    .eq('branch_id', branchId)

  if (error) throw error
  return data.map(row => ({
    id: row.product.id,
    sku: row.product.sku || '',
    name: row.product.name,
    category: row.product.category,
    price: Number(row.price),
    cost: Number(row.cost),
    taxRate: row.product.tax_rate === null ? null : Number(row.product.tax_rate),
    stock: Number(row.stock),
    barcode: row.product.barcode || '',
    linked: true,
  })).sort((a, b) => a.name.localeCompare(b.name))
}

export async function listCatalogProducts(projectId, branchId) {
  if (shouldUseLocalApi()) {
    const data = await apiRequest('/api/products.php?catalog=1', { headers: apiHeaders(projectId, branchId) })
    return data.products
  }
  const [products, branchProducts] = await Promise.all([
    client().from('products')
      .select('id,sku,name,category,price,cost,tax_rate,barcode')
      .eq('project_id', projectId)
      .order('name'),
    client().from('branch_products')
      .select('product_id,price,cost,stock')
      .eq('project_id', projectId)
      .eq('branch_id', branchId),
  ])
  if (products.error) throw products.error
  if (branchProducts.error) throw branchProducts.error

  const linked = new Map(branchProducts.data.map(row => [row.product_id, row]))
  return products.data.map(product => {
    const branchProduct = linked.get(product.id)
    return {
      id: product.id,
      sku: product.sku || '',
      name: product.name,
      category: product.category,
      price: Number(branchProduct?.price ?? product.price),
      cost: Number(branchProduct?.cost ?? product.cost),
      taxRate: product.tax_rate === null ? null : Number(product.tax_rate),
      stock: Number(branchProduct?.stock ?? 0),
      barcode: product.barcode || '',
      linked: Boolean(branchProduct),
    }
  })
}

export async function saveBranchProduct(projectId, branchId, product, isNew) {
  if (shouldUseLocalApi()) {
    return apiRequest('/api/products.php', {
      method: isNew ? 'POST' : 'PUT',
      headers: apiHeaders(projectId, branchId, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        ...product,
        id: String(product.id),
        tax_rate: product.tax_rate ?? product.taxRate ?? null,
      }),
    })
  }
  return unwrap(await client().rpc('save_branch_product', {
    p_project_id: projectId,
    p_branch_id: branchId,
    p_product: {
      ...product,
      id: String(product.id),
      tax_rate: product.tax_rate ?? product.taxRate ?? null,
    },
    p_is_new: isNew,
  }))
}

export async function deleteBranchProduct(projectId, branchId, productId) {
  if (shouldUseLocalApi()) {
    return apiRequest('/api/products.php', {
      method: 'DELETE',
      headers: apiHeaders(projectId, branchId, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ id: String(productId) }),
    })
  }
  const { data, error } = await client()
    .from('branch_products')
    .delete()
    .eq('project_id', projectId)
    .eq('branch_id', branchId)
    .eq('product_id', String(productId))
    .select('product_id')
  if (error) throw error
  if (!data.length) throw new Error('Product not found')
}

export async function listSales(projectId, branchId, projectScope = false) {
  if (shouldUseLocalApi()) {
    const data = await apiRequest(`/api/sales.php${projectScope ? '?scope=project' : ''}`, {
      headers: apiHeaders(projectId, branchId),
    })
    return data.sales
  }
  let query = client()
    .from('sales')
    .select('*,items:sale_items(product_id,name,quantity,price,cost_at_sale,tax_rate,subtotal,is_custom),branch:branches(name)')
    .eq('project_id', projectId)
    .order('number', { ascending: false })
    .limit(projectScope ? 2000 : 500)

  if (!projectScope) query = query.eq('branch_id', branchId)

  const data = unwrap(await query)
  return data.map(sale => ({
    ...sale,
    branch_name: sale.branch?.name || '',
    items: sale.items || [],
  }))
}

export async function listSalesForPeriod(projectId, branchId, from, to) {
  if (shouldUseLocalApi()) {
    const params = new URLSearchParams({ from, to })
    const data = await apiRequest(`/api/sales.php?${params}`, {
      headers: apiHeaders(projectId, branchId),
    })
    return data.sales
  }

  const fromUtc = new Date(`${from}T00:00:00+03:00`).toISOString()
  const toExclusive = new Date(`${to}T00:00:00+03:00`)
  toExclusive.setUTCDate(toExclusive.getUTCDate() + 1)
  const toUtc = toExclusive.toISOString()
  const pageSize = 500
  const sales = []
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await client()
      .from('sales')
      .select('*,items:sale_items(product_id,name,quantity,price,cost_at_sale,tax_rate,subtotal,is_custom),branch:branches(name)')
      .eq('project_id', projectId)
      .eq('branch_id', branchId)
      .gte('created_at', fromUtc)
      .lt('created_at', toUtc)
      .order('created_at', { ascending: true })
      .range(offset, offset + pageSize - 1)
    if (error) throw error
    sales.push(...data)
    if (data.length < pageSize) break
  }
  return sales.map(sale => ({
    ...sale,
    branch_name: sale.branch?.name || '',
    items: sale.items || [],
  }))
}

export async function getSaleById(projectId, branchId, saleId) {
  if (shouldUseLocalApi()) {
    const data = await apiRequest(`/api/sales.php?id=${encodeURIComponent(saleId)}`, {
      headers: apiHeaders(projectId, branchId),
    })
    return data.sale
  }
  const { data, error } = await client()
    .from('sales')
    .select('*,items:sale_items(product_id,name,quantity,price,cost_at_sale,tax_rate,subtotal,is_custom),branch:branches(name)')
    .eq('project_id', projectId)
    .eq('branch_id', branchId)
    .eq('id', saleId)
    .maybeSingle()
  if (error) throw error
  if (!data) return null
  return {
    ...data,
    branch_name: data.branch?.name || '',
    items: data.items || [],
  }
}

export async function completeSale(projectId, branchId, sale) {
  if (shouldUseLocalApi()) {
    const data = await apiRequest('/api/sales.php', {
      method: 'POST',
      headers: apiHeaders(projectId, branchId, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(sale),
    })
    return data
  }
  return unwrap(await client().rpc('complete_sale', {
    p_project_id: projectId,
    p_branch_id: branchId,
    p_sale: sale,
  }))
}

export async function listExpenses(projectId, branchId, from, to) {
  if (shouldUseLocalApi()) {
    const params = new URLSearchParams({ from, to })
    const data = await apiRequest(`/api/expenses.php?${params}`, {
      headers: apiHeaders(projectId, branchId),
    })
    return data.expenses
  }
  const { data, error } = await client()
    .from('operating_expenses')
    .select('id,project_id,branch_id,description,category,amount,expense_date,created_at')
    .eq('project_id', projectId)
    .eq('branch_id', branchId)
    .gte('expense_date', from)
    .lte('expense_date', to)
    .order('expense_date', { ascending: false })
    .order('created_at', { ascending: false })
  if (error) throw error
  return data
}

export async function createExpense(projectId, branchId, expense) {
  if (shouldUseLocalApi()) {
    return apiRequest('/api/expenses.php', {
      method: 'POST',
      headers: apiHeaders(projectId, branchId, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(expense),
    })
  }
  return unwrap(await client().rpc('record_operating_expense', {
    p_project_id: projectId,
    p_branch_id: branchId,
    p_description: expense.description,
    p_category: expense.category,
    p_amount: expense.amount,
    p_expense_date: expense.expense_date,
  }))
}

export async function listCustomers(projectId) {
  if (shouldUseLocalApi()) {
    const saved = JSON.parse(localStorage.getItem(`tajiri-customers:${projectId}`) || '[]')
    return Array.isArray(saved) ? saved : []
  }
  const { data, error } = await client().from('customers')
    .select('*').eq('project_id', projectId).order('name')
  if (error) throw error
  return data
}

export async function saveCustomer(projectId, customer) {
  if (shouldUseLocalApi()) {
    const key = `tajiri-customers:${projectId}`
    const saved = JSON.parse(localStorage.getItem(key) || '[]')
    const next = customer.id
      ? saved.map(item => item.id === customer.id ? { ...item, ...customer } : item)
      : [{ ...customer, id: `customer-${randomId()}`, created_at: new Date().toISOString() }, ...saved]
    localStorage.setItem(key, JSON.stringify(next))
    return customer.id ? next.find(item => item.id === customer.id) : next[0]
  }
  return unwrap(await client().rpc('save_customer', {
    p_project_id: projectId,
    p_customer: customer,
  }))
}

export async function openRegisterShift(projectId, branchId, deviceId, openingFloat) {
  if (shouldUseLocalApi()) {
    const shift = { id: `shift-${randomId()}`, project_id: projectId, branch_id: branchId, device_id: deviceId, opening_float: openingFloat, status: 'open', opened_at: new Date().toISOString() }
    localStorage.setItem(`tajiri-open-shift:${branchId}`, JSON.stringify(shift))
    return shift
  }
  return unwrap(await client().rpc('open_register_shift', {
    p_project_id: projectId,
    p_branch_id: branchId,
    p_device_id: deviceId,
    p_opening_float: openingFloat,
  }))
}

export async function processPosReturn(projectId, branchId, saleId, type, reason, amount) {
  if (shouldUseLocalApi()) {
    const record = { id: `return-${randomId()}`, project_id: projectId, branch_id: branchId, original_sale_id: saleId, type, reason, amount, status: 'completed', created_at: new Date().toISOString() }
    const key = `tajiri-returns:${projectId}:${branchId}`
    const saved = JSON.parse(localStorage.getItem(key) || '[]')
    localStorage.setItem(key, JSON.stringify([record, ...saved]))
    return record
  }
  return unwrap(await client().rpc('process_pos_return', {
    p_project_id: projectId,
    p_branch_id: branchId,
    p_sale_id: saleId,
    p_type: type,
    p_reason: reason,
    p_amount: amount,
  }))
}

export function subscribeToBranchInventory(branchId, onChange, onStatus) {
  if (shouldUseLocalApi()) return null
  return client()
    .channel(`branch-inventory-${branchId}`)
    .on('postgres_changes', {
      event: '*',
      schema: 'public',
      table: 'branch_products',
      filter: `branch_id=eq.${branchId}`,
    }, onChange)
    .subscribe(onStatus)
}

export async function removeInventorySubscription(channel) {
  if (!channel) return
  await client().removeChannel(channel)
}
