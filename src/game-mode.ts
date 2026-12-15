// The standalone build also stays offline if someone serves the HTML over HTTP.
export const standalone = typeof location !== 'undefined' &&
  (location.protocol === 'file:' || import.meta.env.VITE_SOLO_ONLY === 'true');
export const singlePlayer = standalone ||
  (typeof location !== 'undefined' && new URLSearchParams(location.search).get('solo') === '1');
