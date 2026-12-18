declare module "solarlunar" {
  interface SolarLunarResult {
    lYear: number;
    lMonth: number;
    lDay: number;
    cYear: number;
    cMonth: number;
    cDay: number;
    isLeap: boolean;
  }

  interface SolarLunar {
    leapMonth(year: number): number;
    leapDays(year: number): number;
    monthDays(year: number, month: number): number;
    solar2lunar(year: number, month: number, day: number): SolarLunarResult | -1;
    lunar2solar(
      year: number,
      month: number,
      day: number,
      isLeapMonth?: boolean,
    ): SolarLunarResult | -1;
  }

  const solarLunar: SolarLunar;
  export default solarLunar;
}
