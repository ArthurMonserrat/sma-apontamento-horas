export const OAUTH_DESTINATION_KEY = 'sma:oauth-destination'
export const BANCO1_OAUTH_DESTINATION = '/?modulo=banco1'

export function isAllowedOAuthDestination(destination: string | null): destination is typeof BANCO1_OAUTH_DESTINATION {
  return destination === BANCO1_OAUTH_DESTINATION
}
