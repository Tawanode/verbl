export function getApplicationHealth() {
  return {
    services: {
      application: {
        status: "ready",
        uptimeSeconds: Math.floor(process.uptime()),
      },
    },
  } as const;
}
