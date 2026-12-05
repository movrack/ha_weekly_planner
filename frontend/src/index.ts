// Entry point: registers the card and its editor, announces it to the card picker.
import "./weekly-planner-card";
import "./card-editor";
import "./components/times-day";
import "./programs-panel";

declare global {
  interface Window {
    customCards?: { type: string; name: string; description: string; preview?: boolean }[];
  }
}

// no `hass` yet when the card registers: the page language says it
const french = (globalThis.document?.documentElement?.lang || globalThis.navigator?.language || "en").startsWith("fr");
window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === "weekly-planner-card")) {
  window.customCards.push({
    type: "weekly-planner-card",
    name: "Weekly Planner",
    description: french ? "Horaires de la semaine pour thermostats, volets, lumières et plus."
      : "Weekly schedules for thermostats, covers, lights and more.",
    preview: false,
  });
}
