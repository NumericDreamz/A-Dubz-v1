(function () {
  async function boot() {
    try {
      const store = window.PortalApp && window.PortalApp.Storage;

      if (store && typeof store.init === "function") {
        try {
          await store.init();
        } catch (err) {
          console.warn("[A-Dubz] Storage.init failed (continuing local-only):", err);
        }
      }

      if (!window.PortalWidgets) {
        console.error("[A-Dubz] PortalWidgets missing. Scripts not loaded?");
        return;
      }

      // Monthly on the left (no Care Convo counter)
      window.PortalWidgets.Monthly?.init("monthly-metrics-slot", {
        metrics: [
          { id: "loto_obs", label: "LOTO Observations", target: 4 },
          { id: "recognition", type: "recognition", label: "Recognition", allotment: 150 }
        ]
      });

      window.PortalWidgets.Daily?.init("daily-metrics-slot");
      window.PortalWidgets.Weekly?.init("weekly-metrics-slot");
      window.PortalWidgets.RecentTasks?.init("recent-tasks-slot");
      window.PortalWidgets.NewTasks?.init("new-tasks-slot");
      window.PortalWidgets.Tracking?.init("trackingWidget");
      window.PortalWidgets.Backlog?.init("backlogWidget", { limit: 200 });
      window.PortalWidgets.StatusMini?.init("statusMiniWidget");

      console.log("[A-Dubz] boot complete");
    } catch (err) {
      console.error("[A-Dubz] boot crashed:", err);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
