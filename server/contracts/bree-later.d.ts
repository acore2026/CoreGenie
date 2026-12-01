declare module "@breejs/later" {
  interface Schedule {
    schedules: object[];
    exceptions: object[];
  }
  const later: {
    date: { UTC(): void };
    parse: { cron(expression: string): Schedule };
    schedule(value: Schedule): { next(count: 1): Date | 0 };
  };
  export default later;
}
