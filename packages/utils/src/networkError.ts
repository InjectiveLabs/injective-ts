import axios from 'axios'

const NETWORK_AXIOS_CODES = [
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNRESET',
  'ERR_NETWORK',
  'ECONNREFUSED',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENETDOWN',
  'EADDRNOTAVAIL',
]

/**
 * Returns `{ networkError: true }` when an axios error is a known connection
 * failure with no response: `ERR_NETWORK` in browsers, socket errors in Node.
 * Timeouts, cancellations and other transport errors are not network errors.
 */
export const getAxiosNetworkErrorMetadata = (
  error: unknown,
): { networkError: true } | undefined =>
  axios.isAxiosError(error) &&
  !error.response &&
  error.request &&
  NETWORK_AXIOS_CODES.includes(error.code ?? '')
    ? { networkError: true }
    : undefined
