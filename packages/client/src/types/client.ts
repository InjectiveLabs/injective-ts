import type { Signer } from './signer.js'
import type { NetworkConfig } from './network.js'
import type { Extension, SigningMethods } from './extension.js'
import type { ClientContext, SigningClientContext } from './context.js'

type NoScopes = Record<never, never>

type Scope<Name extends string, Methods extends object> = {
  readonly [Key in Name]: Methods
}

export type BaseClient<
  Read extends object = NoScopes,
  Write extends object = Read,
> = ClientContext &
  Read & {
    readonly network: NetworkConfig
    /**
     * Returns a new client with the methods of the extension under its name.
     *
     * @throws `ValidationError` when the client already has a property with that
     * name, or when both route transactions, like `autosign` does
     */
    extend<
      Name extends string,
      NewRead extends object,
      NewWrite extends object,
    >(
      extension: Extension<Name, NewRead, NewWrite>,
    ): BaseClient<
      Read & Scope<Name, NewRead>,
      Write & Scope<Name, SigningMethods<NewRead, NewWrite>>
    >
    /**
     * Returns a new client that can sign, with the same extensions attached.
     *
     * @throws `ValidationError` without a signer
     */
    withSigner(signer: Signer): SigningBaseClient<Read, Write>
  }

export type SigningBaseClient<
  Read extends object = NoScopes,
  Write extends object = Read,
> = SigningClientContext &
  Write & {
    readonly network: NetworkConfig
    /**
     * Returns a new client with the methods of the extension under its name.
     *
     * @throws `ValidationError` when the client already has a property with that
     * name, or when both route transactions, like `autosign` does
     */
    extend<
      Name extends string,
      NewRead extends object,
      NewWrite extends object,
    >(
      extension: Extension<Name, NewRead, NewWrite>,
    ): SigningBaseClient<
      Read & Scope<Name, NewRead>,
      Write & Scope<Name, SigningMethods<NewRead, NewWrite>>
    >
    /** Lets a client with a signer be passed where one without is expected. */
    extend<
      Name extends string,
      NewRead extends object,
      NewWrite extends object,
    >(
      extension: Extension<Name, NewRead, NewWrite>,
    ): BaseClient<
      Read & Scope<Name, NewRead>,
      Write & Scope<Name, SigningMethods<NewRead, NewWrite>>
    >
    /**
     * Returns a new client that signs with another signer.
     *
     * @throws `ValidationError` without a signer
     */
    withSigner(signer: Signer): SigningBaseClient<Read, Write>
  }
