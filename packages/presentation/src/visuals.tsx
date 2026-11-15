// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- every package that reaches this source must see the asset types
/// <reference path="./assets.d.ts" />
// Pictures and small charts that let a card be read at a glance. Images: Fluent Emoji 3D (MIT, assets/branding/licenses).
// Shared by every feature so that a place looks the same on the recommendation, routine and run screens.
import calendar from './assets/art/calendar.png';
import car from './assets/art/car.png';
import carwash from './assets/art/carwash.png';
import family from './assets/art/family.png';
import fuelCharge from './assets/art/fuel_charge.png';
import home from './assets/art/home.png';
import maintenance from './assets/art/maintenance.png';
import mart from './assets/art/mart.png';
import medical from './assets/art/medical.png';
import office from './assets/art/office.png';
import place from './assets/art/place.png';
import religious from './assets/art/religious.png';
import school from './assets/art/school.png';
import transit from './assets/art/transit.png';

export const art = { calendar, car, carwash, family, fuelCharge, home, maintenance, mart, medical, office, place, religious, school, transit };

// Track A sends lower-case place categories; navigation favourites (track B) use HOME, OFFICE and EV_CHARGING_STATION.
const byCategory: Record<string, string> = {
  home, office, maintenance, fuel_charge: fuelCharge, ev_charging_station: fuelCharge, mart, school, family, medical, religious,
};
// A place often has no category yet; its name is the next best hint.
const byName: [RegExp, string][] = [
  [/세차/, carwash], [/마트|시장|편의점/, mart], [/주유|충전/, fuelCharge], [/정비|카센터|블루핸즈|오토큐/, maintenance],
  [/병원|의원|약국/, medical], [/학교|학원|유치원/, school], [/회사|사무실/, office], [/집/, home],
];

export function placeArt(category: string | null | undefined, name: string | null | undefined, fallback = place) {
  const key = category?.toLowerCase();
  if (key && byCategory[key]) return byCategory[key];
  return byName.find(([pattern]) => name && pattern.test(name))?.[1] ?? fallback;
}

export function Art({ src, size = 'md' }: { src: string; size?: 'xs' | 'sm' | 'md' | 'lg' }) {
  const box = size === 'lg' ? 'size-24' : size === 'sm' ? 'size-12' : size === 'xs' ? 'size-10' : 'size-16';
  return <img src={src} alt="" aria-hidden="true" draggable={false} className={`${box} shrink-0 object-contain drop-shadow-sm select-none`} />;
}

const weekdayNames = ['월', '화', '수', '목', '금', '토', '일'];

/** Seven day chips; the chosen days stand out, so the pattern reads without words. */
export function WeekdayDots({ days, size = 'md' }: { days: readonly number[]; size?: 'sm' | 'md' }) {
  const chip = size === 'sm' ? 'size-6 text-[11px]' : 'size-8 text-xs';
  return <div role="img" aria-label={`반복 요일 ${weekdayNames.filter((_, index) => days.includes(index + 1)).join(' ')}`} className="flex gap-1.5">
    {weekdayNames.map((name, index) => <span key={name} aria-hidden="true"
      className={`grid ${chip} place-items-center rounded-full font-semibold ${days.includes(index + 1) ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}>{name}</span>)}
  </div>;
}

/** A ring that reads as "every so often", with the interval in the middle. */
export function CycleRing({ label, filled = true }: { label: string; filled?: boolean }) {
  return <div className="relative grid size-24 shrink-0 place-items-center">
    <svg viewBox="0 0 100 100" aria-hidden="true" className="absolute inset-0 size-full -rotate-90">
      <circle cx="50" cy="50" r="42" fill="none" strokeWidth="10" className="stroke-muted" />
      {filled && <circle cx="50" cy="50" r="42" fill="none" strokeWidth="10" strokeLinecap="round" strokeDasharray="200 264" className="stroke-primary" />}
    </svg>
    <span className="text-xl font-bold tabular-nums">{label}</span>
  </div>;
}
