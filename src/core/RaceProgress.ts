import type {
  Car,
  RaceResultEntry,
  RaceSessionState,
  Track,
  TrackCheckpoint,
  Vec2,
} from '../types/index.ts';
import { RACE_PRIZE_TABLE } from './GameData.ts';

/**
 * Таблица призовых денег и очков дивизиона по итоговым местам (единый источник правды — GameData).
 */
export const PRIZE_BY_RANK: Record<1 | 2 | 3 | 4, number> = RACE_PRIZE_TABLE.prizeByRank;

export const SCORE_BY_RANK: Record<1 | 2 | 3 | 4, number> = RACE_PRIZE_TABLE.scoreByRank;

export interface LapCompletedEvent {
  car: Car;
  newLap: number;
  isFinalLap: boolean;
}

export interface RaceProgressEvents {
  lapCompleted: LapCompletedEvent[];
  carsFinished: Car[];
  playerFinished: boolean;
  highestLapReached: number;
  newLeader: Car | null;
}

/**
 * Вычисляет монотонный скаляр прогресса машины вдоль многокруговой трассы.
 * Использует индекс пройденного чекпоинта и проекцию на отрезок до следующего чекпоинта,
 * что исключает скачки при переходе через линию старт/финиш и защищает от обратного хода.
 */
function computeCarProgress(car: Car, track: Track): number {
  const checkpoints = track.checkpoints;
  const count = checkpoints.length;
  if (count === 0) {
    return 0;
  }

  // Финишировавшие машины всегда выше остальных; более ранний finishTime даёт больший прогресс
  if (car.finished) {
    const finishTime = car.finishTime ?? 9999;
    return track.totalLaps * count + 100 - finishTime * 0.001;
  }

  const nextIdx = ((car.nextCheckpointIndex % count) + count) % count;
  const prevIdx = (nextIdx - 1 + count) % count;
  const prevCp = checkpoints[prevIdx];
  const nextCp = checkpoints[nextIdx];

  // Число полностью завершённых сегментов на текущем круге (0..count-1)
  const completedSegments = nextIdx === 0 ? count - 1 : nextIdx - 1;

  const segX = nextCp.pos.x - prevCp.pos.x;
  const segY = nextCp.pos.y - prevCp.pos.y;
  const segLenSq = segX * segX + segY * segY;

  let segmentFraction = 0;
  if (segLenSq > 1e-4) {
    const relX = car.pos.x - prevCp.pos.x;
    const relY = car.pos.y - prevCp.pos.y;
    const rawProjection = (relX * segX + relY * segY) / segLenSq;
    // Допускаем слегка отрицательное значение на стартовой решётке до линии старта
    segmentFraction = Math.max(-0.25, Math.min(0.995, rawProjection));
  }

  return (car.lap - 1) * count + completedSegments + segmentFraction;
}

/**
 * Пересчитывает raceProgress и распределяет ранги 1ST..4TH для всех машин.
 */
export function updateRanks(cars: Car[], track: Track): void {
  for (const car of cars) {
    car.raceProgress = computeCarProgress(car, track);
  }

  const sorted = [...cars].sort((a, b) => b.raceProgress - a.raceProgress);
  for (let i = 0; i < sorted.length; i += 1) {
    const rankValue = Math.min(4, Math.max(1, i + 1)) as 1 | 2 | 3 | 4;
    sorted[i].rank = rankValue;
  }
}

/**
 * Инициализирует стартовые значения прогресса и рангов перед отсчётом 3..2..1..GO.
 */
export function initRaceProgress(cars: Car[], track: Track): void {
  for (const car of cars) {
    car.lap = 1;
    car.nextCheckpointIndex = 1;
    car.finished = false;
    car.finishTime = null;
  }
  updateRanks(cars, track);
}

const START_FINISH_GATE_MARGIN = 24;
const CHECKPOINT_GATE_MARGIN = 36;

/**
 * Проверяет математически точное пересечение отрезка движения машины (prevPos -> currPos)
 * с отрезком створа чекпоинта строго в прямом направлении движения трассы.
 * Проверка выполняется в горизонтальной проекции (x, y), поэтому прыжки (Z > 0) не мешают.
 */
