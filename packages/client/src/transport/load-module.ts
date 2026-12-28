import { GrpcTransportError } from '../errors/index.js'

export const loadModule = async <T>(load: () => Promise<T>): Promise<T> => {
  try {
    return await load()
  } catch (error) {
    throw new GrpcTransportError('A part of the client could not be loaded', {
      cause: error,
      code: 'UNAVAILABLE',
    })
  }
}
