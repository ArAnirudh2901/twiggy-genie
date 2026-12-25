import type { City } from './types'

/**
 * How fast cars move in each city centre, in km/h, for every hour from midnight, Indian time.
 * Worked out from the hourly "time for 10 km" tables for 2025 in the TomTom Traffic Index, read on 25 December 2026.
 */
const CARS: Record<'weekday' | 'weekend', Record<City, readonly number[]>> = {
  weekday: {
    Bengaluru: [28, 29.8, 31.2, 30.9, 28.8, 25.7, 23.1, 19.7, 17.4, 15.2, 14.6, 14.6, 14.8, 15.3, 15.2, 14.8, 14.6, 13.8, 13.2, 14.6, 16.6, 18.6, 21.2, 25.1],
    Mumbai: [29.4, 30.4, 30.7, 31.6, 31.1, 29.2, 27.7, 25.5, 22.8, 19.8, 18.7, 18.5, 19, 19.8, 19.6, 18.9, 18.3, 17.3, 16.9, 18, 20.4, 23, 25.1, 27.3],
    Delhi: [36.1, 37.7, 39, 39.9, 38.2, 35.7, 35.6, 32.4, 27.7, 24, 23.7, 23.2, 22.9, 22.8, 22.9, 22.7, 21.9, 19.5, 18.9, 20.6, 24.2, 28.5, 31, 33],
    Hyderabad: [25.6, 27.1, 28.6, 29.5, 27.8, 25.9, 24.6, 22.8, 20.6, 18.6, 17.5, 17.2, 17.3, 17.7, 17.6, 16.9, 16.1, 15.3, 15.2, 16, 17.7, 19.1, 20.8, 23.3],
    Chennai: [28.5, 29.4, 30.1, 31.2, 31.1, 28.2, 25.6, 22.4, 19.1, 17.8, 18.4, 18.3, 18.2, 19, 19.3, 18.8, 18.1, 16.4, 14.7, 15.9, 18.3, 21, 24.2, 26.7],
    Pune: [28.7, 30.2, 31.6, 32, 31.7, 28.8, 25.8, 23, 20.1, 17.2, 16.2, 15.7, 16, 16.7, 17.1, 16.8, 15.9, 15, 14.5, 15.8, 18.2, 20.5, 23.3, 26.2],
  },
  weekend: {
    Bengaluru: [27, 29, 30.3, 30.5, 28.5, 25.4, 23.5, 21.2, 19.8, 18.2, 17.1, 16, 15.3, 15.2, 15.2, 15, 15, 14.9, 14.6, 15.4, 16.9, 18.2, 20.7, 24.3],
    Mumbai: [27.9, 29.9, 31.4, 33.2, 32.6, 30.5, 28.8, 27.2, 26.3, 24.8, 22.9, 21.5, 21.1, 21.2, 21.1, 20.6, 19.8, 19.3, 18.7, 18.8, 20.1, 21.6, 23.2, 25.4],
    Delhi: [34.8, 36.9, 38.5, 39.6, 37.9, 35.6, 35.8, 34.8, 32.9, 31, 28.7, 26.7, 25.4, 24.7, 24.2, 23.5, 23, 22.7, 22.6, 23.2, 25.3, 28.3, 30.6, 32.7],
    Hyderabad: [24.9, 26.8, 28.1, 28.8, 27, 25.6, 24.7, 23.3, 22, 20.8, 19.6, 18.5, 18.1, 18.1, 17.7, 17.3, 16.7, 15.9, 15.7, 16.2, 17.3, 18.6, 20.1, 22.8],
    Chennai: [27.6, 28.9, 29.8, 31, 31, 28.7, 26.7, 24.8, 23.2, 21.7, 20.3, 19.1, 18.4, 19, 19.8, 19.4, 18.9, 17.7, 16.1, 16.9, 18.8, 20.6, 23.9, 26.8],
    Pune: [27.8, 29.9, 31, 31.3, 31.3, 28.5, 26.4, 23.9, 21.6, 19.7, 18.4, 17.2, 16.7, 17, 17.3, 17.2, 16.6, 16, 15.9, 16.5, 18.1, 19.8, 22.6, 25.8],
  },
}
/** A scooter gets past a queue that a car sits in. No published figure exists for these cities, so this one is an estimate. */
const SCOOTER = 1.2
const clock = new Intl.DateTimeFormat('en-GB', { weekday: 'short', hour: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Kolkata' })
/** The usual speed of a delivery rider in this city at this hour. */
export function riderKmph(city: City, now: Date): number {
  const p = Object.fromEntries(clock.formatToParts(now).map(x => [x.type, x.value])), day = p.weekday === 'Sat' || p.weekday === 'Sun' ? 'weekend' : 'weekday'
  return Math.round(CARS[day][city][Number(p.hour)]! * SCOOTER * 10) / 10
}
