import { resolveEndpoint } from './config.js'
import { CLIENT_INTERNAL } from '../types/index.js'
import {
  toTransportError,
  GrpcTransportError,
  UnexpectedResponseError,
} from '../errors/index.js'
import {
  executeGrpcRead,
  executeGrpcWrite,
  resolveTxOptions,
  resolveReadOptions,
  createGrpcTransport,
} from '../transport/index.js'
import type {
  UnaryCall,
  RpcOptions,
  RpcTransport,
} from '@protobuf-ts/runtime-rpc'
import type { RfqEndpoints, RfqConfigOptions } from './config.js'
import type { RequestOptions, TransportContext } from '../types/index.js'

type ServiceClass<Service> = new (transport: RpcTransport) => Service

export type RfqRequestOptions = RequestOptions & RfqConfigOptions

export type RfqCallParams<Service, Result extends object> = {
  readonly endpoint: Exclude<keyof RfqEndpoints, 'stream'>
  readonly service: ServiceClass<Service>
  readonly call: (
    service: Service,
    options: RpcOptions,
  ) => UnaryCall<object, Result>
}

const connect = <Service, Result extends object>(
  { [CLIENT_INTERNAL]: { network, connectTo } }: TransportContext,
  { endpoint, service: Service }: RfqCallParams<Service, Result>,
  options?: RfqRequestOptions,
): Service => {
  const url = resolveEndpoint(network, endpoint, options)

  return new Service(connectTo?.(url) ?? createGrpcTransport(url))
}

const rejectAsTransportError = (error: unknown): never => {
  throw toTransportError(error)
}

export const readFromRfq = async <Service, Result extends object>(
  context: TransportContext,
  params: RfqCallParams<Service, Result>,
  options?: RfqRequestOptions,
): Promise<Result> => {
  const service = connect(context, params, options)

  return executeGrpcRead(
    (rpcOptions) => params.call(service, rpcOptions).response,
    resolveReadOptions(context[CLIENT_INTERNAL], options),
  ).catch(rejectAsTransportError)
}

export const writeToRfq = async <Service, Result extends object>(
  context: TransportContext,
  params: RfqCallParams<Service, Result>,
  options?: RfqRequestOptions,
): Promise<Result> => {
  const service = connect(context, params, options)

  return executeGrpcWrite(
    (rpcOptions) => params.call(service, rpcOptions).response,
    resolveTxOptions(context[CLIENT_INTERNAL], options),
  ).catch(rejectAsTransportError)
}

const REFUSALS: readonly unknown[] = [
  'NOT_FOUND',
  'OUT_OF_RANGE',
  'UNIMPLEMENTED',
  'UNAUTHENTICATED',
  'INVALID_ARGUMENT',
  'PERMISSION_DENIED',
  'RESOURCE_EXHAUSTED',
  'FAILED_PRECONDITION',
]

export const isRefusal = (error: unknown): error is GrpcTransportError =>
  error instanceof GrpcTransportError && REFUSALS.includes(error.code)

/** The server has this request already, or another one in its place. */
export const isDuplicate = (error: unknown): boolean =>
  error instanceof GrpcTransportError && error.code === 'ALREADY_EXISTS'

export const missingAnswer = (what: string): UnexpectedResponseError =>
  new UnexpectedResponseError(`The server answered without ${what}`)
