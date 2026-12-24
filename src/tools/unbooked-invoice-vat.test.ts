import { describe, expect, it } from "vitest";
import { SERVER_INSTRUCTIONS } from "./bhb-systematik.js";
import { findBookingGuide } from "./booking-guide.js";
import { CHECKLIST_DEBITOREN } from "./closing-cockpit.js";

// Der Hinweis nützt nur, wenn ein Modell ihn dort liest, wo es die ungebuchte Rechnung findet.
describe("unbooked outbound invoice with a booked payment", () => {
  it("warns against assuming missing USt in the guide, the checklist and the server instructions", () => {
    const guide = JSON.stringify(findBookingGuide("ist_versteuerer_debitoren"));
    expect(guide).toMatch(/fehlt der Erlös.*NICHT, dass auch die USt fehlt/);
    expect(guide).toMatch(/Abgeleitet, nicht geprüft/);
    const task = CHECKLIST_DEBITOREN.flatMap((s) => s.aufgaben).find((t) => t.id === "C1–C7");
    expect(task?.hinweis).toMatch(/preview_vat_impact/);
    expect(SERVER_INSTRUCTIONS).toMatch(/never claim missing USt without reading preview_vat_impact/);
  });
});
