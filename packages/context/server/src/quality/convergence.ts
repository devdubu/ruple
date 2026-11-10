// Simulates habits over working days and grades how the adjustment rule follows them. Pure, seeded and synthetic:
// it tests the logic of the rule, not its effect on real users.
import { commuteDrift } from '../tuning/adjustment-rules';

export type Habit = 'steady' | 'shifted' | 'loose_shift' | 'gradual' | 'erratic';
export const habits: Habit[] = ['steady', 'shifted', 'loose_shift', 'gradual', 'erratic'];

const DAYS = 80;
const SHIFT_DAY = 20;
const APPROVED = 8 * 60 + 5;
/** Close enough that the routine serves the user. */
const CLOSE_MIN = 15;

function random(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function truthOf(habit: Habit, day: number) {
  if (habit === 'shifted' || habit === 'loose_shift') return day >= SHIFT_DAY ? APPROVED + 35 : APPROVED;
  if (habit === 'gradual') return APPROVED + Math.max(0, day - SHIFT_DAY) * 0.8;
  return APPROVED;
}

function departure(habit: Habit, day: number, next: () => number) {
  if (habit === 'erratic') return APPROVED + (next() * 2 - 1) * 70;
  const gaussian = Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
  return Math.round(truthOf(habit, day) + gaussian * (habit === 'loose_shift' ? 14 : 6));
}

export interface SimulatedUser { questions: number; wrongQuestions: number; daysToFollow: number | null; finalErrorMin: number }

/** The user accepts a suggestion close to what they really do and turns the others down, which ends the asking here. */
export function simulate(habit: Habit, seed: number, rule = commuteDrift): SimulatedUser {
  const next = random(seed * 7919 + habit.length);
  let approved = APPROVED;
  let since: number[] = [];
  let questions = 0;
  let wrongQuestions = 0;
  let refused = false;
  let daysToFollow: number | null = null;
  for (let day = 0; day < DAYS; day += 1) {
    since.push(departure(habit, day, next));
    const suggestion = refused ? null : rule(since, approved);
    if (suggestion) {
      questions += 1;
      if (Math.abs(suggestion.departureMin - truthOf(habit, day)) <= CLOSE_MIN && habit !== 'erratic') {
        approved = suggestion.departureMin;
        since = [];
      } else { wrongQuestions += 1; refused = true; }
    }
    if (daysToFollow === null && day >= SHIFT_DAY && habit !== 'steady' && habit !== 'erratic' && Math.abs(approved - truthOf(habit, day)) <= CLOSE_MIN
      && truthOf(habit, day) - APPROVED > CLOSE_MIN) daysToFollow = day - SHIFT_DAY;
  }
  return { questions, wrongQuestions, daysToFollow, finalErrorMin: Math.abs(approved - truthOf(habit, DAYS - 1)) };
}

export interface ConvergenceReport { habit: Habit; users: number; questionsPerUser: number; wrongQuestions: number; followed: number; medianDaysToFollow: number | null; medianFinalErrorMin: number }

const medianOf = (values: number[]) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

export function convergenceReport(users: number, firstSeed = 1): ConvergenceReport[] {
  return habits.map((habit) => {
    const results = Array.from({ length: users }, (_, i) => simulate(habit, firstSeed + i));
    const followed = results.flatMap((r) => (r.daysToFollow === null ? [] : [r.daysToFollow]));
    return {
      habit, users, questionsPerUser: results.reduce((sum, r) => sum + r.questions, 0) / users,
      wrongQuestions: results.reduce((sum, r) => sum + r.wrongQuestions, 0), followed: followed.length,
      medianDaysToFollow: medianOf(followed), medianFinalErrorMin: medianOf(results.map((r) => r.finalErrorMin)) as number,
    };
  });
}
