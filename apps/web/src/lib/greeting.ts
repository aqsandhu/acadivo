/**
 * The greeting on every home screen, by the hour on the person's clock.
 * In the small hours "Good morning" beside a moon reads wrong, and "Good night" is a goodbye:
 * from midnight to 4:59 the greeting is the one that is right at any hour, Assalam-o-Alaikum.
 */
export type GreetingKey = "shell.greetingSalam" | "shell.greetingMorning" | "shell.greetingAfternoon" | "shell.greetingEvening";

export function greetingKey(hour: number): GreetingKey {
  if (hour < 5) return "shell.greetingSalam";
  if (hour < 12) return "shell.greetingMorning";
  if (hour < 17) return "shell.greetingAfternoon";
  return "shell.greetingEvening";
}
