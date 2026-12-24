import '@testing-library/jest-dom/vitest';

if (typeof Element !== 'undefined' && typeof Element.prototype.getAnimations !== 'function') {
  Element.prototype.getAnimations = () => [];
}

if (typeof window !== 'undefined') {
  window.scrollTo = () => {};
}
