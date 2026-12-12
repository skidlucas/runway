import { DEFAULT_TIME_ZONE, todayIn } from "#domain/dates"

/** The time zone the browser runs in, or the app's default when it cannot tell. */
export const browserTimeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || DEFAULT_TIME_ZONE
  } catch {
    return DEFAULT_TIME_ZONE
  }
}

export const localToday = () => todayIn(browserTimeZone())
