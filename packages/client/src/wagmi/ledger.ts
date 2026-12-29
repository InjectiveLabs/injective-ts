import { ledgerToAccount } from '../accounts/ledger.js'
import { localAccountConnector } from './localAccountConnector.js'
import type { StoredAccount } from '../accounts/types.js'
import type { LedgerSession } from '../accounts/ledger.js'
import type { LocalAccountConnector } from './localAccountConnector.js'

export type LedgerConnectorOptions = {
  /** Connects the device, if it isn't yet. Only called to sign. */
  readonly getSession: () => Promise<LedgerSession>
  /** Lets the user choose one of the `readLedgerAccounts`. */
  readonly selectAccount: () => Promise<StoredAccount>
}

/**
 * A wagmi connector for a Ledger. A reload doesn't touch the device.
 *
 * @example
 * ```ts
 * const connector = ledger({
 *   getSession,
 *   selectAccount: async () =>
 *     chooseAccount(await readLedgerAccounts(await getSession(), paths)),
 * })
 * ```
 */
export const ledger = ({
  getSession,
  selectAccount,
}: LedgerConnectorOptions): LocalAccountConnector =>
  localAccountConnector({
    id: 'ledger',
    name: 'Ledger',
    selectAccount,
    toAccount: (account) => ledgerToAccount(account, getSession),
  })
