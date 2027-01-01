import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const response = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })

const normalizedPhone = (value: unknown) => {
  const digits = String(value || '').replace(/\D/g, '')
  if (/^0[17]\d{8}$/.test(digits)) return `254${digits.slice(1)}`
  if (/^254[17]\d{8}$/.test(digits)) return digits
  return ''
}

const darajaBaseUrl = (environment: string) =>
  environment === 'production'
    ? 'https://api.safaricom.co.ke'
    : 'https://sandbox.safaricom.co.ke'

const firstSecret = (...names: string[]) => {
  for (const name of names) {
    const value = Deno.env.get(name)?.trim()
    if (value) return value
  }
  return ''
}

const firstSecretInJson = (name: string, preferredType: 'publishable' | 'secret') => {
  const raw = Deno.env.get(name)
  if (!raw) return ''
  try {
    const values = JSON.parse(raw) as Record<string, unknown>
    for (const [key, value] of Object.entries(values)) {
      if (
        typeof value === 'string'
        && (preferredType === 'secret'
          ? key.toLowerCase().includes('secret') || key.toLowerCase().includes('service')
          : key.toLowerCase().includes('publishable') || key.toLowerCase().includes('anon'))
      ) return value
    }
    return Object.values(values).find((value): value is string => typeof value === 'string') || ''
  } catch {
    return ''
  }
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return response({ status: 'ok' })
  if (req.method !== 'POST') return response({ message: 'Method not allowed' }, 405)

  const url = firstSecret('SUPABASE_URL')
  const anonKey = firstSecretInJson('SUPABASE_PUBLISHABLE_KEYS', 'publishable')
    || firstSecret('SUPABASE_ANON_KEY')
  const serviceRoleKey = firstSecretInJson('SUPABASE_SECRET_KEYS', 'secret')
    || firstSecret('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !anonKey || !serviceRoleKey) {
    return response({ message: 'Supabase service configuration is missing' }, 500)
  }

  const admin = createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  let callbackProbe: { Body?: { stkCallback?: unknown } } | null = null
  if (!req.headers.has('Authorization')) {
    try {
      callbackProbe = await req.clone().json()
    } catch {
      callbackProbe = null
    }
  }
  if (callbackProbe?.Body?.stkCallback) {
    try {
      const body = await req.json()
      const callback = body?.Body?.stkCallback
      const checkoutRequestId = callback?.CheckoutRequestID
      if (!checkoutRequestId) return response({ message: 'CheckoutRequestID is missing' }, 400)

      if (callback?.ResultCode === 0) {
        const callbackItems = callback?.CallbackMetadata?.Item || []
        const valueFor = (name: string) => callbackItems.find?.(
          (item: { Name?: string; Value?: unknown }) => item.Name === name,
        )?.Value
        const receipt = valueFor('MpesaReceiptNumber')
        const amount = Number(valueFor('Amount') || 0)
        const callbackPhone = normalizedPhone(valueFor('PhoneNumber'))
        const transaction = await admin
          .from('mpesa_transactions')
          .select('project_id,branch_id,sale_id,purpose,amount,status')
          .eq('checkout_request_id', String(checkoutRequestId))
          .maybeSingle()
        if (transaction.error) throw transaction.error
        if (!transaction.data) {
          return response({ message: 'M-Pesa transaction was not found' }, 404)
        }
        if (!receipt || amount !== Number(transaction.data.amount) || !callbackPhone) {
          await admin
            .from('mpesa_transactions')
            .update({
              status: 'failed',
              result_code: callback?.ResultCode,
              result_description: 'Daraja callback did not contain the expected payment',
              updated_at: new Date().toISOString(),
            })
            .eq('checkout_request_id', String(checkoutRequestId))
          return response({ message: 'Daraja callback did not contain a valid payment' }, 400)
        }
        await admin
          .from('mpesa_transactions')
          .update({
            status: 'successful',
            mpesa_receipt: String(receipt),
            result_code: callback?.ResultCode,
            result_description: 'Payment successful',
            updated_at: new Date().toISOString(),
          })
          .eq('checkout_request_id', String(checkoutRequestId))
        if (transaction.data.purpose === 'subscription') {
          const subscription = await admin
            .from('project_subscriptions')
            .select('project_id,status,mpesa_receipt')
            .eq('checkout_request_id', String(checkoutRequestId))
            .maybeSingle()
          if (subscription.error) throw subscription.error
          if (!subscription.data) return response({ message: 'Subscription checkout was not found' }, 404)
          if (subscription.data.status === 'active' && subscription.data.mpesa_receipt === String(receipt)) {
            return response({ status: 'received', duplicate: true })
          }

          const startsAt = new Date()
          const expiresAt = new Date(startsAt)
          expiresAt.setUTCMonth(expiresAt.getUTCMonth() + 1)
          const { error } = await admin
            .from('project_subscriptions')
            .update({
              plan: 'pro',
              status: 'active',
              monthly_price: 100,
              starts_at: startsAt.toISOString(),
              expires_at: expiresAt.toISOString(),
              mpesa_receipt: receipt ? String(receipt) : null,
              updated_at: new Date().toISOString(),
            })
            .eq('project_id', subscription.data.project_id)
          if (error) throw error
        }
      } else {
        const transaction = await admin
          .from('mpesa_transactions')
          .select('purpose')
          .eq('checkout_request_id', String(checkoutRequestId))
          .maybeSingle()
        await admin
          .from('mpesa_transactions')
          .update({
            status: 'failed',
            result_code: callback?.ResultCode,
            result_description: callback?.ResultDesc || 'Payment failed',
            updated_at: new Date().toISOString(),
          })
          .eq('checkout_request_id', String(checkoutRequestId))
        if (transaction.data?.purpose === 'subscription') {
          await admin
            .from('project_subscriptions')
            .update({ status: 'inactive', updated_at: new Date().toISOString() })
            .eq('checkout_request_id', String(checkoutRequestId))
        }
      }
      return response({ status: 'received' })
    } catch (error) {
      console.error('Daraja callback failed', error)
      return response({ message: 'Callback could not be processed' }, 500)
    }
  }

  const authorization = req.headers.get('Authorization')
  if (!authorization?.startsWith('Bearer ')) return response({ message: 'Sign in is required' }, 401)

  const authenticated = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data: authData, error: authError } = await authenticated.auth.getUser()
  if (authError || !authData.user) return response({ message: 'A valid sign-in is required' }, 401)

  let body: {
    projectId?: unknown
    branchId?: unknown
    phone?: unknown
    purpose?: unknown
    amount?: unknown
    saleId?: unknown
  }
  try {
    body = await req.json()
  } catch {
    return response({ message: 'Request body must be valid JSON' }, 400)
  }

  const projectId = typeof body.projectId === 'string' ? body.projectId.trim() : ''
  const branchId = typeof body.branchId === 'string' ? body.branchId.trim() : ''
  const phone = normalizedPhone(body.phone)
  const purpose = body.purpose === 'sale' ? 'sale' : 'subscription'
  const amount = purpose === 'subscription'
    ? 100
    : Math.round(Number(body.amount))
  const saleId = typeof body.saleId === 'string' ? body.saleId.trim() : ''
  if (!projectId) return response({ message: 'A project is required' }, 400)
  if (!phone) return response({ message: 'Enter a valid Kenyan phone number' }, 400)
  if (!Number.isFinite(amount) || amount <= 0) {
    return response({ message: 'A valid payment amount is required' }, 400)
  }
  if (purpose === 'sale' && (!branchId || !saleId)) {
    return response({ message: 'Sale branch and sale ID are required' }, 400)
  }

  const { data: membership, error: membershipError } = await admin
    .from('project_members')
    .select('role')
    .eq('project_id', projectId)
    .eq('user_id', authData.user.id)
    .maybeSingle()
  if (membershipError) return response({ message: membershipError.message }, 500)
  if (purpose === 'subscription' && membership?.role !== 'owner') {
    return response({ message: 'Only the project owner can start a subscription' }, 403)
  }
  if (purpose === 'sale' && !membership) {
    return response({ message: 'You are not a member of this project' }, 403)
  }

  const consumerKey = Deno.env.get('MPESA_CONSUMER_KEY')
  const consumerSecret = Deno.env.get('MPESA_CONSUMER_SECRET')
  const passkey = Deno.env.get('MPESA_PASSKEY')
  const shortcode = Deno.env.get('MPESA_SHORTCODE')?.trim() || '8691573'
  const callbackUrl = Deno.env.get('MPESA_CALLBACK_URL')
    || `${url}/functions/v1/pro-subscription`
  const environment = Deno.env.get('MPESA_ENVIRONMENT') === 'production' ? 'production' : 'sandbox'
  const transactionType = 'CustomerBuyGoodsOnline'
  const partyB = Deno.env.get('MPESA_PARTY_B')?.trim() || '6475866'
  const accountReference = Deno.env.get('MPESA_ACCOUNT_REFERENCE')?.trim()
    || projectId.slice(0, 12).replace(/[^A-Za-z0-9]/g, '') || 'TajiriPOS'
  if (!consumerKey || !consumerSecret || !passkey || !shortcode || !callbackUrl) {
    return response({
      message: 'M-Pesa Daraja is not configured. Ask the Tajiri administrator to add Supabase Edge Function secrets.',
      code: 'MPESA_NOT_CONFIGURED',
    }, 503)
  }

  const baseUrl = darajaBaseUrl(environment)
  const credentials = btoa(`${consumerKey}:${consumerSecret}`)
  const tokenResponse = await fetch(`${baseUrl}/oauth/v1/generate?grant_type=client_credentials`, {
    headers: { Authorization: `Basic ${credentials}` },
  })
  const tokenBody = await tokenResponse.json()
  if (!tokenResponse.ok || !tokenBody.access_token) {
    return response({ message: 'Could not authenticate with M-Pesa Daraja' }, 502)
  }

  const timestamp = new Date()
  const timestampText = [
    timestamp.getUTCFullYear(),
    String(timestamp.getUTCMonth() + 1).padStart(2, '0'),
    String(timestamp.getUTCDate()).padStart(2, '0'),
    String(timestamp.getUTCHours()).padStart(2, '0'),
    String(timestamp.getUTCMinutes()).padStart(2, '0'),
    String(timestamp.getUTCSeconds()).padStart(2, '0'),
  ].join('')
  const password = btoa(`${shortcode}${passkey}${timestampText}`)

  const stkResponse = await fetch(`${baseUrl}/mpesa/stkpush/v1/processrequest`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${tokenBody.access_token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      BusinessShortCode: shortcode,
      Password: password,
      Timestamp: timestampText,
      TransactionType: transactionType,
      Amount: amount,
      PartyA: phone,
      PartyB: partyB,
      PhoneNumber: phone,
      CallBackURL: callbackUrl,
      AccountReference: accountReference,
      TransactionDesc: 'Tajiri POS Pro monthly',
    }),
  })
  const stkBody = await stkResponse.json()
  if (!stkResponse.ok) {
    return response({ message: stkBody.errorMessage || 'M-Pesa STK Push could not be started' }, 502)
  }
  if (!stkBody.CheckoutRequestID) {
    return response({ message: stkBody.errorMessage || 'M-Pesa did not return a checkout request' }, 502)
  }

  if (purpose === 'subscription') {
    const { error: subscriptionError } = await admin
      .from('project_subscriptions')
      .upsert({
        project_id: projectId,
        plan: 'pro',
        status: 'pending',
        monthly_price: 100,
        checkout_request_id: String(stkBody.CheckoutRequestID),
        updated_at: new Date().toISOString(),
      }, { onConflict: 'project_id' })
    if (subscriptionError) return response({ message: subscriptionError.message }, 500)
  }

  const { error: transactionError } = await admin
    .from('mpesa_transactions')
    .upsert({
      project_id: projectId,
      branch_id: purpose === 'sale' ? branchId : null,
      sale_id: purpose === 'sale' ? saleId : null,
      purpose,
      checkout_request_id: String(stkBody.CheckoutRequestID),
      phone,
      amount,
      status: 'pending',
      updated_at: new Date().toISOString(),
    }, { onConflict: 'checkout_request_id' })
  if (transactionError) return response({ message: transactionError.message }, 500)

  return response({
    status: 'pending',
    checkoutRequestId: String(stkBody.CheckoutRequestID),
    customerMessage: stkBody.CustomerMessage || 'Check your phone and enter your M-Pesa PIN.',
  })
})
