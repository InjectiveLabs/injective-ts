import * as v from 'valibot'
import { SignWith } from '../../types/index.js'
import { validateInput } from '../../errors/index.js'
import type { RequestOptions } from '../../types/index.js'

export type SignOptions = Pick<RequestOptions, 'signal'> & {
  /**
   * Who signs. `session` is the local key of `autosign`, whose signature has
   * another address than the wallet. It needs no grants, always signs like an EVM
   * wallet, and is an `AutosignNotReadyError` without a key on this device.
   * Without `autosign`, it is a `ValidationError`. Defaults to `wallet`.
   */
  readonly signWith?: SignWith
}

export const assertSignOptions = (options?: SignOptions): void => {
  validateInput(
    v.object({
      signWith: v.optional(v.picklist([SignWith.session, SignWith.wallet])),
    }),
    options ?? {},
  )
}
