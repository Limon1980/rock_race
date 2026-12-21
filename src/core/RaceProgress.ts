import type {
  Car,
  RaceResultEntry,
  RaceSessionState,
  Track,
} from '../types/index.ts';
import { KILL_BONUS_MONEY } from '../entities/CarDamage.ts';

/**
 * Таблица призовых денег и очков дивизиона по итоговым местам (GDD, раздел 7.4).
 */
export const PRIZE_BY_RANK: Record<1 | 2 | 3 | 4, number> = {
  1: 4000,
  2: 2500,
  3: 1500,
  4: 800,
};

export const SCORE_BY_RANK: Record<1 | 2 | 3 | 4, number> = {
  1: 400,
  2: 250,
  3: 150,
  4: 50,
};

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

/**
 * Обновляет прохождение чекпоинтов, подсчёт кругов (1..totalLaps), финиш,
 * позиции 1ST..4TH и определяет смену лидера.
 */
export function updateRaceProgress(race: RaceSessionState): RaceProgressEvents {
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
    const dx = car.pos.x - nextCp.pos.x;
    const dy = car.pos.y - nextCp.pos.y;
    const triggerRadius = Math.max(92, nextCp.width * 0.65);

    if (dx * dx + dy * dy <= triggerRadius * triggerRadius) {
      // Дополнительно проверяем, что машина не пересекает чекпоинт задом наперёд
      const forwardDot =
        Math.cos(car.angle) * nextCp.normal.x + Math.sin(car.angle) * nextCp.normal.y;
      if (forwardDot >= -0.35) {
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

/**
 * Формирует итоговую таблицу результатов заезда (RaceResultEntry[]) по текущим позициям.
 */
export function buildRaceResults(race: RaceSessionState): RaceResultEntry[] {
  const sorted = [...race.cars].sort((a, b) => a.rank - b.rank);

  return sorted.map((car) => {
    const rank = car.rank;
    const killBonus = car.kills * KILL_BONUS_MONEY;
    const pickupMoney = Math.max(0, car.moneyCollected - killBonus);

    return {
      carId: car.id,
      name: car.name,
      isPlayer: car.isPlayer,
      rank,
      prizeMoney: PRIZE_BY_RANK[rank],
      pickupMoney,
      killBonus,
      scoreEarned: SCORE_BY_RANK[rank],
      finishTime: car.finishTime,
    };
  });
}
