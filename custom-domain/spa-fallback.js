import cf from 'cloudfront';

// Used by the multi-tenant distribution (custom domains). The tenant's origin path
// (/sites/<student>) already selects the student, so this does two small things:
//
// 1. One address per site: a tenant that serves both www.theirshop.com and theirshop.com carries the
//    parameter "canonical" (the www name). A request for the other name gets a 301 to the canonical
//    one, with the same path and query, so visitors and search engines see one site.
//    A tenant without the parameter (one domain only, or set up before this existed) is never redirected.
// 2. Single-page-app fallback: a last path segment without a file extension is a client-side
//    route -> /index.html
function canonicalHost() {
  try {
    var value = String(cf.distributionTenant.parameters.get('canonical') || '').toLowerCase();
    return !value || value === 'none' || value === '-' ? '' : value;
  } catch (e) {
    return ''; // no such parameter on this tenant (or on the distribution): no redirect
  }
}

function queryString(query) {
  var parts = [];
  for (var name in query) {
    var item = query[name];
    var values = item.multiValue ? item.multiValue : [item];
    for (var i = 0; i < values.length; i++) {
      var value = values[i].value;
      parts.push(value === '' ? name : name + '=' + value);
    }
  }
  return parts.length ? '?' + parts.join('&') : '';
}

function handler(event) {
  var request = event.request;
  var canonical = canonicalHost();
  var host = request.headers.host ? request.headers.host.value.toLowerCase() : '';
  if (canonical && host && host !== canonical) {
    return {
      statusCode: 301,
      statusDescription: 'Moved Permanently',
      headers: { location: { value: 'https://' + canonical + request.uri + queryString(request.querystring || {}) } }
    };
  }
  var last = request.uri.slice(request.uri.lastIndexOf('/') + 1);
  if (last.indexOf('.') === -1) request.uri = '/index.html';
  return request;
}
