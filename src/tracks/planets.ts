import type { PlanetConfig, PlanetId } from '../types/index.ts';

/**
 * Конфигурация 4 планет чемпионата Rock n' Roll Racing в порядке прохождения:
 * 0: CHEM VI (индустриальная)
 * 1: DRAKONIS (вулканическая)
 * 2: NHO (ледяная, пониженное сцепление)
 * 3: INFERNO (финал / космодром)
 */
export const PLANETS: readonly PlanetConfig[] = [
  {
    id: 'chem_vi',
    index: 0,
    name: 'CHEM VI',
    subtitle: 'INDUSTRIAL REFINERY WORLD',
    division: 'B',
    gripMultiplier: 1.0,
    botSkill: 0.7,
    scoreNeeded: 800,
    propPattern: ['torch', 'barrel', 'pipe', 'torch', 'barrel', 'turret'],
    theme: {
      bgTop: '#181316',
      bgMid: '#1f1719',
      bgBottom: '#120f13',
      gridColor: 'rgba(130, 88, 66, 0.14)',
      pipeColor: 'rgba(92, 62, 48, 0.35)',
      deckSideFill: '#251e22',
      deckSideStroke: '#171215',
      asphaltEven: '#2f3038',
      asphaltOdd: '#2a2b33',
      asphaltStroke: '#23242b',
      curbAccent: '#e8b017',
      curbDark: '#18181d',
      barrierOuter: '#3e393f',
      barrierInner: '#58535d',
      barrierTop: '#76707c',
      centerLineColor: 'rgba(218, 212, 200, 0.24)',
      propAccentColor: '#ffae19',
    },
  },
  {
    id: 'draconis',
    index: 1,
    name: 'DRAKONIS',
    subtitle: 'VOLCANIC MAGMA FOUNDRY',
    division: 'B',
    gripMultiplier: 0.95,
    botSkill: 0.85,
    scoreNeeded: 950,
    propPattern: ['torch', 'turret', 'torch', 'pipe', 'torch', 'barrel'],
    theme: {
      bgTop: '#1f0b0b',
      bgMid: '#2d100d',
      bgBottom: '#160708',
      gridColor: 'rgba(235, 95, 35, 0.18)',
      pipeColor: 'rgba(255, 92, 24, 0.34)',
      deckSideFill: '#2f1616',
      deckSideStroke: '#190a0a',
      asphaltEven: '#2b2429',
      asphaltOdd: '#251f24',
      asphaltStroke: '#1c171b',
      curbAccent: '#ff6a1a',
      curbDark: '#1b1114',
      barrierOuter: '#4a2626',
      barrierInner: '#6b3430',
      barrierTop: '#8f473e',
      centerLineColor: 'rgba(255, 130, 60, 0.28)',
      propAccentColor: '#ff5a1f',
    },
  },
  {
    id: 'nho',
    index: 2,
    name: 'NHO',
    subtitle: 'FROZEN GLACIER CIRCUIT — LOW GRIP!',
    division: 'A',
    gripMultiplier: 0.72,
    botSkill: 0.95,
    scoreNeeded: 1100,
    propPattern: ['crystal', 'turret', 'crystal', 'pipe', 'crystal', 'turret'],
    theme: {
      bgTop: '#071426',
      bgMid: '#0d223b',
      bgBottom: '#06101f',
      gridColor: 'rgba(56, 189, 248, 0.16)',
      pipeColor: 'rgba(125, 211, 252, 0.28)',
      deckSideFill: '#18304a',
      deckSideStroke: '#0a1929',
      asphaltEven: '#384c63',
      asphaltOdd: '#2f4156',
      asphaltStroke: '#223244',
      curbAccent: '#38bdf8',
      curbDark: '#102033',
      barrierOuter: '#35506d',
      barrierInner: '#4d6b8a',
      barrierTop: '#7da6cc',
      centerLineColor: 'rgba(186, 230, 253, 0.34)',
      propAccentColor: '#38bdf8',
    },
  },
  {
    id: 'inferno',
    index: 3,
    name: 'INFERNO',
    subtitle: 'ORBITAL STARPORT GRAND FINALE',
    division: 'A',
    gripMultiplier: 1.0,
    botSkill: 1.05,
    scoreNeeded: 1200,
    propPattern: ['spotlight', 'turret', 'spotlight', 'pipe', 'spotlight', 'turret'],
    theme: {
      bgTop: '#0d0919',
      bgMid: '#180f2b',
      bgBottom: '#090612',
      gridColor: 'rgba(168, 85, 247, 0.17)',
      pipeColor: 'rgba(168, 85, 247, 0.36)',
      deckSideFill: '#1b182a',
      deckSideStroke: '#0d0a17',
      asphaltEven: '#232533',
      asphaltOdd: '#1d1f2b',
      asphaltStroke: '#151722',
      curbAccent: '#ff5e1a',
      curbDark: '#3b1254',
      barrierOuter: '#2d2345',
      barrierInner: '#4c2c73',
      barrierTop: '#a855f7',
      centerLineColor: 'rgba(249, 115, 22, 0.36)',
      propAccentColor: '#a855f7',
    },
  },
];

/**
 * Возвращает конфигурацию планеты по индексу (0..3) с безопасным fallback на CHEM VI.
 */
export function getPlanetByIndex(index: number): PlanetConfig {
  if (!Number.isFinite(index)) {
    return PLANETS[0];
  }
  const clamped = Math.max(0, Math.min(PLANETS.length - 1, Math.round(index)));
  return PLANETS[clamped] ?? PLANETS[0];
}

/**
 * Возвращает конфигурацию планеты по её идентификатору с безопасным fallback на CHEM VI.
 */
export function getPlanetById(id: PlanetId): PlanetConfig {
  return PLANETS.find((planet) => planet.id === id) ?? PLANETS[0];
}

/**
 * Возвращает конфигурацию планеты по названию (регистронезависимо) с безопасным fallback на CHEM VI.
 */
export function getPlanetByName(name: string): PlanetConfig {
  const normalized = name.trim().toUpperCase();
  return PLANETS.find((planet) => planet.name.toUpperCase() === normalized) ?? PLANETS[0];
}
