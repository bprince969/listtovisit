import type { TemplateDefinition } from "./types.ts";

export const TEMPLATE_NAMES = {
  propertyPack: "property_pack_v1",
  siteVisitConfirmed: "site_visit_confirmed_v1",
  managerVisitBooked: "manager_visit_booked_v1",
  followUp: "follow_up_v1"
} as const;

/** Strips newlines/tabs from a template parameter, per spec section 7.5. */
export function sanitizeTemplateParam(value: string): string {
  return value.replace(/[\r\n\t]+/g, " ").trim();
}

/** Separate from the others because it is only submitted once an agency turns follow-ups on. */
export function buildFollowUpTemplate(languageCode: string): TemplateDefinition {
  return {
    name: TEMPLATE_NAMES.followUp,
    category: "MARKETING",
    language: languageCode,
    components: [
      {
        type: "BODY",
        text: "Hi {{1}}, are you still interested in {{2}} in {{3}}? We can answer your questions or arrange a site visit. Tap a button below or reply here.",
        example: { body_text: [["Rahul", "Lakeview Residences", "Hinjewadi, Pune"]] }
      },
      { type: "FOOTER", text: "Reply STOP to opt out" },
      {
        type: "BUTTONS",
        buttons: [
          { type: "QUICK_REPLY", text: "Call me" },
          { type: "QUICK_REPLY", text: "Not interested" }
        ]
      }
    ]
  };
}

export function buildTemplateDefinitions(languageCode: string, publicBaseUrl: string): TemplateDefinition[] {
  return [
    {
      name: TEMPLATE_NAMES.propertyPack,
      category: "UTILITY",
      language: languageCode,
      components: [
        {
          type: "BODY",
          text:
            "Hi {{1}}, here are the details for {{2}} in {{3}}.\n" +
            "Configurations: {{4}}\n" +
            "Price: {{5}}\n" +
            "RERA: {{6}}\n" +
            "Tap a button below for photos, the brochure and the location.",
          example: {
            body_text: [["Rahul", "Lakeview Residences", "Hinjewadi, Pune", "2/3 BHK", "85 L to 1.2 Cr", "P1234567890"]]
          }
        },
        {
          type: "BUTTONS",
          buttons: [
            { type: "URL", text: "View photos & tour", url: `${publicBaseUrl}/t/{{1}}`, example: [`${publicBaseUrl}/t/lakeview-residences`] },
            { type: "QUICK_REPLY", text: "Send brochure & location" }
          ]
        }
      ]
    },
    {
      name: TEMPLATE_NAMES.siteVisitConfirmed,
      category: "UTILITY",
      language: languageCode,
      components: [
        {
          type: "BODY",
          text: "Hi {{1}}, your site visit for {{2}} is confirmed on {{3}}. Address: {{4}}. Tap the button below to get the location pin.",
          example: { body_text: [["Rahul", "Lakeview Residences", "Saturday, 26 Dec, 11:00 AM", "Hinjewadi Phase 2, Pune"]] }
        },
        {
          type: "BUTTONS",
          buttons: [{ type: "QUICK_REPLY", text: "Send location pin" }]
        }
      ]
    },
    {
      name: TEMPLATE_NAMES.managerVisitBooked,
      category: "UTILITY",
      language: languageCode,
      components: [
        {
          type: "BODY",
          text:
            "New site visit booked.\nBuyer: {{1}} ({{2}})\nProject: {{3}}\nTime: {{4}}\n" +
            "Needs: {{5}}\nBudget: {{6}}\nTimeline: {{7}}\nLoan: {{8}}\nSummary: {{9}}\n" +
            "Please call the buyer before the visit to confirm.",
          example: {
            body_text: [
              [
                "Rahul",
                "+919876543210",
                "Lakeview Residences",
                "Saturday, 26 Dec, 11:00 AM",
                "2 BHK",
                "85 L - 1 Cr",
                "1-3 months",
                "Yes",
                "Interested buyer, self-use, wants a weekend visit."
              ]
            ]
          }
        }
      ]
    }
  ];
}
