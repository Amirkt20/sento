import cf from 'cloudfront';

// Every id starts with its region ("eu_..."), so the right one can be read from
// the address. Requests that name an id in their body carry the region in a
// header. Without either, the nearest region answers, which is right for
// everything that is not tied to one place.
const ORIGINS = ${origins};

function handler(event) {
  const request = event.request;
  const inPath = request.uri.match(/\/([a-z]+)_[A-Za-z0-9_-]+/);
  const inHeader = request.headers['x-region'];
  const region = inPath ? inPath[1] : inHeader ? inHeader.value : '';
  if (Object.keys(ORIGINS).includes(region)) cf.updateRequestOrigin({ domainName: ORIGINS[region] });
  return request;
}
