// Filter third-party Cloudflare Turnstile non-critical initialization console noise
// while preserving active HRTA AEGIS Service Worker & static performance caches.
(function () {
  if ('caches' in window) {
    caches.keys().then(function (names) {
      return Promise.all(
        names
          .filter(function (name) {
            return name.indexOf('legacy') !== -1;
          })
          .map(function (name) {
            return caches.delete(name);
          })
      );
    }).catch(function () {});
  }

  if (typeof console !== 'undefined' && console.warn) {
    var _warn = console.warn;
    console.warn = function () {
      if (
        arguments[0] &&
        typeof arguments[0] === 'string' &&
        arguments[0].indexOf('using deprecated parameters for the initialization function') !== -1
      ) {
        return;
      }
      return _warn.apply(console, arguments);
    };
  }
})();
