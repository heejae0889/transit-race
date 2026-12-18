// 요금 계산 (서울 기준, 일반 요금). 출처는 docs/fares.md 참고.
// 전국 확장 시 지역별 요금표(FareTable)를 추가해서 바꿔 끼운다.

export type TransitMode = 'subway' | 'city_bus' | 'village_bus' | 'express_bus' | 'wide_bus' | 'train';

export type FareTable = {
  base: Record<TransitMode, number>;
  /** 통합 환승 기본 거리 (km) */
  baseDistanceKm: number;
  /** 기본 거리 초과 시 몇 km마다 추가요금 */
  extraEveryKm: number;
  extraFare: number;
  /** 환승 인정 시간 (분) */
  transferWindowMin: number;
  /** 야간(21~07시) 환승 인정 시간 (분) */
  nightTransferWindowMin: number;
  /** 연속 환승 최대 탑승 횟수 */
  maxRidesPerJourney: number;
};

export const SEOUL_FARES: FareTable = {
  // express_bus: 경기 직행좌석(추정), wide_bus: 서울 광역버스 (M버스는 더 비쌀 수 있음, docs/fares.md)
  // train: 기차는 통합 환승이 아니라 따로 계산한다 (trainFare)
  base: { subway: 1550, city_bus: 1500, village_bus: 1200, express_bus: 2800, wide_bus: 3000, train: 0 },
  baseDistanceKm: 10,
  extraEveryKm: 5,
  extraFare: 100,
  transferWindowMin: 30,
  nightTransferWindowMin: 60,
  maxRidesPerJourney: 5,
};

type Journey = { maxBase: number; distanceKm: number; paid: number; rides: number; lastAlightMin: number };

/** 통합 환승 할인을 반영해 교통카드처럼 요금을 차감하는 계산기 */
export class TransitFareCard {
  private journey: Journey | null = null;
  constructor(private table: FareTable = SEOUL_FARES) {}

  /** 상태를 바꾸지 않고 계산해 보기 위한 복사본 */
  clone(): TransitFareCard {
    const c = new TransitFareCard(this.table);
    c.journey = this.journey ? { ...this.journey } : null;
    return c;
  }

  private windowFor(minuteOfDay: number) {
    const h = Math.floor(minuteOfDay / 60) % 24;
    return h >= 21 || h < 7 ? this.table.nightTransferWindowMin : this.table.transferWindowMin;
  }

  private distanceExtra(km: number) {
    const over = km - this.table.baseDistanceKm;
    return over > 0 ? Math.ceil(over / this.table.extraEveryKm) * this.table.extraFare : 0;
  }

  /** 탑승할 때 내는 요금 (원). minuteOfDay = 게임 속 시각(자정부터 분) */
  board(mode: TransitMode, minuteOfDay: number): number {
    const base = this.table.base[mode];
    const j = this.journey;
    const isTransfer =
      j !== null &&
      j.rides < this.table.maxRidesPerJourney &&
      minuteOfDay - j.lastAlightMin <= this.windowFor(j.lastAlightMin);
    if (!isTransfer) {
      this.journey = { maxBase: base, distanceKm: 0, paid: base, rides: 1, lastAlightMin: minuteOfDay };
      return base;
    }
    // 환승: 기본요금은 이용 수단 중 높은 요금 → 차액만 낸다
    const diff = Math.max(0, base - j.maxBase);
    j.maxBase = Math.max(j.maxBase, base);
    j.paid += diff;
    j.rides += 1;
    return diff;
  }

  /** 내릴 때 거리 추가요금을 정산 (원) */
  alight(rideKm: number, minuteOfDay: number): number {
    const j = this.journey;
    if (!j) return 0;
    j.distanceKm += rideKm;
    j.lastAlightMin = minuteOfDay;
    const required = j.maxBase + this.distanceExtra(j.distanceKm);
    const charge = Math.max(0, required - j.paid);
    j.paid += charge;
    return charge;
  }
}

// ---- 택시 (서울 중형) ----
export type TaxiTable = {
  baseFare: number;
  baseDistanceM: number;
  distanceUnitM: number;
  timeUnitSec: number;
  unitFare: number;
  /** 이 속도(km/h) 미만이면 시간요금 */
  slowSpeedKmh: number;
};

const TAXI_DAY: TaxiTable = {
  baseFare: 4800,
  baseDistanceM: 1600,
  distanceUnitM: 131,
  timeUnitSec: 30,
  unitFare: 100,
  slowSpeedKmh: 15.72,
};

/** 심야 할증 (22~23시·02~04시 20%, 23~02시 40%). 시각 = 탑승 시각의 시 */
export function taxiTableAt(hour: number): TaxiTable {
  const h = ((hour % 24) + 24) % 24;
  if (h === 23 || h === 0 || h === 1) return { ...TAXI_DAY, baseFare: 6700, unitFare: 140 };
  if (h === 22 || h === 2 || h === 3) return { ...TAXI_DAY, baseFare: 5800, unitFare: 120 };
  return TAXI_DAY;
}

/**
 * 택시 요금 (원, 십원 단위 반올림).
 * distanceM = 총 이동 거리, slowSeconds = 정체 등으로 slowSpeedKmh 미만이던 시간(초)
 */
export function taxiFare(distanceM: number, slowSeconds: number, hour: number): number {
  const t = taxiTableAt(hour);
  const extraDistance = Math.max(0, distanceM - t.baseDistanceM);
  const distanceUnits = Math.ceil(extraDistance / t.distanceUnitM);
  const timeUnits = Math.floor(Math.max(0, slowSeconds) / t.timeUnitSec);
  const fare = t.baseFare + (distanceUnits + timeUnits) * t.unitFare;
  return Math.round(fare / 10) * 10;
}

/** 기차 요금: km당 요금 × 거리, 최저 운임 이상, 100원 단위 (일반실 대략) */
export function trainFare(km: number, perKmWon: number, minWon: number): number {
  return Math.max(minWon, Math.round((km * perKmWon) / 100) * 100);
}
