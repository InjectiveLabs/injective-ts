import { SESSION_ROUTING } from '../types/index.js'
import { defineExtension } from './defineExtension.js'
import type {
  SessionRouting,
  RoutingExtension,
  ExtensionDefinition,
  SigningExtensionContext,
} from '../types/index.js'

type RoutingExtensionDefinition<
  Name extends string,
  State,
  Read extends object,
  Write extends object,
> = ExtensionDefinition<Name, State, Read, Write> & {
  readonly routing: (context: SigningExtensionContext<State>) => SessionRouting
}

export const defineRoutingExtension = <
  const Name extends string,
  State,
  Read extends object,
  Write extends object,
>({
  routing,
  ...definition
}: RoutingExtensionDefinition<Name, State, Read, Write>): RoutingExtension<
  Name,
  Read,
  Write
> => ({ ...defineExtension(definition), [SESSION_ROUTING]: routing })
