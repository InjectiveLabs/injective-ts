import { trezorToAccount } from '../accounts/trezor.js'
import { localAccountConnector } from './localAccountConnector.js'
import type { StoredAccount } from '../accounts/types.js'
import type { TrezorConnectLike } from '../accounts/trezor.js'
import type { LocalAccountConnector } from './localAccountConnector.js'

export type TrezorConnectorOptions = {
  readonly connect: TrezorConnectLike
  /** Lets the user choose one of the `readTrezorAccounts`. */
  readonly selectAccount: () => Promise<StoredAccount>
}

/**
 * A wagmi connector for a Trezor. A reload doesn't touch the device. It has not
 * been tested on a real device yet.
 *
 * @example
 * ```ts
 * const connector = trezor({
 *   connect: TrezorConnect,
 *   selectAccount: async () =>
 *     chooseAccount(await readTrezorAccounts(TrezorConnect, paths)),
 * })
 * ```
 */
export const trezor = ({
  connect,
  selectAccount,
}: TrezorConnectorOptions): LocalAccountConnector =>
  localAccountConnector({
    id: 'trezor',
    name: 'Trezor',
    selectAccount,
    toAccount: (account) => trezorToAccount(account, connect),
  })
