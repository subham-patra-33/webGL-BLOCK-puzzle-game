export const BOARD_SIZE = 10;

// Bright, balanced arcade block palette: Cyan, Violet, Amber, Emerald, Coral
export const BLOCK_PALETTE = [
  { name: 'cyan', hex: '#38e8e1', side: '#1ba3a8', emissive: '#0c5c63' },
  { name: 'violet', hex: '#9b8aff', side: '#6654cf', emissive: '#2f2278' },
  { name: 'amber', hex: '#ffba5a', side: '#c97c24', emissive: '#6e3b0a' },
  { name: 'emerald', hex: '#43e698', side: '#1e9e64', emissive: '#0d5736' },
  { name: 'coral', hex: '#ff6e8e', side: '#c23859', emissive: '#63142a' },
];

export const SHAPES = [
  [[0, 0]],
  [[0, 0], [1, 0]],
  [[0, 0], [0, 1]],
  [[0, 0], [1, 0], [2, 0]],
  [[0, 0], [0, 1], [0, 2]],
  [[0, 0], [1, 0], [0, 1], [1, 1]],
  [[0, 0], [1, 0], [2, 0], [0, 1]],
  [[0, 0], [0, 1], [1, 1]],
  [[1, 0], [0, 1], [1, 1], [2, 1]],
  [[0, 0], [1, 0], [2, 0], [3, 0]],
  [[0, 0], [0, 1], [0, 2], [0, 3]],
  [[0, 0], [1, 0], [2, 0], [1, 1], [1, 2]],
  [[0, 0], [1, 0], [1, 1], [2, 1]],
  [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [2, 1]],
  [[0, 0], [1, 0], [2, 0], [0, 1], [0, 2]],
];

export const STORAGE_KEYS = {
  BEST: 'blocksmith-best',
  SOUND: 'blocksmith-sound',
};
