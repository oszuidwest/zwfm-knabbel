import { client } from './generated/client.gen'
import type { PostAuthOauthData } from './generated/types.gen'

/** The backend owns OIDC provider selection and callback state. */
export function oauthLogin(): void {
  const form = document.createElement('form')
  form.method = 'post'
  form.action = client.buildUrl<PostAuthOauthData>({
    url: '/api/v1/auth/oauth',
    query: { frontend_url: window.location.origin },
  })
  document.body.appendChild(form).submit()
}
