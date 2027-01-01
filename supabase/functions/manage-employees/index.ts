import { createClient, type AuthUser } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

type EmployeeInput = {
  name?: unknown
  email?: unknown
  role?: unknown
  branchId?: unknown
  status?: unknown
  temporaryPassword?: unknown
}

class EmployeeRequestError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message)
  }
}

const response = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : 'Employee account request failed'

const firstSecret = (...names: string[]) => {
  for (const name of names) {
    const value = Deno.env.get(name)?.trim()
    if (value) return value
  }
  return ''
}

const secretFromJson = (name: string, preferred: 'publishable' | 'secret') => {
  const raw = Deno.env.get(name)
  if (!raw) return ''
  try {
    const values = JSON.parse(raw) as Record<string, unknown>
    for (const [key, value] of Object.entries(values)) {
      if (
        typeof value === 'string'
        && (preferred === 'secret'
          ? key.toLowerCase().includes('secret') || key.toLowerCase().includes('service')
          : key.toLowerCase().includes('publishable') || key.toLowerCase().includes('anon'))
      ) return value
    }
    return Object.values(values).find((value): value is string => typeof value === 'string') || ''
  } catch {
    return ''
  }
}

const validateEmployee = (input: EmployeeInput) => {
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : ''
  const role = input.role
  const branchId = typeof input.branchId === 'string' ? input.branchId.trim() : ''
  const status = input.status
  const temporaryPassword = typeof input.temporaryPassword === 'string' ? input.temporaryPassword : ''

  if (!name) throw new EmployeeRequestError('Employee name is required')
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new EmployeeRequestError('Enter a valid employee email address')
  if (role !== 'manager' && role !== 'cashier') throw new EmployeeRequestError('Employee role must be manager or cashier')
  if (!branchId) throw new EmployeeRequestError('Select an employee branch')
  if (status !== 'Active' && status !== 'Inactive') throw new EmployeeRequestError('Employee status must be Active or Inactive')
  if (temporaryPassword && (temporaryPassword.length < 10 || !/[a-z]/i.test(temporaryPassword) || !/\d/.test(temporaryPassword))) {
    throw new EmployeeRequestError('Temporary password must contain at least 10 characters, a letter, and a number')
  }

  return { name, email, role, branchId, status, temporaryPassword }
}

