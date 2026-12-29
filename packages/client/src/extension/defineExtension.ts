import { EXTENSION } from '../types/index.js'
import type { Extension, ExtensionDefinition } from '../types/index.js'

type NoMethods = Record<never, never>

/**
 * Defines what `client.extend` adds to a client: the methods of `read` and, with
 * a signer, those of `write`, as `client[name]`. Both receive a context that
 * every standalone action accepts. A write that takes `IncludedTxOptions`, as
 * below, waits until the transaction is in a block and resolves with a `TxReceipt`.
 *
 * @example
 * ```ts
 * const tokenFactory = () =>
 *   defineExtension({
 *     name: 'tokenFactory',
 *     read: (context) => ({
 *       fetchDenoms: (creator: string, options?: RequestOptions) =>
 *         context.query(
 *           QueryClient,
 *           (service, call) => service.denomsFromCreator({ creator }, call),
 *           options,
 *         ),
 *     }),
 *     write: (context) => ({
 *       mint: async (
 *         { denom, amount }: MintRequest,
 *         options?: IncludedTxOptions,
 *       ) =>
 *         send(
 *           context,
 *           encodeProtoMsg({
 *             type: MsgMint,
 *             aminoType: 'injective/tokenfactory/mint',
 *             message: {
 *               amount: { denom, amount },
 *               sender: await context.getAddress(),
 *             },
 *           }),
 *           options,
 *         ),
 *     }),
 *   })
 *
 * const client = createClient({ signer }).extend(tokenFactory())
 * const { denoms } = await client.tokenFactory.fetchDenoms('inj1...')
 * ```
 */
export const defineExtension = <
  const Name extends string,
  State = undefined,
  Read extends object = NoMethods,
  Write extends object = NoMethods,
>(
  definition: ExtensionDefinition<Name, State, Read, Write>,
): Extension<Name, Read, Write> => ({
  name: definition.name,
  [EXTENSION]: definition,
})
