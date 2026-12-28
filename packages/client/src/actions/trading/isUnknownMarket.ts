import { isNotFound, GrpcTransportError } from '../../errors/index.js'

/** The server also answers `INTERNAL` when it does not know the market. */
export const isUnknownMarket = (error: unknown): boolean =>
  isNotFound(error) ||
  (error instanceof GrpcTransportError &&
    error.code === 'INTERNAL' &&
    error.status === undefined &&
    /object not found/i.test(error.message))
