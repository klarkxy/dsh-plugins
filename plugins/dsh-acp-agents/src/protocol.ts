export type LoginStatus = 'unknown' | 'signed-in' | 'signed-out'

export interface AccountState {
  id?: string
  name: string
  route: string
  defaultAccount: boolean
  status: LoginStatus
  canDelete: boolean
}

export interface CliState {
  id: string
  name: string
  found: boolean
  path?: string
  version?: string
  versionError?: string
  installHint?: string
  multiAccount: boolean
  accounts: AccountState[]
}

export interface LoginOperationState {
  id: string
  cli: string
  accountId?: string
  mode: 'acp' | 'command' | 'manual'
  status: 'running' | 'completed' | 'failed' | 'cancelled' | 'manual'
  url?: string
  deviceCode?: string
  command?: string
  message?: string
  startedAt: number
  endedAt?: number
}

export interface CustomAgentState {
  id: string
  name: string
  command: string
  args: string[]
  route: string
  source: 'config' | 'storage'
}

export interface AcpSettingsState {
  clis: CliState[]
  customAgents: CustomAgentState[]
  logins: LoginOperationState[]
}
