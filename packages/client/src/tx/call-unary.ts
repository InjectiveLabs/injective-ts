import { stackIntercept } from '@protobuf-ts/runtime-rpc'
import type {
  UnaryCall,
  RpcOptions,
  ServiceType,
  RpcTransport,
} from '@protobuf-ts/runtime-rpc'

export type UnaryMethod = {
  readonly service: ServiceType
  readonly index: number
}

export const callUnary = <Input extends object, Output extends object>(
  transport: RpcTransport,
  { service, index }: UnaryMethod,
  input: Input,
  options?: RpcOptions,
): UnaryCall<Input, Output> =>
  stackIntercept<Input, Output>(
    'unary',
    transport,
    service.methods[index]!,
    transport.mergeOptions(options),
    input,
  )
