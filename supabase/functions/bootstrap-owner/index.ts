import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ message: 'Method not allowed' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }

  const url = Deno.env.get('SUPABASE_URL')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !serviceRoleKey) {
    return new Response(JSON.stringify({ message: 'Owner bootstrap is not configured' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }

  let body: { name?: unknown; email?: unknown; password?: unknown; sellingMode?: unknown }
  try {
    body = await req.json()
  } catch {
    return new Response(JSON.stringify({ message: 'Request body must be valid JSON' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }

  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  const password = typeof body.password === 'string' ? body.password : ''
  const sellingMode = typeof body.sellingMode === 'string' ? body.sellingMode : 'retail'

  if (!name) {
    return new Response(JSON.stringify({ message: 'Business name is required' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return new Response(JSON.stringify({ message: 'Enter a valid owner email address' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
  if (password.length < 6) {
    return new Response(JSON.stringify({ message: 'Password must contain at least 6 characters' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }

  const admin = createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { count, error: countError } = await admin
    .from('projects')
    .select('id', { count: 'exact', head: true })
  if (countError) {
    return new Response(JSON.stringify({ message: countError.message }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
  if ((count || 0) > 0) {
    return new Response(JSON.stringify({ message: 'Owner bootstrap is no longer available' }), {
      status: 409,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }

  const initials = name.split(/\s+/).map(part => part[0]).join('').slice(0, 2).toUpperCase()
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: {
      full_name: name,
      initials,
      role: 'owner',
      business_name: name,
      selling_mode: sellingMode,
    },
    app_metadata: {
      role: 'owner',
      must_change_password: false,
    },
  })
  if (error) {
    return new Response(JSON.stringify({ message: error.message }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
  if (!data.user) {
    return new Response(JSON.stringify({ message: 'Supabase did not return the owner account' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }

  const projectId = `project-${crypto.randomUUID()}`
  const branchId = `branch-${crypto.randomUUID()}`
  const { error: projectError } = await admin.from('projects').insert({ id: projectId, name })
  if (projectError) {
    await admin.auth.admin.deleteUser(data.user.id)
    return new Response(JSON.stringify({ message: projectError.message }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
  const { error: memberError } = await admin.from('project_members').insert({
    project_id: projectId,
    user_id: data.user.id,
    role: 'owner',
  })
  if (memberError) {
    await admin.from('projects').delete().eq('id', projectId)
    await admin.auth.admin.deleteUser(data.user.id)
    return new Response(JSON.stringify({ message: memberError.message }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
  const { error: branchError } = await admin.from('branches').insert({
    id: branchId,
    project_id: projectId,
    name: 'Main Branch',
    station_code: 'POS-01',
    settings: { posSettings: { sellingMode } },
  })
  if (branchError) {
    await admin.from('projects').delete().eq('id', projectId)
    await admin.auth.admin.deleteUser(data.user.id)
    return new Response(JSON.stringify({ message: branchError.message }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }

  return new Response(JSON.stringify({
    status: 'created',
    projectId,
    branchId,
    user: { id: data.user.id, email: data.user.email, name, role: 'owner' },
  }), {
    status: 201,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
})