export function didCrossCheckpointGate(
  prevPos: Vec2,
  currPos: Vec2,
  cp: TrackCheckpoint,
  margin = START_FINISH_GATE_MARGIN,
): boolean {
  if (
    !Number.isFinite(prevPos.x) ||
    !Number.isFinite(prevPos.y) ||
    !Number.isFinite(currPos.x) ||
    !Number.isFinite(currPos.y) ||
    !Number.isFinite(cp.pos.x) ||
    !Number.isFinite(cp.pos.y) ||
    !Number.isFinite(cp.normal.x) ||
    !Number.isFinite(cp.normal.y) ||
    !Number.isFinite(cp.width)
  ) {
    return false;
  }

  const normalLen = Math.hypot(cp.normal.x, cp.normal.y);
  if (normalLen < 1e-6) {
    return false;
  }

  const nx = cp.normal.x / normalLen;
  const ny = cp.normal.y / normalLen;

  // Знаковые продольные расстояния до плоскости створа
  const d0 = (prevPos.x - cp.pos.x) * nx + (prevPos.y - cp.pos.y) * ny;
  const d1 = (currPos.x - cp.pos.x) * nx + (currPos.y - cp.pos.y) * ny;

  // Строго прямое пересечение: машина перешла с задней стороны (d0 < 0) на линию или за неё (d1 >= 0)
  if (!(d0 < 0 && d1 >= 0)) {
    return false;
  }

  const denom = d1 - d0;
  if (denom <= 1e-9) {
    return false;
  }

  // Точка пересечения отрезка движения с прямой линии створа (alpha гарантированно в (0, 1])
  const alpha = -d0 / denom;
  const ix = prevPos.x + (currPos.x - prevPos.x) * alpha;
  const iy = prevPos.y + (currPos.y - prevPos.y) * alpha;

  // Поперечный единичный вектор вдоль линии створа и проверка попадания в ширину полотна
  const tx = -ny;
  const ty = nx;
  const lateralOffset = Math.abs((ix - cp.pos.x) * tx + (iy - cp.pos.y) * ty);
  const halfGateWidth = cp.width * 0.5 + Math.max(0, margin);

  return lateralOffset <= halfGateWidth;
}

/**
 * Обновляет прохождение чекпоинтов, подсчёт кругов (1..totalLaps), финиш,
 * позиции 1ST..4TH и определяет смену лидера.
 */
export function updateRaceProgress(
  race: RaceSessionState,
  prevPositions: ReadonlyMap<string, Vec2>,
): RaceProgressEvents {
  const events: RaceProgressEvents = {
    lapCompleted: [],
    carsFinished: [],
    playerFinished: false,
    highestLapReached: 1,
    newLeader: null,
  };

  const track = race.track;
  const checkpoints = track.checkpoints;
  if (checkpoints.length === 0 || race.cars.length === 0) {
    return events;
  }

  const prevLeaderId = race.cars.find((c) => c.rank === 1)?.id ?? null;

  for (const car of race.cars) {
    if (car.isDestroyed || car.finished) {
      events.highestLapReached = Math.max(events.highestLapReached, car.lap);
      continue;
    }

    const nextIdx = car.nextCheckpointIndex % checkpoints.length;
    const nextCp = checkpoints[nextIdx];
    const prevPos = prevPositions.get(car.id) ?? car.pos;
    const gateMargin = nextIdx === 0 ? START_FINISH_GATE_MARGIN : CHECKPOINT_GATE_MARGIN;

    if (didCrossCheckpointGate(prevPos, car.pos, nextCp, gateMargin)) {
      const passedIndex = nextIdx;
      car.nextCheckpointIndex = (passedIndex + 1) % checkpoints.length;

      // Пересечение финишной линии (чекпоинт 0) засчитывается только после прохождения всех 1..N-1
      if (passedIndex === 0) {
        if (car.lap >= track.totalLaps) {
          car.finished = true;
          car.finishTime = race.elapsedTime;
          events.carsFinished.push(car);
          if (car.isPlayer) {
            events.playerFinished = true;
          }
        } else {
          car.lap += 1;
          events.lapCompleted.push({
            car,
            newLap: car.lap,
            isFinalLap: car.lap === track.totalLaps,
          });
        }
      }
    }

    events.highestLapReached = Math.max(events.highestLapReached, car.lap);
  }

  updateRanks(race.cars, track);

  const currentLeader = race.cars.find((c) => c.rank === 1) ?? null;
  if (
    currentLeader &&
    prevLeaderId !== null &&
    currentLeader.id !== prevLeaderId &&
    race.elapsedTime > 1.2
  ) {
    events.newLeader = currentLeader;
  }

  return events;
}

export interface BuildRaceResultsOptions {
  /** Множитель призовых денег и очков дивизиона (по умолчанию 1.0; на HARD в одиночке = 1.25). */
  rewardMultiplier?: number;
}

/**
 * Формирует итоговую таблицу результатов заезда (RaceResultEntry[]) по текущим позициям.
 */
export function buildRaceResults(
  race: RaceSessionState,
  options?: BuildRaceResultsOptions,
): RaceResultEntry[] {
  const sorted = [...race.cars].sort((a, b) => a.rank - b.rank);
  const rawMult = options?.rewardMultiplier;
  const multiplier =
    typeof rawMult === 'number' && Number.isFinite(rawMult)
      ? Math.max(1, Math.min(2, rawMult))
      : 1;

  return sorted.map((car) => {
    const rank = car.rank;
    const killBonus = car.kills * RACE_PRIZE_TABLE.killBonus;
    const pickupMoney = Math.max(0, car.moneyCollected - killBonus);

    return {
      carId: car.id,
      name: car.name,
      isPlayer: car.isPlayer,
      rank,
      prizeMoney: Math.round(PRIZE_BY_RANK[rank] * multiplier),
      pickupMoney,
      killBonus,
      kills: Math.max(0, car.kills),
      scoreEarned: Math.round(SCORE_BY_RANK[rank] * multiplier),
      finishTime: car.finishTime,
    };
  });
}