const employeeAccount = (user: AuthUser, role: string, branchId: string, branchName: string) => ({
  id: user.id,
  name: user.user_metadata?.full_name || user.email?.split('@')[0] || 'Employee',
  email: user.email || '',
  role,
  branchId,
  branch: branchName,
  status: user.banned_until && new Date(user.banned_until).getTime() > Date.now() ? 'Inactive' : 'Active',
})

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return response({ message: 'Method not allowed' }, 405)

  const url = firstSecret('SUPABASE_URL')
  const anonKey = secretFromJson('SUPABASE_PUBLISHABLE_KEYS', 'publishable')
    || firstSecret('SUPABASE_ANON_KEY')
  const serviceRoleKey = secretFromJson('SUPABASE_SECRET_KEYS', 'secret')
    || firstSecret('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !anonKey || !serviceRoleKey) {
    return response({ message: 'Employee account service is not configured' }, 500)
  }

  const authorization = req.headers.get('Authorization')
  if (!authorization?.startsWith('Bearer ')) return response({ message: 'Sign in is required' }, 401)

  const authenticatedClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const adminClient = createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  const { data: authData, error: authError } = await authenticatedClient.auth.getUser()
  if (authError || !authData.user) return response({ message: 'A valid sign-in is required' }, 401)
  const user = authData.user

  let parsedBody: unknown
  try {
    parsedBody = await req.json()
  } catch {
    return response({ message: 'Request body must be valid JSON' }, 400)
  }
  if (!parsedBody || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
    return response({ message: 'Request body must be a JSON object' }, 400)
  }
  const body = parsedBody as { action?: unknown; projectId?: unknown; employeeId?: unknown; employee?: EmployeeInput }
  const action = body.action

  if (action === 'complete-password-change') {
    if (user.app_metadata?.must_change_password !== true) {
      return response({ message: 'No temporary password change is required' }, 409)
    }
    const { error } = await adminClient.auth.admin.updateUserById(user.id, {
      app_metadata: { ...user.app_metadata, must_change_password: false },
    })
    if (error) return response({ message: error.message }, 500)
    return response({ status: 'updated' })
  }

  const projectId = typeof body.projectId === 'string' ? body.projectId.trim() : ''

  if (!projectId) return response({ message: 'A project is required' }, 400)

  const { data: membership, error: membershipError } = await adminClient
    .from('project_members')
    .select('role')
    .eq('project_id', projectId)
    .eq('user_id', user.id)
    .maybeSingle()
  if (membershipError) return response({ message: membershipError.message }, 500)
  if (membership?.role !== 'owner') return response({ message: 'Only the project owner can manage employee accounts' }, 403)

  const { data: subscription, error: subscriptionError } = await adminClient
    .from('project_subscriptions')
    .select('plan,status,expires_at')
    .eq('project_id', projectId)
    .maybeSingle()
  if (subscriptionError) return response({ message: subscriptionError.message }, 500)
  const subscriptionActive = subscription?.plan === 'pro'
    && subscription.status === 'active'
    && (!subscription.expires_at || new Date(subscription.expires_at).getTime() > Date.now())
  if (!subscriptionActive) return response({ message: 'Employee management requires Tajiri Pro', code: 'PRO_REQUIRED' }, 402)

  try {
    if (action === 'list') {
      const { data: memberships, error } = await adminClient
        .from('project_members')
        .select('user_id,role')
        .eq('project_id', projectId)
        .neq('role', 'owner')
        .order('created_at')
      if (error) throw error

      const { data: branches, error: branchError } = await adminClient
        .from('branches')
        .select('id,name')
        .eq('project_id', projectId)
      if (branchError) throw branchError
      const branchNames = new Map<string, string>((branches || []).map(branch => [branch.id, branch.name]))

      const employees = await Promise.all((memberships || []).map(async member => {
        const { data, error: employeeError } = await adminClient.auth.admin.getUserById(member.user_id)
        if (employeeError) throw employeeError
        const branchId = typeof data.user.app_metadata?.branch_id === 'string' ? data.user.app_metadata.branch_id : ''
        return employeeAccount(data.user, member.role, branchId, branchNames.get(branchId) || '')
      }))
      return response({ employees })
    }

    if (action === 'create') {
      const employee = validateEmployee(body.employee || {})
      if (!employee.temporaryPassword) throw new EmployeeRequestError('A temporary password is required for a new employee')
      const { data: branch, error: branchError } = await adminClient
        .from('branches')
        .select('id,name')
        .eq('project_id', projectId)
        .eq('id', employee.branchId)
        .maybeSingle()
      if (branchError) throw branchError
      if (!branch) throw new EmployeeRequestError('The selected branch does not belong to this project')

      const initials = employee.name.split(/\s+/).map(part => part[0]).join('').slice(0, 2).toUpperCase()
      const { data, error } = await adminClient.auth.admin.createUser({
        email: employee.email,
        password: employee.temporaryPassword,
        email_confirm: true,
        ban_duration: employee.status === 'Inactive' ? '876000h' : 'none',
        user_metadata: {
          full_name: employee.name,
          initials,
          role: employee.role,
          branch_id: employee.branchId,
        },
        app_metadata: {
          role: employee.role,
          project_id: projectId,
          branch_id: employee.branchId,
          must_change_password: true,
        },
      })
      if (error) throw error
      if (!data.user) throw new Error('Supabase did not return the new employee account')

      const { error: insertError } = await adminClient.from('project_members').insert({
        project_id: projectId,
        user_id: data.user.id,
        role: employee.role,
      })
      if (insertError) {
        const { error: cleanupError } = await adminClient.auth.admin.deleteUser(data.user.id)
        if (cleanupError) {
          throw new Error(`Employee membership could not be saved, and account cleanup failed: ${cleanupError.message}`)
        }
        throw insertError
      }

      return response({ employee: employeeAccount(data.user, employee.role, branch.id, branch.name) }, 201)
    }

    const employeeId = typeof body.employeeId === 'string' ? body.employeeId.trim() : ''
    if (!employeeId) throw new EmployeeRequestError('An employee account is required')
    const { data: currentMember, error: currentMemberError } = await adminClient
      .from('project_members')
      .select('role')
      .eq('project_id', projectId)
      .eq('user_id', employeeId)
      .maybeSingle()
    if (currentMemberError) throw currentMemberError
    if (!currentMember || currentMember.role === 'owner') throw new EmployeeRequestError('Employee account was not found', 404)

    if (action === 'delete') {
      const { data: memberships, error } = await adminClient
        .from('project_members')
        .select('project_id')
        .eq('user_id', employeeId)
      if (error) throw error
      if ((memberships || []).length === 1) {
        const { error: deleteError } = await adminClient.auth.admin.deleteUser(employeeId)
        if (deleteError) throw deleteError
      } else {
        const { error: deleteError } = await adminClient
          .from('project_members')
          .delete()
          .eq('project_id', projectId)
          .eq('user_id', employeeId)
        if (deleteError) throw deleteError
      }
      return response({ status: 'deleted' })
    }

    if (action !== 'update') return response({ message: 'Unsupported employee account action' }, 400)

    const employee = validateEmployee(body.employee || {})
    const { data: branch, error: branchError } = await adminClient
      .from('branches')
      .select('id,name')
      .eq('project_id', projectId)
      .eq('id', employee.branchId)
      .maybeSingle()
    if (branchError) throw branchError
    if (!branch) throw new EmployeeRequestError('The selected branch does not belong to this project')

    const { data: currentUserData, error: currentUserError } = await adminClient.auth.admin.getUserById(employeeId)
    if (currentUserError) throw currentUserError
    const currentUser = currentUserData.user
    const { error: roleUpdateError } = await adminClient
      .from('project_members')
      .update({ role: employee.role })
      .eq('project_id', projectId)
      .eq('user_id', employeeId)
    if (roleUpdateError) throw roleUpdateError

    const attributes = {
      ...(currentUser.email?.toLowerCase() === employee.email ? {} : { email: employee.email, email_confirm: true }),
      ...(employee.temporaryPassword ? { password: employee.temporaryPassword } : {}),
      user_metadata: {
        ...currentUser.user_metadata,
        full_name: employee.name,
        initials: employee.name.split(/\s+/).map(part => part[0]).join('').slice(0, 2).toUpperCase(),
        role: employee.role,
        branch_id: employee.branchId,
      },
      app_metadata: {
        ...currentUser.app_metadata,
        role: employee.role,
        project_id: projectId,
        branch_id: employee.branchId,
        ...(employee.temporaryPassword ? { must_change_password: true } : {}),
      },
      ban_duration: employee.status === 'Inactive' ? '876000h' : 'none',
    }

    const { data: updated, error: updateError } = await adminClient.auth.admin.updateUserById(employeeId, attributes)
    if (updateError) {
      const { error: rollbackError } = await adminClient
        .from('project_members')
        .update({ role: currentMember.role })
        .eq('project_id', projectId)
        .eq('user_id', employeeId)
      if (rollbackError) {
        throw new Error(`Employee update failed, and role rollback failed: ${rollbackError.message}`)
      }
      throw updateError
    }
    if (!updated.user) throw new Error('Supabase did not return the updated employee account')
    return response({ employee: employeeAccount(updated.user, employee.role, branch.id, branch.name) })
  } catch (error) {
    if (error instanceof EmployeeRequestError) {
      return response({ message: error.message }, error.status)
    }
    console.error('manage-employees request failed', error)
    return response({ message: errorMessage(error) }, 500)
  }
})
