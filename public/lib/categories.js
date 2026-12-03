export const CATEGORIES = [
  { name: 'Historia', color: '#ef476f', icon: '🏛️' },
  { name: 'Geografía', color: '#ffd166', icon: '🌍' },
  { name: 'Ciencia', color: '#06d6a0', icon: '🧪' },
  { name: 'Cine', color: '#118ab2', icon: '🎬' },
  { name: 'Música', color: '#8338ec', icon: '🎵' },
  { name: 'Deportes', color: '#ff006e', icon: '⚽' },
  { name: 'Arte', color: '#3a86ff', icon: '🎨' },
  { name: 'Cultura general', color: '#fb5607', icon: '💡' },
];

export const SEGMENT_DEGREES = 360 / CATEGORIES.length;

window.__CATEGORIES__ = CATEGORIES;

export function findCategory(name) {
  return CATEGORIES.find((item) => item.name === name);
}
