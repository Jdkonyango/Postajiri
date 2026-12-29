import { getSupabaseClient } from './supabase'

const invoke = async body => {
  const { data, error } = await getSupabaseClient().functions.invoke('manage-employees', { body })
  if (error) {
    if (error.context instanceof Response) {
      const payload = await error.context.clone().json().catch(() => ({}))
      if (typeof payload?.message === 'string') throw new Error(payload.message)
    }
    throw new Error(error.message || 'Employee account request failed')
  }
  if (!data || typeof data !== 'object') throw new Error('Employee account service returned an invalid response')
  return data
}

const extractEmployee = data => {
  const employee = data.employee
  if (!employee || typeof employee !== 'object' || typeof employee.id !== 'string') {
    throw new Error('Employee account service returned an invalid employee')
  }
  return employee
}

export async function listEmployeeAccounts(projectId) {
  const data = await invoke({ action: 'list', projectId })
  if (!Array.isArray(data.employees)) throw new Error('Employee account service returned an invalid employee list')
  return data.employees
}

export async function createEmployeeAccount(projectId, employee) {
  const data = await invoke({ action: 'create', projectId, employee })
  return extractEmployee(data)
}

export async function updateEmployeeAccount(projectId, employeeId, employee) {
  const data = await invoke({ action: 'update', projectId, employeeId, employee })
  return extractEmployee(data)
}

export async function deleteEmployeeAccount(projectId, employeeId) {
  await invoke({ action: 'delete', projectId, employeeId })
}

export async function completeEmployeePasswordChange() {
  await invoke({ action: 'complete-password-change' })
}
