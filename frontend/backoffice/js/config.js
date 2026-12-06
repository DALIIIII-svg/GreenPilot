// The Front Office runs on <domain> (user.<domain> in development), the Back Office on admin.<domain>;
// the API and the IAM are their sibling hosts api.<domain> and iam.<domain>.
const host = location.hostname;
const domain = host.match(/^(?:user|admin|www)\.(.+)$/i)?.[1]
  ?? (host.includes('.') && !/^[\d.]+$/.test(host) ? host : 'greenpilot.local');
const port = location.port ? `:${location.port}` : '';
const origin = (service) => `${location.protocol}//${service}.${domain}${port}`;

export const config = {
  api: `${origin('api')}/api`,
  iam: origin('iam'),
  ws: `${origin('api').replace(/^http/, 'ws')}/ws`,
  clientId: 'greenpilot-pwa',
  redirectUri: new URL('callback.html', location.href).href.split('?')[0].split('#')[0],
  scope: 'greenhouse:read greenhouse:control incidents:manage admin',
};
