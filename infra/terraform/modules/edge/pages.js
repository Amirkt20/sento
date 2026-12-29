// The web app has one page and many addresses: /booking/eu_..., /venue-app and so on.
// Anything that is not a file gets that page, and the app reads the address itself.
function handler(event) {
  const request = event.request;
  const host = request.headers.host ? request.headers.host.value : '';
  if (host.startsWith('www.')) {
    return { statusCode: 301, statusDescription: 'Moved Permanently', headers: { location: { value: 'https://' + host.slice(4) + request.uri } } };
  }
  if (!request.uri.split('/').pop().includes('.')) request.uri = '/index.html';
  return request;
}
