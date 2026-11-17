/**
 * Local-dev DNS fallback (same logic as the top of api/app.js): when the ISP/router DNS cannot
 * resolve *.neon.tech, retry through public resolvers. No effect in production.
 * Import it first in CLI scripts that connect to Neon.
 */
import dns from 'node:dns';

if (process.env.NODE_ENV !== 'production') {
  try {
    dns.setServers(['8.8.8.8', '1.1.1.1']);
    const origLookup = dns.lookup;
    dns.lookup = (hostname, options, callback) => {
      if (typeof options === 'function') {
        callback = options;
        options = {};
      }
      origLookup(hostname, options, (err, ...args) => {
        if (!err) return callback(null, ...args);
        dns.resolve4(hostname, (resErr, addrs) => {
          if (resErr || !addrs || !addrs.length) return callback(err);
          if (options && options.all) callback(null, addrs.map((a) => ({ address: a, family: 4 })));
          else callback(null, addrs[0], 4);
        });
      });
    };
  } catch { /* keep default resolver */ }
}
