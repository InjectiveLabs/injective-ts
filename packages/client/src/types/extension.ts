import type {
  UnaryCall,
  RpcOptions,
  RpcTransport,
} from '@protobuf-ts/runtime-rpc'
import type { Signer } from './signer.js'
import type { NetworkConfig } from './network.js'
import type { RequestOptions, InjectiveAddress } from './common.js'
import type {
  ClientContext,
  SessionRouting,
  SigningClientContext,
} from './context.js'

export const EXTENSION: unique symbol = /* @__PURE__ */ Symbol(
  'injective.extension',
)

export const SESSION_ROUTING: unique symbol = /* @__PURE__ */ Symbol(
  'injective.extension.sessionRouting',
)

/** `url` is a server of your own, which never gets the `headers` of the client. */
export type QueryEndpoint = 'chain' | 'indexer' | { readonly url: string }

export type QueryOptions = RequestOptions & {
  /**
   * Where to send the request. A server of your own never gets the `headers` of
   * the client. Defaults to `chain`.
   */
  readonly endpoint?: QueryEndpoint
}

/** What `read` of an extension receives. Every read action accepts it. */
export type ExtensionContext<State = undefined> = ClientContext & {
  readonly network: NetworkConfig
  readonly state: State
  /**
   * Calls a unary method of a generated service that only reads, with the
   * retries, deadline and errors of the client.
   *
   * @example
   * ```ts
   * const { denoms } = await context.query(
   *   QueryClient,
   *   (service, call) => service.denomsFromCreator({ creator }, call),
   *   options,
   * )
   * ```
   *
   * @throws `TimeoutError` or `GrpcTransportError`
   */
  query<Service, Result extends object>(
    service: new (transport: RpcTransport) => Service,
    call: (service: Service, options: RpcOptions) => UnaryCall<object, Result>,
    options?: QueryOptions,
  ): Promise<Result>
}

/** What `write` of an extension receives. Every action accepts it. */
export type SigningExtensionContext<State = undefined> =
  ExtensionContext<State> &
    SigningClientContext & {
      readonly signer: Signer
      /**
       * The address of the primary wallet, also while `autosign` is active.
       *
       * @throws `SignerError` or `UserRejectedError`
       */
      getAddress(
        options?: Pick<RequestOptions, 'signal'>,
      ): Promise<InjectiveAddress>
    }

export type ExtensionDefinition<
  Name extends string,
  State,
  Read extends object,
  Write extends object,
> = {
  /** The property of the client that gets the methods. */
  readonly name: Name
  /**
   * Called once, when the extension is attached. Every client made from that one
   * shares the result, whatever its signer, so key the state of an account by
   * its address.
   */
  readonly state?: (context: { readonly network: NetworkConfig }) => State
  /**
   * The methods that need no signer. Can be called several times, so it must not
   * have side effects.
   */
  readonly read?: (context: ExtensionContext<State>) => Read
  /**
   * The methods that need a signer. They win over those of `read` with the same
   * name. Can be called several times, so it must not have side effects.
   */
  readonly write?: (context: SigningExtensionContext<State>) => Write
}

/** What `defineExtension` returns, for `client.extend`. */
export type Extension<
  Name extends string = string,
  Read extends object = object,
  Write extends object = object,
> = {
  readonly name: Name
  readonly [EXTENSION]: ExtensionDefinition<Name, any, Read, Write>
}

export type RoutingExtension<
  Name extends string = string,
  Read extends object = object,
  Write extends object = object,
> = Extension<Name, Read, Write> & {
  readonly [SESSION_ROUTING]: (
    context: SigningExtensionContext<any>,
  ) => SessionRouting
}

/** The methods that an extension has on a client with a signer. */
export type SigningMethods<Read extends object, Write extends object> = Omit<
  Read,
  keyof Write
> &
  Write
