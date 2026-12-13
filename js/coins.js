/*
 * Mario AI Trader – myntene skanneren og varslene følger med på.
 * Alle er EUR-par på Kraken spot. ws = navnet i WebSocket, key = navnet i Ticker-svaret. Legg til eller fjern linjer her.
 */
(function (root) {
  'use strict';
  const COINS = [
    { pair: 'XBTEUR', name: 'BTC', full: 'Bitcoin', ws: 'BTC/EUR', key: 'XXBTZEUR', color: '#f7931a' },
    { pair: 'ETHEUR', name: 'ETH', full: 'Ethereum', ws: 'ETH/EUR', key: 'XETHZEUR', color: '#627eea' },
    { pair: 'SOLEUR', name: 'SOL', full: 'Solana', ws: 'SOL/EUR', key: 'SOLEUR', color: '#9945ff' },
    { pair: 'XRPEUR', name: 'XRP', full: 'XRP', ws: 'XRP/EUR', key: 'XXRPZEUR', color: '#7d8fa3' },
    { pair: 'ADAEUR', name: 'ADA', full: 'Cardano', ws: 'ADA/EUR', key: 'ADAEUR', color: '#3468d1' },
    { pair: 'DOTEUR', name: 'DOT', full: 'Polkadot', ws: 'DOT/EUR', key: 'DOTEUR', color: '#e6007a' },
    { pair: 'LINKEUR', name: 'LINK', full: 'Chainlink', ws: 'LINK/EUR', key: 'LINKEUR', color: '#2a5ada' },
    { pair: 'LTCEUR', name: 'LTC', full: 'Litecoin', ws: 'LTC/EUR', key: 'XLTCZEUR', color: '#a5a9b4' },
    { pair: 'XDGEUR', name: 'DOGE', full: 'Dogecoin', ws: 'DOGE/EUR', key: 'XDGEUR', color: '#c2a633' },
    { pair: 'AVAXEUR', name: 'AVAX', full: 'Avalanche', ws: 'AVAX/EUR', key: 'AVAXEUR', color: '#e84142' },
  ];
  root.COINS = COINS;
  if (typeof module !== 'undefined' && module.exports) module.exports = COINS;
})(typeof window !== 'undefined' ? window : globalThis);
