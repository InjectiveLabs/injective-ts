import { callUnary } from '../../tx/call-unary.js'
import { CLIENT_INTERNAL } from '../../types/index.js'
import { executeGrpcRead, resolveReadOptions } from '../../transport/index.js'
import {
  decodeResponse,
  ValidationError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import type { GrpcStreamDescriptor } from '../../transport/index.js'
import type { RequestOptions, TransportContext } from '../../types/index.js'

export type IndexerMethod<
  I extends object,
  O extends object,
> = GrpcStreamDescriptor<I, O>

export const createInput = <I extends object, O extends object>(
  { service, index }: IndexerMethod<I, O>,
  input: Partial<I>,
): I => service.methods[index]!.I.create(input)

export const callIndexer = <I extends object, O extends object>(
  context: TransportContext,
  method: IndexerMethod<I, O>,
  input: Partial<I>,
  options?: RequestOptions,
): Promise<O> => {
  const internals = context[CLIENT_INTERNAL]

  return executeGrpcRead(
    (rpcOptions) =>
      callUnary<I, O>(
        internals.transports.indexer,
        method,
        createInput(method, input),
        rpcOptions,
      ).response,
    resolveReadOptions(internals, options),
  )
}

export const decodeIndexerResponse = <T>(decode: () => T): T => {
  try {
    return decodeResponse(decode)
  } catch (error) {
    if (!(error instanceof ValidationError)) {
      throw error
    }

    throw new UnexpectedResponseError('The response could not be decoded', {
      cause: error,
    })
  }
}
