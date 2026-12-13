/*
 * Mario AI Trader – myntene skanneren og varslene følger med på.
 * Alle er EUR-par på Kraken spot. Legg til eller fjern linjer her.
 */
(function (root) {
  'use strict';
  const COINS = [
    { pair: 'XBTEUR', name: 'BTC', full: 'Bitcoin' },
    { pair: 'ETHEUR', name: 'ETH', full: 'Ethereum' },
    { pair: 'SOLEUR', name: 'SOL', full: 'Solana' },
    { pair: 'XRPEUR', name: 'XRP', full: 'XRP' },
    { pair: 'ADAEUR', name: 'ADA', full: 'Cardano' },
    { pair: 'DOTEUR', name: 'DOT', full: 'Polkadot' },
    { pair: 'LINKEUR', name: 'LINK', full: 'Chainlink' },
    { pair: 'LTCEUR', name: 'LTC', full: 'Litecoin' },
    { pair: 'XDGEUR', name: 'DOGE', full: 'Dogecoin' },
    { pair: 'AVAXEUR', name: 'AVAX', full: 'Avalanche' },
  ];
  root.COINS = COINS;
  if (typeof module !== 'undefined' && module.exports) module.exports = COINS;
})(typeof window !== 'undefined' ? window : globalThis);
