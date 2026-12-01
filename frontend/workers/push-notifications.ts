export {};
declare const self: ServiceWorkerGlobalScope;

function readNotification(data: PushMessageData | null): (NotificationOptions & {title?:string}) | null {
  if (!data) return null;
  try {
    const payload:unknown = data.json();
    return payload && typeof payload === "object" ? payload : null;
  } catch {
    console.error("Failed to parse push notification");
    return null;
  }
}

self.addEventListener("push", (event) => {
  const payload = readNotification(event.data);
  if (!payload) return;
  event.waitUntil(self.registration.showNotification(payload.title || "CoreGenie", {
    ...payload, icon: "/coregenie-mark.svg"
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target:unknown = event.notification.data?.onClickUrl;
  if (typeof target === "string" && target) event.waitUntil(self.clients.openWindow(target));
});
