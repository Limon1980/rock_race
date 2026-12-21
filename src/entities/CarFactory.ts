import type {
  Car,
  CarAmmo,
  CarClassId,
  CarColorId,
  CarStats,
  HeroId,
  Track,
} from '../types/index.ts';

export interface CarColorPalette {
  bodyTop: string;
  bodySide: string;
  bodyDark: string;
  accent: string;
  cabinGlass: string;
}

/**
 * Цветовые схемы кузова для 5 доступных вариантов окраски из GDD.
 */
export const CAR_COLOR_PALETTES: Record<CarColorId, CarColorPalette> = {
  red: {
    bodyTop: '#e63946',
    bodySide: '#b5232e',
    bodyDark: '#7a151d',
    accent: '#ffb703',
    cabinGlass: '#64d2ff',
  },
  blue: {
    bodyTop: '#2a7fff',
    bodySide: '#1c56b8',
    bodyDark: '#123675',
    accent: '#ffd166',
    cabinGlass: '#9ef0ff',
  },
  yellow: {
    bodyTop: '#f4c430',
    bodySide: '#c99714',
    bodyDark: '#876207',
    accent: '#ef476f',
    cabinGlass: '#72efdd',
  },
  green: {
    bodyTop: '#38b000',
    bodySide: '#277d00',
    bodyDark: '#174f00',
    accent: '#ffbe0b',
    cabinGlass: '#90e0ef',
  },
  dark: {
    bodyTop: '#6c5ce7',
    bodySide: '#4a3da8',
    bodyDark: '#2e266b',
    accent: '#00f5d4',
    cabinGlass: '#ff70a6',
  },
};

/**
 * Базовые характеристики стартовой машины Dirt Devil.
 */
export const DIRT_DEVIL_BASE_STATS: CarStats = {
  maxSpeed: 410,
  acceleration: 520,
  turnRate: 2.75,
  lateralGrip: 3.1,
  jumpImpulse: 280,
  maxHp: 100,
  mass: 1.0,
};

const BASE_RACE_AMMO: CarAmmo = {
  missiles: 3,
  mines: 2,
  nitro: 2,
  jumps: 2,
};

export interface CreateCarOptions {
  id?: string;
  name?: string;
  isPlayer?: boolean;
  heroId?: HeroId;
  classId?: CarClassId;
  color?: CarColorId;
  gridIndex?: number;
}

/**
 * Создаёт стартовую машину игрока (Dirt Devil) на указанной позиции стартовой решётки.
 */
export function createPlayerCar(track: Track, options: CreateCarOptions = {}): Car {
  const gridIndex = options.gridIndex ?? 0;
  const spawn = track.startGrid[gridIndex % track.startGrid.length] ?? {
    pos: { x: 0, y: 0 },
    angle: 0,
  };

  const stats: CarStats = { ...DIRT_DEVIL_BASE_STATS };

  return {
    id: options.id ?? 'player-1',
    name: options.name ?? 'JAKE',
    isPlayer: options.isPlayer ?? true,
    heroId: options.heroId ?? 'jake',
    classId: options.classId ?? 'dirt_devil',
    color: options.color ?? 'red',

    pos: { x: spawn.pos.x, y: spawn.pos.y, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    angle: spawn.angle,
    groundZ: 0,
    isAirborne: false,

    stats,
    ammo: { ...BASE_RACE_AMMO },
    hp: stats.maxHp,
    maxHp: stats.maxHp,

    nitroTimer: 0,
    fireCooldown: 0,
    mineCooldown: 0,
    invulnerableTimer: 0,
    respawnTimer: 0,
    isDestroyed: false,

    lap: 1,
    nextCheckpointIndex: 1,
    raceProgress: 0,
    rank: 1,
    finished: false,
    finishTime: null,

    moneyCollected: 0,
    kills: 0,
  };
}
